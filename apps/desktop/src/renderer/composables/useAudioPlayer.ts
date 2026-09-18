import { ref, type Ref } from 'vue';
import type { SearchHitItem as SearchHit } from '@shared/types/search.js';
import { getSongAudioUrl } from '../utils/audioUrl.js';

interface UseAudioPlayerOptions {
  // The player only reads queue entries; the readonly ref keeps this option
  // covariant so callers can pass queues of narrower entry types (e.g. QueueEntry).
  playbackQueue: Readonly<Ref<SearchHit[]>>;
  /**
   * 当前队列游标。**所有权在队列侧**（usePlaybackQueue）：删除队列条目会引起游标平移，
   * 那是队列语义；播放器只读写传入的 ref，不再自己创建。
   */
  currentQueueIndex: Ref<number>;
  /** 确保某首歌的歌词行已加载（按 songId 缓存，重复调用不重复请求）。 */
  ensureSongLines: (songId: string) => Promise<unknown>;
  findQueueIndex: (target: SearchHit) => number;
  getEffectiveLyricTime: (lineTime: number) => number;
  onBeforeSwitchSong: () => void;
  setError: (message: string) => void;
  clearError: () => void;
}

export function useAudioPlayer(options: UseAudioPlayerOptions) {
  const audioPlayer = ref<HTMLAudioElement | null>(null);
  const activeAudioUrl = ref('');
  const playingSongId = ref('');
  const currentPlayTime = ref(0);
  const duration = ref(0);
  const isPlaying = ref(false);
  const currentPlayingHit = ref<SearchHit | null>(null);
  const volume = ref(0.2);
  const playbackRate = ref(1);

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
        reject(new Error('音频加载失败'));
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

  const isStalePlay = (generation: number) => generation !== playGeneration;

  const playResult = async (result: SearchHit) => {
    const generation = (playGeneration += 1);
    options.clearError();

    try {
      const resolvedAudioUrl = getSongAudioUrl(result.songId);

      const shouldResetSource = activeAudioUrl.value !== resolvedAudioUrl;
      if (shouldResetSource) {
        // 这一段在第一个 `await` 之前同步跑完：后发起的请求必然覆盖先发起的，无需世代号。
        activeAudioUrl.value = resolvedAudioUrl;
        playingSongId.value = result.songId;
        options.onBeforeSwitchSong();
        // Fire lyrics fetch in parallel with audio loading — the server
        // can handle both concurrently now that DB connections are cached
        // and metadata is lazily persisted (no repeated parseFile blocking).
        void options.ensureSongLines(result.songId);
      }

      const audio = audioPlayer.value;
      if (!audio) {
        throw new Error('播放器初始化失败');
      }

      if (shouldResetSource) {
        audio.load();
      }

      await ensureAudioReady(audio);
      // ⚠️ 从这里起每一次写状态前都要重新确认自己没被取代：否则会把新请求的位置/游标覆盖回旧值。
      if (isStalePlay(generation)) {
        return;
      }
      audio.currentTime = Math.max(0, result.time);
      currentPlayTime.value = audio.currentTime;
      await audio.play();
      if (isStalePlay(generation)) {
        return;
      }
      currentPlayingHit.value = { ...result };
      options.currentQueueIndex.value = options.findQueueIndex(result);
    } catch (playError) {
      // 被新请求取代时静默退出：那次 AbortError 是我们自己造成的，不是用户该看到的失败。
      if (isStalePlay(generation)) {
        return;
      }
      options.setError(`播放失败: ${playError instanceof Error ? playError.message : '未知错误'}`);
    }
  };

  const playPrevious = async () => {
    if (options.currentQueueIndex.value <= 0) {
      return;
    }

    const targetIndex = options.currentQueueIndex.value - 1;
    const target = options.playbackQueue.value[targetIndex];
    if (!target) {
      return;
    }
    await playResult(target);
  };

  const playNext = async () => {
    const targetIndex = options.currentQueueIndex.value + 1;
    const target = options.playbackQueue.value[targetIndex];
    if (!target) {
      return;
    }
    await playResult(target);
  };

  const onLyricLineClick = async (targetTime: number) => {
    const audio = audioPlayer.value;
    if (!audio || !activeAudioUrl.value) {
      return;
    }

    audio.currentTime = options.getEffectiveLyricTime(targetTime);
    currentPlayTime.value = audio.currentTime;
    if (audio.paused) {
      await audio.play();
    }
  };

  const togglePlay = async () => {
    const audio = audioPlayer.value;
    if (!audio || !activeAudioUrl.value) {
      return;
    }

    if (audio.paused) {
      await audio.play();
      return;
    }
    audio.pause();
  };

  const onSeek = (event: Event) => {
    const audio = audioPlayer.value;
    if (!audio) {
      return;
    }
    const target = event.target as HTMLInputElement;
    audio.currentTime = Number(target.value);
    currentPlayTime.value = audio.currentTime;
  };

  const onVolumeChange = (event: Event) => {
    const audio = audioPlayer.value;
    const target = event.target as HTMLInputElement;
    const value = Number(target.value);
    volume.value = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : volume.value;
    if (audio) {
      audio.volume = volume.value;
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
      audio.volume = volume.value;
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
    if (!audioPlayer.value) {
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
    audioPlayer.value.volume = volume.value;
    audioPlayer.value.playbackRate = playbackRate.value;

    // Write duration back to the DB so the song list sort/display uses it
    // without re-parsing the audio file — see ADR-004.
    const songId = playingSongId.value;
    const dur = duration.value;
    if (songId && dur > 0) {
      fetch('http://localhost:3001/api/song-duration', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ songId, durationSec: dur })
      }).catch(() => {
        // Fire-and-forget — best-effort cache write.
      });
    }
  };

  return {
    audioPlayer,
    activeAudioUrl,
    playingSongId,
    currentPlayTime,
    duration,
    isPlaying,
    currentQueueIndex: options.currentQueueIndex,
    currentPlayingHit,
    volume,
    playbackRate,
    playResult,
    playPrevious,
    playNext,
    onLyricLineClick,
    togglePlay,
    onSeek,
    onVolumeChange,
    onPlaybackRateChange,
    setVolume,
    setPlaybackRate,
    handleAudioTimeUpdate,
    handleLoadedMetadata
  };
}
