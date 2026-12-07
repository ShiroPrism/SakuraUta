import { computed, ref, watch, type Ref } from 'vue';
import type { LyricPanelMode } from './useLyricsDisplay.js';
import type { NowPlayingLeftTab } from '../types/ui.js';
import { findLineIndexAtOrBefore } from '../utils/lyricLines.js';
import { applyTemporaryOffsetToTime } from '../utils/temporaryLyricOffset.js';

interface UseTokenizationSyncOptions {
  playingSongId: Ref<string>;
  isPlaying: Ref<boolean>;
  isNowPlayingOpen: Ref<boolean>;
  nowPlayingLeftTab: Ref<NowPlayingLeftTab>;
  lyricPanelMode: Ref<LyricPanelMode>;
  displayedSongLines: Ref<readonly { time: number }[]>;
  /** 影子元素当前播放时间；timeupdate 逐行推进。 */
  shadowPlaybackTime: Ref<number | null>;
  /** 影子播放请求的第一段起点；在 metadata probe 前同步发布。 */
  shadowRequestedSegmentStart: Ref<number | null>;
  /** 影子播放真正 seek 后的当前段起点；null = 未处于影子播放。 */
  shadowCurrentSegmentStart: Ref<number | null>;
  /** 当前歌曲的临时时间偏移（秒）；用于把实际音频播放时间映射回源歌词行。 */
  temporaryLyricOffset?: Ref<number>;
}

/**
 * 分词面板的同步口径：面板何时可见、按哪一行同步。
 *
 * 影子播放输入之间存在固定优先级：当前播放行 → 实际段起点 → metadata probe 前的请求起点
 * → 最近钉住的行。所有时间先量化为歌词行自身的时间戳，避免 timeupdate 触发无谓取数。
 * 当前行一出现就同步钉住，因此 probe 失败/停止后仍保留最后阅读上下文；只有
 * 「回到时间轴模式并开始播放」或切歌才解除。
 */
export function useTokenizationSync(options: UseTokenizationSyncOptions) {
  const metadataPinnedTokenLineTime = ref<number | null>(null);

  const isTokenizationPanelVisible = computed(
    () => options.isNowPlayingOpen.value && options.nowPlayingLeftTab.value === 'tokenization'
  );

  const resolveLineTime = (rawTime: number | null): number | null => {
    if (rawTime === null) {
      return null;
    }
    const lines = options.displayedSongLines.value;
    const offset = options.temporaryLyricOffset?.value ?? 0;
    if (offset === 0) {
      const index = findLineIndexAtOrBefore(lines, rawTime);
      return index >= 0 ? lines[index].time : null;
    }
    const effectiveLines = lines.map((line) => ({
      time: applyTemporaryOffsetToTime(line.time, offset)
    }));
    const index = findLineIndexAtOrBefore(effectiveLines, rawTime);
    return index >= 0 ? lines[index].time : null;
  };

  const shadowLineTime = computed(() => {
    return (
      resolveLineTime(options.shadowPlaybackTime.value) ??
      resolveLineTime(options.shadowCurrentSegmentStart.value) ??
      resolveLineTime(options.shadowRequestedSegmentStart.value)
    );
  });

  const forcedLineTime = computed(() => shadowLineTime.value ?? metadataPinnedTokenLineTime.value);

  watch(
    shadowLineTime,
    (lineTime) => {
      if (lineTime !== null) {
        metadataPinnedTokenLineTime.value = lineTime;
      }
    },
    { flush: 'sync' }
  );

  watch([options.lyricPanelMode, options.isPlaying], ([panelMode, playing]) => {
    if (panelMode === 'timeline' && playing) {
      metadataPinnedTokenLineTime.value = null;
    }
  });

  watch(options.playingSongId, () => {
    metadataPinnedTokenLineTime.value = null;
  });

  return {
    isTokenizationPanelVisible,
    forcedLineTime,
    /**
     * The line retained after shadow playback ends. Grammar detail uses this
     * only for its own block; left-panel synchronization still consumes the
     * higher-priority `forcedLineTime`.
     */
    metadataPinnedTokenLineTime
  };
}
