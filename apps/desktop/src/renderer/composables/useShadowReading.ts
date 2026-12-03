import { ref, watch, type Ref } from 'vue';

import { t } from '../i18n/index.js';
import { FALLBACK_LINE_DURATION_SEC } from '../utils/lyricLines.js';

/**
 * 供歌词定位消费的时间必须严格早于片段终点；真实媒体时间仍保持原值。
 * 1ms 足以落在终点前的同一句内，又不会改变句尾自停/续段的判定。
 */
const SEGMENT_END_PUBLISH_EPSILON_SEC = 0.001;

interface ShadowSegment {
  start: number;
  /** null means play until ~5 s after start (last entry fall-back) */
  end: number | null;
}

const isValidShadowSegment = (segment: ShadowSegment): boolean => {
  if (!Number.isFinite(segment.start) || segment.start < 0) {
    return false;
  }
  const end = segment.end ?? segment.start + FALLBACK_LINE_DURATION_SEC;
  return Number.isFinite(end) && end > segment.start;
};

interface UseShadowReadingOptions {
  /**
   * 按 songId 解析音频地址。
   *
   * 曾经是一个由调用方在外面赋值的 `activeAudioUrl` ref，实际取值就是"全局播放器当前那首歌"，
   * 于是"试听另一首歌的某一句"做不到（搜索结果命中常属于另一首歌）。改成按 songId 解析后，
   * 播放目标由每次播放请求显式给出。
   */
  resolveAudioUrl: (songId: string) => string;
  volume: Ref<number>;
  pauseMainAudio: () => void;
  /**
   * 让**别路**静默。本模块现为单实例（搜索/歌词面板的单句播放），但视频播放器是另一条独立的
   * 发声路径、本模块不知道它存在 —— 没有这个回调时"先点视频单句试听、再点搜索里的单句播放"
   * 会两路同时响（ADR-0026：任一路开始播放都必须先让别路静默）。可选：无别路的场景不需要传。
   */
  stopOtherPlayback?: () => void;
}

/**
 * 单句播放（影子播放）：用独立 `<audio>` 播放若干时间区间，与全局播放器相互独立。
 *
 * 每个播放入口都必须给出 `songId` —— 目标歌曲是"放哪首歌的哪一段"这件事的一半，
 * 留默认值就等于把它重新变成隐含状态。暂停全局播放、句尾自停、不自动恢复都是既有语义。
 */
export function useShadowReading(options: UseShadowReadingOptions) {
  const shadowAudio = new Audio();

  // Keep shadow volume in sync with main player
  watch(
    options.volume,
    (v) => {
      shadowAudio.volume = v;
    },
    { immediate: true }
  );

  const isShadowPlaying = ref(false);
  const isShadowPaused = ref(false);
  const shadowActiveKey = ref('');
  const shadowIsLooping = ref(false);
  const shadowCurrentSegmentStart = ref<number | null>(null);
  /**
   * 本次请求的第一段起点。它必须在 metadata probe 之前同步发布，供分词面板立刻切换上下文；
   * `shadowCurrentSegmentStart` 仍只表示真正 seek 后的当前段。
   */
  const shadowRequestedSegmentStart = ref<number | null>(null);
  /** 影子元素当前播放时间；timeupdate 驱动左栏与块详情的逐行同步。 */
  const shadowPlaybackTime = ref<number | null>(null);

  // Internal playback state
  let currentSegments: ShadowSegment[] = [];
  let currentSegmentIndex = 0;
  let isLooping = false;
  let stopRequested = false;
  let cleanupTimeUpdate: (() => void) | null = null;
  /**
   * 本次播放的世代号。
   *
   * 每次 start/stop/pause/resume 都自增；所有异步续段（等待音频就绪、play() 的
   * Promise、换段）在继续前都必须确认自己仍是当前世代，否则直接放弃。
   * 没有它时，上一次尝试的失败回调会清掉**新的**播放状态，表现为"点了播放却没声音"。
   */
  let playbackGeneration = 0;
  /**
   * 探测在途期间的「这次在途起播的身份」（目标 key）。
   *
   * 本版把 `isShadowPlaying` / `shadowActiveKey` 推迟到提交点才写，探测窗口内它们仍是旧值；
   * 没有这条状态时「探测期间再点同一行」会被"同 key 正在播 = 停止"漏过、误判成切换目标
   * 而再起一次探测。它只在探测期间有意义：提交、作废（同 key 取消 / stopShadowReading）时清空。
   * 同时公开给 UI owner，用于在提交态变化前区分「仍在探测」「失败」与「已被取代」。
   */
  const shadowPendingKey = ref('');

  // 兜底时长与视频试听共用同一个常量（`utils/lyricLines.ts`）：两处必须一致。
  // 注意它是**兜底**：有下一行时用"下一行 − 0.2s"（由调用方在 `getDisplayLineEndTime` 里算好），
  // 字幕行则有自己的结束时间，不会走到这里。

  /** 等待音频元数据就绪。未就绪就写 currentTime 会被丢弃，play() 也可能被中断。 */
  const ensureShadowReady = async () => {
    if (shadowAudio.readyState >= 1) {
      return;
    }

    await new Promise<void>((resolve, reject) => {
      const detach = () => {
        shadowAudio.removeEventListener('loadedmetadata', onLoadedMetadata);
        shadowAudio.removeEventListener('error', onError);
      };
      const onLoadedMetadata = () => {
        detach();
        resolve();
      };
      const onError = () => {
        detach();
        reject(new Error(t('player.playback.audioLoadFailed')));
      };

      shadowAudio.addEventListener('loadedmetadata', onLoadedMetadata, { once: true });
      shadowAudio.addEventListener('error', onError, { once: true });
    });
  };

  /**
   * Merge segments whose end === next.start so consecutive LRC lines
   * play as one uninterrupted range without seek/pause gaps.
   */
  const mergeConsecutiveSegments = (segments: ShadowSegment[]): ShadowSegment[] => {
    if (segments.length === 0) return [];
    const merged: ShadowSegment[] = [];
    let cur = { ...segments[0] };
    for (let i = 1; i < segments.length; i++) {
      const next = segments[i];
      if (cur.end !== null && Math.abs(cur.end - next.start) < 0.005) {
        // Consecutive — extend current range to cover next segment
        cur = { start: cur.start, end: next.end };
      } else {
        merged.push(cur);
        cur = { ...next };
      }
    }
    merged.push(cur);
    return merged;
  };

  const cleanup = () => {
    if (cleanupTimeUpdate) {
      cleanupTimeUpdate();
      cleanupTimeUpdate = null;
    }
    shadowAudio.pause();
    isShadowPlaying.value = false;
    isShadowPaused.value = false;
    shadowActiveKey.value = '';
    shadowIsLooping.value = false;
    // 先清 requested 再清 current：同步 watcher 会保留最近一次真实段起点，
    // 而不是把多段播放退回请求中的第一段。
    shadowRequestedSegmentStart.value = null;
    shadowCurrentSegmentStart.value = null;
    // playbackTime 最后清：同步 watcher 还能看到最后位置并钉住当前歌词行。
    shadowPlaybackTime.value = null;
    currentSegments = [];
    currentSegmentIndex = 0;
    isLooping = false;
    stopRequested = false;
  };

  const playSegment = async (segment: ShadowSegment, generation: number) => {
    if (generation !== playbackGeneration) {
      return;
    }

    // Remove old listener if any
    if (cleanupTimeUpdate) {
      cleanupTimeUpdate();
      cleanupTimeUpdate = null;
    }

    const endTime = segment.end ?? segment.start + FALLBACK_LINE_DURATION_SEC;
    // 有效区间下这仍严格早于终点；极短正区间/浮点不可再分的极端终点则落在起点。
    const endMinusEpsilon = endTime - SEGMENT_END_PUBLISH_EPSILON_SEC;
    const lastLyricTimeBeforeEnd = endMinusEpsilon < endTime ? Math.max(segment.start, endMinusEpsilon) : segment.start;

    // 音频源刚换过时必须等元数据就绪，否则 currentTime 与 play() 都可能被丢弃。
    try {
      await ensureShadowReady();
    } catch {
      if (generation === playbackGeneration) {
        cleanup();
      }
      return;
    }
    if (generation !== playbackGeneration) {
      return;
    }
    // 等待期间被暂停：不要用就绪后的 seek+play 覆盖暂停意图。
    if (isShadowPaused.value) {
      return;
    }

    shadowCurrentSegmentStart.value = segment.start;
    shadowPlaybackTime.value = segment.start;
    shadowAudio.currentTime = segment.start;

    const onTimeUpdate = () => {
      if (generation !== playbackGeneration) {
        return;
      }
      const actualTime = shadowAudio.currentTime;
      // Clamp only the time published to lyric consumers. The element's real currentTime
      // stays untouched so the same event still detects the end and advances normally.
      shadowPlaybackTime.value = Number.isFinite(actualTime)
        ? Math.min(Math.max(actualTime, segment.start), lastLyricTimeBeforeEnd)
        : lastLyricTimeBeforeEnd;
      if (actualTime >= endTime) {
        if (stopRequested) {
          cleanup();
          return;
        }

        // Advance to next segment or loop
        const nextIndex = currentSegmentIndex + 1;
        if (nextIndex < currentSegments.length) {
          currentSegmentIndex = nextIndex;
          void playSegment(currentSegments[nextIndex], generation);
        } else if (isLooping) {
          // Restart from first segment
          currentSegmentIndex = 0;
          void playSegment(currentSegments[0], generation);
        } else {
          cleanup();
        }
      }
    };

    shadowAudio.addEventListener('timeupdate', onTimeUpdate);
    cleanupTimeUpdate = () => shadowAudio.removeEventListener('timeupdate', onTimeUpdate);

    try {
      await shadowAudio.play();
    } catch {
      // 只有仍然是当前世代才算真失败：上一次尝试被新目标打断时，
      // 它的 play() 会以 AbortError 拒绝，此时清理会误伤正在播的那一段。
      if (generation === playbackGeneration) {
        cleanup();
      }
    }
  };

  /**
   * 起播 = 「探测段 + 提交段」两段式（design §3.2）：
   * 探测段只动自己，提交段才静默别路 —— 不变量是**永不允许**出现
   * 「主音频被暂停而没有任何东西在响」。旧的 `if (!url) return` 守卫恒不触发
   * （resolveAudioUrl 是模板字符串拼接，恒非空），"取源失败"改由就绪探测真正判定：
   * 元数据未就绪（404 / 文件丢失 / 网络失败 / 解码失败）⇒ 什么都不动，主音频继续播。
   */
  const startPlayback = (rawSegments: ShadowSegment[], loop: boolean, key: string, songId: string) => {
    if (rawSegments.length === 0) return;
    const requestedSegmentStart = rawSegments[0].start;

    // 同 key 同模式再点 = 停止。放在取源与探测之前：停止不需要知道音频地址；
    // 且必须早于任何 await 与任何副作用。
    if (shadowActiveKey.value === key && shadowIsLooping.value === loop && isShadowPlaying.value) {
      playbackGeneration += 1;
      cleanup();
      return;
    }

    // 探测在途时再点同一行 = 取消这次在途起播（R4）：世代自增作废在途探测，清掉在途身份。
    // 之所以要和"正在播"分开判：两个提交态 ref 推迟到探测成功后才写，探测窗口内它们仍是旧值。
    if (shadowPendingKey.value === key) {
      playbackGeneration += 1;
      shadowPendingKey.value = '';
      shadowRequestedSegmentStart.value = null;
      return;
    }

    // 非法区间不探测、不产生跨路副作用；放在停止/取消判定之后，保持同 key 停止语义。
    if (!rawSegments.every(isValidShadowSegment)) return;

    playbackGeneration += 1;
    const generation = playbackGeneration;

    // ── 探测段：只动自己 ──
    // 先同步发布请求目标，再设 src / 等待 metadata。分词面板不能等真正 seek 后才响应。
    shadowRequestedSegmentStart.value = requestedSegmentStart;
    // 换 src 必然中断自己正在播的那一句，所以先清**本模块**的播放状态：
    // 探测窗口内 UI 的读数是"什么都没在播、主音频仍在播"——两句都是真话；
    // 探测失败时它继续是真话（"无事发生"），成功则由下面的提交段改写。
    // ⚠️ 这一段绝不允许调用 pauseMainAudio() 或 stopOtherPlayback()。
    if (cleanupTimeUpdate) {
      cleanupTimeUpdate();
      cleanupTimeUpdate = null;
    }
    shadowAudio.pause();
    stopRequested = false;
    isShadowPlaying.value = false;
    isShadowPaused.value = false;
    shadowActiveKey.value = '';
    shadowPendingKey.value = '';
    shadowIsLooping.value = false;
    shadowCurrentSegmentStart.value = null;
    shadowPlaybackTime.value = null;
    currentSegments = [];
    currentSegmentIndex = 0;
    isLooping = false;

    // Sync audio source to the requested target song
    const url = options.resolveAudioUrl(songId);
    if (shadowAudio.src !== url) {
      shadowAudio.src = url;
    } else if (shadowAudio.error != null) {
      // A failed media element is terminal: assigning the same src again does
      // not restart loading. Explicitly reload before waiting for metadata so
      // retrying the same preview can actually probe the source again.
      shadowAudio.load();
    }
    // Always sync volume before playing（options.volume 是上游注入的 composed 电平，原样写入，不再乘）
    shadowAudio.volume = options.volume.value;
    shadowPendingKey.value = key;

    // 保持 startPlayback 的同步签名（R6）：探测与提交以 fire-and-forget 的微任务续完。
    void (async () => {
      try {
        await ensureShadowReady();
      } catch {
        // 探测失败：仍是当前世代（没被新点击顶掉、也没被 stop 作废）才清在途身份，
        // 然后把这次起播整体作废 —— 别路一根手指都不碰，主音频继续播。
        if (generation === playbackGeneration) {
          shadowPendingKey.value = '';
          shadowRequestedSegmentStart.value = null;
          shadowPlaybackTime.value = null;
        }
        return;
      }
      if (generation !== playbackGeneration) {
        return; // 探测窗口内被更新的点击（另一行 / 同 key 取消 / stopShadowReading）取代。
      }

      // ── 提交段：从这里起必然出声，先静默别路再出声（R3）──
      // ADR-0026 决策 1：影子的 stopOtherPlayback 必须**紧跟**在 pauseMainAudio() 之后，这两行保持相邻。
      options.pauseMainAudio();
      options.stopOtherPlayback?.();

      const segments = mergeConsecutiveSegments(rawSegments);
      currentSegments = segments;
      currentSegmentIndex = 0;
      isLooping = loop;
      isShadowPlaying.value = true;
      shadowActiveKey.value = key;
      shadowIsLooping.value = loop;
      shadowPendingKey.value = '';

      void playSegment(segments[0], generation);
    })();
  };

  const playSingleLine = (startSec: number, endSec: number | null, key: string, songId: string) => {
    startPlayback([{ start: startSec, end: endSec }], false, key, songId);
  };

  const loopSingleLine = (startSec: number, endSec: number | null, key: string, songId: string) => {
    startPlayback([{ start: startSec, end: endSec }], true, key, songId);
  };

  const playMultipleSegments = (segments: ShadowSegment[], key: string, songId: string) => {
    startPlayback(segments, false, key, songId);
  };

  const loopMultipleSegments = (segments: ShadowSegment[], key: string, songId: string) => {
    startPlayback(segments, true, key, songId);
  };

  const stopShadowReading = () => {
    stopRequested = true;
    // 让在途的"等待就绪 → seek → play"续段作废，否则它会在停止后把声音放起来。
    playbackGeneration += 1;
    // 与世代自增同拍清掉在途身份：否则残留的 shadowPendingKey 会把停止后"再点同一行"
    // 误判成"取消在途"，那一行就再也播不起来。
    shadowPendingKey.value = '';
    cleanup();
  };

  /** Pause the active shadow playback (no-op unless currently playing and not already paused). */
  const pauseShadowReading = () => {
    if (!isShadowPlaying.value || isShadowPaused.value) return;
    shadowAudio.pause();
    isShadowPaused.value = true;
  };

  /** Resume a paused shadow playback (no-op unless paused). End-of-line stop stays effective after resume. */
  const resumeShadowReading = () => {
    if (!isShadowPlaying.value || !isShadowPaused.value) return;
    void shadowAudio.play();
    isShadowPaused.value = false;
  };

  return {
    isShadowPlaying,
    isShadowPaused,
    shadowActiveKey,
    shadowPendingKey,
    shadowIsLooping,
    shadowCurrentSegmentStart,
    shadowPlaybackTime,
    shadowRequestedSegmentStart,
    playSingleLine,
    loopSingleLine,
    playMultipleSegments,
    loopMultipleSegments,
    stopShadowReading,
    pauseShadowReading,
    resumeShadowReading
  };
}
