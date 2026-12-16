import { computed, nextTick, ref, watch, type Ref } from 'vue';
import type { SearchHitItem as SearchHit } from '@shared/types/search.js';
import { t } from '../i18n/index.js';
import { getSongAudioUrl } from '../utils/audioUrl.js';
import { apiClient } from '../utils/apiClient.js';
import { composeVolume, dbToLinearGain } from '../utils/volumeTrim.js';
import { useTimelineEditGuard } from './useTimelineEditGuard.js';

interface UseAudioPlayerOptions {
  /**
   * 当前队列游标。**所有权在队列侧**（usePlaybackQueue）：删除队列条目会引起游标平移，
   * 那是队列语义；播放器只读写传入的 ref，不再自己创建。
   *
   * 播放器不再读队列内容本身：上一条/下一条已上移到组合根（`App.vue` 的
   * `playNext` / `playPrevious`），因为它必须按媒体类型分派（视频条目不能交给 `<audio>`）。
   */
  currentQueueIndex: Ref<number>;
  /**
   * 歌曲路的音量补偿（**dB**，`0` = 恒等；ADR-0040）。**必填**是刻意的：漏接会在编译期暴露，
   * 而本仓音量链路上的一次真实 bug 成因正是"少接了一路"（ADR-0031 决策 2 同一逻辑）。
   *
   * 为什么补偿要注入播放器而不是由组合根算好传进来：主 `<audio>` 元素的音量由本文件的三个写入点
   * 负责，而派生值 `songVolume` 需要 `volume`（本文件所有）—— 在 `App.vue` 造会形成循环依赖。
   * 所以合成落在 owner 内部，并把结果 `songVolume` 返回出去给影子播放共享（`design.md` §3）。
   */
  songVolumeTrimDb: Ref<number>;
  /** 确保某首歌的歌词行已加载（按 songId 缓存，重复调用不重复请求）。 */
  ensureSongLines: (songId: string) => Promise<unknown>;
  findQueueIndex: (target: SearchHit) => number;
  /** 曲目播放请求被拒绝时释放组合根登记的曲目目标下标。 */
  clearPlaybackTargetTrackIndex?: () => void;
  /** 曲目播放请求成功起播后释放组合根登记的曲目目标下标。 */
  consumePlaybackTargetTrackIndex?: () => void;
  getEffectiveLyricTime: (lineTime: number) => number;
  onBeforeSwitchSong: () => void;
  /**
   * 让**其它**播放器静默（影子播放：搜索/歌词面板的单句播放、视频播放器）。
   *
   * 全局播放器的每一次"开始播放"都会先调它，保证**同一时刻只有一个音频在响**：否则
   * "先点单句播放（试听）再点全局播放"会让两路叠着响。反向的那一半由影子播放自己负责
   * （它启动时 `pauseMainAudio`）。
   */
  stopOtherPlayback: () => void;
  setError: (message: string) => void;
  clearError: () => void;
}

export function useAudioPlayer(options: UseAudioPlayerOptions) {
  const timelineEditGuard = useTimelineEditGuard();
  const audioPlayer = ref<HTMLAudioElement | null>(null);
  const activeAudioUrl = ref('');
  const playingSongId = ref('');
  const currentPlayTime = ref(0);
  const duration = ref(0);
  const isPlaying = ref(false);
  const isLoading = ref(false);
  const currentPlayingHit = ref<SearchHit | null>(null);
  const volume = ref(0.2);
  const playbackRate = ref(1);

  /**
   * 主 `<audio>` 与影子播放实际该用的元素电平 = `clamp(主控 × 10^(歌曲补偿/20), 0, 1)`。
   *
   * `volume` 仍是**会话级主控**（底栏绑它、`provide` 交它、刻意不持久化）；`songVolumeTrimDb` 是
   * **设备级校准**（持久化）。两个平面由 `composeVolume` 相乘，公式只有那一份实现（ADR-0040）。
   * 导出给组合根扇出给影子播放 —— 两处共享**同一个** computed 对象，不是各算一次。
   */
  const songVolume = computed(() => composeVolume(volume.value, dbToLinearGain(options.songVolumeTrimDb.value)));

  /**
   * 补偿改动的唯一实时通路：用户此刻在设置页拖「歌曲」滑杆，`onVolumeChange` / `setVolume`（只在动底栏时跑）
   * 和 `handleLoadedMetadata`（只在换源时跑）**都不会发生**，所以没有这条 watcher 就听不到变化。
   *
   * ⚠️ 它与下面三个命令式写入点会因同一次 `volume` 变化各写一次**相同的值** —— 元素属性赋值幂等，
   * 这是无害的，**两边都不许"去重"删掉**：删 watcher ⇒ 改补偿不再实时生效；删写入点 ⇒ 拖底栏不再生效。
   */
  watch(songVolume, (value) => {
    if (audioPlayer.value) {
      audioPlayer.value.volume = value;
    }
  });

  const ensureAudioReady = async (audio: HTMLAudioElement) => {
    if (audio.readyState >= 1) {
      return;
    }

    await new Promise<void>((resolve, reject) => {
      const onLoadedMetadata = () => {
        cleanup();
        resolve();
      };

      const onError = () => {
        cleanup();
        reject(new Error(t('player.playback.audioLoadFailed')));
      };

      const cleanup = () => {
        audio.removeEventListener('loadedmetadata', onLoadedMetadata);
        audio.removeEventListener('error', onError);
      };

      audio.addEventListener('loadedmetadata', onLoadedMetadata, { once: true });
      audio.addEventListener('error', onError, { once: true });
    });
  };

  /**
   * 播放请求世代号。
   *
   * `playResult` 有两个挂起点（等音频元数据就绪、等 `play()` 真正起播），期间用户完全可能又发起一次播放
   * （点队列里另一条命中、按底栏「下一条」、点卡片 ▶）。没有世代号时，**先发起的慢请求会在恢复后把旧结果
   * 写回**，实测两种失效形态（0.27.0 实测记录）：
   *
   * 1. 音频已经前进到下一条，`currentTime` 被拨回旧位置、`currentPlayingHit` 与队列游标一起退回旧项
   *    —— 表现为"高亮停在旧行、下一条看起来没生效"；
   * 2. 陈旧请求的 `await audio.play()` 被新请求的 `audio.load()` 打断而 reject（AbortError），
   *    于是 `catch` 给用户弹一条**假错误**「播放失败: The play() request was interrupted by a new load
   *    request.」——播放本身其实是好的。
   *
   * 与 `useShadowReading.playbackGeneration` 同一形状：**异步续段与失败清理都必须认世代号**。
   */
  let playGeneration = 0;
  let pendingLoadGeneration = 0;

  const isStalePlay = (generation: number) => generation !== playGeneration;

  const resolveAudioFailureDetail = async (songId: string): Promise<string> => {
    if (!songId) {
      return t('player.playback.audioLoadFailed');
    }
    const serverError = await apiClient
      .getAudioError(songId)
      .then((res) => res.error?.trim() || '')
      .catch(() => '');
    return serverError || t('player.playback.audioLoadFailed');
  };

  const playResult = async (result: SearchHit, playOptions?: { isAutoAdvance?: boolean; startTime?: number }) => {
    const isSwitchingSong = Boolean(playingSongId.value) && result.songId !== playingSongId.value;
    const leaveReason = isSwitchingSong
      ? playOptions?.isAutoAdvance
        ? 'auto-song-switch'
        : 'manual-song-switch'
      : 'tab-switch';
    if (!(await timelineEditGuard.confirmLeave(leaveReason))) {
      return;
    }
    const generation = (playGeneration += 1);
    options.clearError();

    // 一开始播放就让其它播放器静默，且必须与"请求发出"同一拍（第一个 await 之前）：
    // 否则"先点单句播放、紧接着点全局播放"会出现两路音频叠着响。
    options.stopOtherPlayback();

    const resolvedAudioUrl = getSongAudioUrl(result.songId);
    const shouldResetSource = activeAudioUrl.value !== resolvedAudioUrl;
    const targetTime = Math.max(0, playOptions?.startTime ?? result.time);

    // ── 乐观落点 ──────────────────────────────────────────────────────────────
    // 游标与"当前命中"随**请求**立即前进，不等音频就绪。两处原因：
    //  1. 加载窗口内（实测可达 ~2.5s）按底栏「下一条」会基于**上一次**落点前进，而不是刚点的那一条；
    //  2. 高亮/上下曲可用性本来就该反映"我要去的地方"，不必等媒体就绪。
    // 整曲播放（`time = 0`）不是队列项，`findQueueIndex` 必然失配 → 此时**不动**游标，
    // 由调用方 `usePlaybackQueue.alignCursorToSongStart` 决定落点。
    const previousPlayingHit = currentPlayingHit.value;
    const previousPlayingSongId = playingSongId.value;
    const previousQueueIndex = options.currentQueueIndex.value;
    const previousPlayTime = currentPlayTime.value;
    const hitQueueIndex = options.findQueueIndex(result);
    currentPlayingHit.value = { ...result };
    // 整曲播放（time = 0）没有命中句身份，但音频侧身份必须按请求前进；
    // 否则同一首歌/下一首的自然结束会读到上一条身份（`ended` 自动推进守卫）。
    playingSongId.value = result.songId;
    if (shouldResetSource) {
      currentPlayTime.value = targetTime;
    }
    if (hitQueueIndex >= 0) {
      options.currentQueueIndex.value = hitQueueIndex;
    }

    try {
      if (shouldResetSource || (audioPlayer.value && audioPlayer.value.readyState < 1)) {
        pendingLoadGeneration = generation;
        isLoading.value = true;
      } else {
        pendingLoadGeneration = 0;
        isLoading.value = false;
      }

      if (shouldResetSource) {
        // 这一段在第一个 `await` 之前同步跑完：后发起的请求必然覆盖先发起的，无需世代号。
        activeAudioUrl.value = resolvedAudioUrl;
        options.onBeforeSwitchSong();
      }

      // Fire lyrics fetch in parallel with audio loading — the server
      // can handle both concurrently now that DB connections are cached
      // and metadata is lazily persisted (no repeated parseFile blocking).
      // 非换源分支（同歌重播）也要补拉：store 缓存命中即返回，幂等；否则「catalog 失效后
      // 后台重取失败 → 空缓存」会让同一首歌永久空白。
      // 失败由面板的空态呈现，fire-and-forget 这里必须接住 rejection。
      void options.ensureSongLines(result.songId).catch(() => undefined);

      const audio = audioPlayer.value;
      if (!audio) {
        throw new Error(t('player.playback.playerInitFailed'));
      }

      if (shouldResetSource) {
        // ⚠️ 必须等 Vue 把 `:src` 刷到元素上再 `load()`：`load()` 作用在元素**当时**的 src 上，
        // 而 ref 写入到属性更新之间隔着一次刷新 —— 实测不等待时 `load()` 打的是**上一首**的 src，
        // 只是靠"`load()` 会把 readyState 归零、逼 `ensureAudioReady` 去等新资源"侥幸成立，
        // 且白白多一次对旧资源的请求。
        await nextTick();
        if (isStalePlay(generation)) {
          return;
        }
        audio.load();
      } else if (audio.error != null) {
        audio.load();
      }

      await ensureAudioReady(audio);
      // ⚠️ 从这里起每一次写状态前都要重新确认自己没被取代：否则会把新请求的位置/游标覆盖回旧值。
      if (isStalePlay(generation)) {
        return;
      }
      audio.currentTime = targetTime;
      currentPlayTime.value = audio.currentTime;
      await audio.play();
      if (isStalePlay(generation)) {
        return;
      }
      pendingLoadGeneration = 0;
      isLoading.value = false;
      options.consumePlaybackTargetTrackIndex?.();
      // 起播成功后不再写游标/当前命中：落点已在上面乐观写过。
    } catch (playError) {
      // 被新请求取代时静默退出：那次 AbortError 是我们自己造成的，不是用户该看到的失败。
      if (isStalePlay(generation)) {
        return;
      }
      pendingLoadGeneration = 0;
      isLoading.value = false;
      // 回滚乐观落点：宁可回到"上一次真正起播成功的目标"，也绝不报告一个没到达的落点。
      currentPlayingHit.value = previousPlayingHit;
      playingSongId.value = previousPlayingSongId;
      options.currentQueueIndex.value = previousQueueIndex;
      currentPlayTime.value = previousPlayTime;
      options.clearPlaybackTargetTrackIndex?.();
      let detail = playError instanceof Error ? playError.message : t('tts.unknownError');
      if (playError instanceof Error && playError.message === t('player.playback.audioLoadFailed')) {
        detail = await resolveAudioFailureDetail(result.songId);
        if (isStalePlay(generation)) {
          return;
        }
      }
      options.setError(t('player.playback.playFailed', { detail }));
    }
  };

  /**
   * 启动恢复上次暂停的音频状态（ADR-0088）：只还原身份、歌词、进度与已知时长，
   * 不设置 `<audio>` `src`，避免在打开应用时触发磁盘或外链媒体流请求。
   */
  const restorePausedAudio = (state: { songId: string; hit: SearchHit; currentTime: number; duration: number }) => {
    playGeneration += 1;
    pendingLoadGeneration = 0;
    activeAudioUrl.value = '';
    playingSongId.value = state.songId;
    currentPlayingHit.value = { ...state.hit };
    currentPlayTime.value = Math.max(0, state.currentTime);
    duration.value = Math.max(0, state.duration);
    isPlaying.value = false;
    isLoading.value = false;
    void options.ensureSongLines(state.songId).catch(() => undefined);
  };

  const onLyricLineClick = async (targetTime: number) => {
    const effectiveTime = options.getEffectiveLyricTime(targetTime);
    if (!activeAudioUrl.value) {
      if (!playingSongId.value) {
        return;
      }
      await playResult(
        currentPlayingHit.value ?? {
          songId: playingSongId.value,
          time: 0,
          rawText: '',
          mediaKind: 'audio',
          tokens: []
        },
        { startTime: effectiveTime }
      );
      return;
    }
    const audio = audioPlayer.value;
    if (!audio) {
      return;
    }

    audio.currentTime = effectiveTime;
    currentPlayTime.value = audio.currentTime;
    if (audio.paused) {
      // 恢复全局播放同样要让其它播放器静默（同一时刻只允许一个音频在响）。
      options.stopOtherPlayback();
      await audio.play();
    }
  };

  const togglePlay = async () => {
    if (pendingLoadGeneration !== 0) {
      return;
    }
    if (!activeAudioUrl.value) {
      if (!playingSongId.value) {
        return;
      }
      await playResult(
        currentPlayingHit.value ?? {
          songId: playingSongId.value,
          time: 0,
          rawText: '',
          mediaKind: 'audio',
          tokens: []
        },
        { startTime: currentPlayTime.value }
      );
      return;
    }
    const audio = audioPlayer.value;
    if (!audio) {
      return;
    }

    if (audio.paused) {
      // 同上：全局播放器的"开始播放"一律先打断其它播放器。
      options.stopOtherPlayback();
      await audio.play();
      return;
    }
    audio.pause();
  };

  /**
   * 暂停全局播放器：**只暂停**，保留 `currentTime`、源与"当前播放的命中"，可恢复。
   *
   * 与 `stopShadowReading` / `stopVideo` 那种清进度的终止不同 —— 这是「插曲式暂停」
   * （ADR-0034）与三路互斥共用的出口：互斥打断全局播放器走的也是这一条（只 `pause()`、
   * 不复位世代号；`isPlaying` 由模板的 `@pause` 写回）。
   */
  const pauseAudio = (): void => {
    const audio = audioPlayer.value;
    if (audio && !audio.paused) {
      audio.pause();
    }
  };

  /**
   * 恢复全局播放器（释义弹窗关闭后 / 插曲结束时用，ADR-0034）。
   *
   * ⚠️ **不调 `stopOtherPlayback`**：恢复不是"开始一次新的播放"，而是"回到原处"。
   * 若此刻已有别路在响，说明播放上下文已经变了 —— 那是调用方（`usePlaybackInterlude`）
   * 先放弃恢复的责任，不是在这里把人家打断。
   *
   * 只在 `paused` 时动手（避免与用户的播放按钮打架），无源时静默放弃。
   */
  const resumeAudio = async (): Promise<void> => {
    const audio = audioPlayer.value;
    if (!audio || !activeAudioUrl.value || !audio.paused) {
      return;
    }

    try {
      await audio.play();
    } catch (playError) {
      // 与换源/换曲撞车时 `play()` 会被新的 `load()` 打断 —— 那是正常结果，不是失败。
      if ((playError as { name?: string } | null | undefined)?.name === 'AbortError') {
        return;
      }
      options.setError(
        t('player.playback.playFailed', {
          detail: playError instanceof Error ? playError.message : t('tts.unknownError')
        })
      );
    }
  };

  const onSeek = (event: Event) => {
    const target = event.target as HTMLInputElement;
    const nextTime = Math.max(0, Number(target.value));
    if (!Number.isFinite(nextTime)) {
      return;
    }
    if (!activeAudioUrl.value) {
      if (playingSongId.value) {
        currentPlayTime.value = nextTime;
      }
      return;
    }
    const audio = audioPlayer.value;
    if (!audio) {
      return;
    }
    audio.currentTime = nextTime;
    currentPlayTime.value = audio.currentTime;
  };

  const onVolumeChange = (event: Event) => {
    const audio = audioPlayer.value;
    const target = event.target as HTMLInputElement;
    const value = Number(target.value);
    volume.value = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : volume.value;
    if (audio) {
      audio.volume = songVolume.value;
    }
  };

  const onPlaybackRateChange = (event: Event) => {
    const audio = audioPlayer.value;
    const target = event.target as HTMLInputElement;
    const value = Number(target.value);
    playbackRate.value = Number.isFinite(value) ? Math.min(2.0, Math.max(0.5, value)) : playbackRate.value;
    if (audio) {
      audio.playbackRate = playbackRate.value;
    }
  };

  const setVolume = (value: number) => {
    const audio = audioPlayer.value;
    volume.value = Math.min(1, Math.max(0, value));
    if (audio) {
      audio.volume = songVolume.value;
    }
  };

  const setPlaybackRate = (value: number) => {
    const audio = audioPlayer.value;
    playbackRate.value = Math.min(2.0, Math.max(0.5, Math.round(value * 10) / 10));
    if (audio) {
      audio.playbackRate = playbackRate.value;
    }
  };

  const handleAudioTimeUpdate = () => {
    if (!audioPlayer.value || pendingLoadGeneration !== 0) {
      return;
    }
    currentPlayTime.value = audioPlayer.value.currentTime;
  };

  const handleLoadedMetadata = () => {
    if (!audioPlayer.value) {
      duration.value = 0;
      return;
    }
    duration.value = audioPlayer.value.duration ?? 0;
    audioPlayer.value.volume = songVolume.value;
    audioPlayer.value.playbackRate = playbackRate.value;

    // Write duration back to the DB so the song list sort/display uses it
    // without re-parsing the audio file — see ADR-004.
    const songId = playingSongId.value;
    const dur = duration.value;
    if (songId && dur > 0) {
      apiClient.updateSongDuration(songId, dur).catch(() => {
        // Fire-and-forget — best-effort cache write.
      });
    }
  };

  const handleAudioWaiting = () => {
    if (activeAudioUrl.value) {
      isLoading.value = true;
    }
  };

  const handleAudioPlaying = () => {
    isPlaying.value = true;
    isLoading.value = false;
  };

  const handleAudioCanPlay = () => {
    if (pendingLoadGeneration === 0) {
      isLoading.value = false;
    }
  };

  const handleAudioPause = () => {
    isPlaying.value = false;
    if (pendingLoadGeneration === 0) {
      isLoading.value = false;
    }
  };

  const handleAudioError = () => {
    if (pendingLoadGeneration !== 0 || !activeAudioUrl.value) {
      return;
    }
    isLoading.value = false;
    isPlaying.value = false;
    const failedSongId = playingSongId.value;
    void resolveAudioFailureDetail(failedSongId).then((detail) => {
      if (playingSongId.value !== failedSongId || !activeAudioUrl.value) {
        return;
      }
      options.setError(t('player.playback.playFailed', { detail }));
    });
  };

  return {
    audioPlayer,
    activeAudioUrl,
    playingSongId,
    currentPlayTime,
    duration,
    isPlaying,
    isLoading,
    currentQueueIndex: options.currentQueueIndex,
    currentPlayingHit,
    volume,
    /** 主控 × 歌曲补偿后的元素电平，供组合根扇出给影子播放（同一个对象，勿各造 computed）。 */
    songVolume,
    playbackRate,
    playResult,
    restorePausedAudio,
    onLyricLineClick,
    togglePlay,
    pauseAudio,
    resumeAudio,
    onSeek,
    onVolumeChange,
    onPlaybackRateChange,
    setVolume,
    setPlaybackRate,
    handleAudioTimeUpdate,
    handleLoadedMetadata,
    handleAudioWaiting,
    handleAudioPlaying,
    handleAudioCanPlay,
    handleAudioPause,
    handleAudioError
  };
}
