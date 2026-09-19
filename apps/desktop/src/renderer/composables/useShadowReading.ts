import { ref, watch, type Ref } from 'vue';

import { FALLBACK_LINE_DURATION_SEC } from '../utils/lyricLines.js';

interface ShadowSegment {
  start: number;
  /** null means play until ~5 s after start (last entry fall-back) */
  end: number | null;
}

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
   * 让**另一个**影子播放实例静默。本模块被实例化两次（搜索/歌词面板的单句播放、五十音单句），
   * 两者是各自独立的 `<audio>`，互不知道对方存在 —— 没有这个回调时"先点五十音单句、再点搜索里的
   * 单句播放"会两路同时响。可选：单实例场景不需要传。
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
        reject(new Error('音频加载失败'));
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
    shadowCurrentSegmentStart.value = null;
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
    shadowAudio.currentTime = segment.start;

    const onTimeUpdate = () => {
      if (generation !== playbackGeneration) {
        return;
      }
      if (shadowAudio.currentTime >= endTime) {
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

  const startPlayback = (rawSegments: ShadowSegment[], loop: boolean, key: string, songId: string) => {
    if (rawSegments.length === 0) return;

    // 同 key 同模式再点 = 停止。放在取源之前：停止不需要知道音频地址。
    if (shadowActiveKey.value === key && shadowIsLooping.value === loop && isShadowPlaying.value) {
      playbackGeneration += 1;
      cleanup();
      return;
    }

    // 目标解析失败时**什么都不动** —— 尤其不暂停全局播放器，
    // 否则会留下"音乐被暂停且没别的东西在响"的假死状态。
    const url = options.resolveAudioUrl(songId);
    if (!url) {
      return;
    }

    playbackGeneration += 1;
    const generation = playbackGeneration;

    // Pause the main audio — not resumed after shadow reading ends (per requirements)
    options.pauseMainAudio();
    // 并让另一个影子实例静默：同一时刻只允许一个音频在响。
    // ⚠️ 必须放在上面两处 return（同 key 停止、取源失败）之后 —— 那些分支不该影响别的播放器。
    options.stopOtherPlayback?.();

    if (cleanupTimeUpdate) {
      cleanupTimeUpdate();
      cleanupTimeUpdate = null;
    }
    shadowAudio.pause();
    stopRequested = false;

    // Fresh run (new key or restart): clear any stale paused flag from a previous run
    isShadowPaused.value = false;

    // Sync audio source to the requested target song
    if (shadowAudio.src !== url) {
      shadowAudio.src = url;
    }
    // Always sync volume before playing
    shadowAudio.volume = options.volume.value;

    const segments = mergeConsecutiveSegments(rawSegments);
    currentSegments = segments;
    currentSegmentIndex = 0;
    isLooping = loop;
    isShadowPlaying.value = true;
    shadowActiveKey.value = key;
    shadowIsLooping.value = loop;

    void playSegment(segments[0], generation);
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
    shadowIsLooping,
    shadowCurrentSegmentStart,
    playSingleLine,
    loopSingleLine,
    playMultipleSegments,
    loopMultipleSegments,
    stopShadowReading,
    pauseShadowReading,
    resumeShadowReading
  };
}
