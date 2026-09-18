import { computed, ref, watch, type Ref } from 'vue';
import type { LyricPanelMode } from './useLyricsDisplay.js';
import type { NowPlayingLeftTab } from '../types/ui.js';

interface UseTokenizationSyncOptions {
  playingSongId: Ref<string>;
  isPlaying: Ref<boolean>;
  isNowPlayingOpen: Ref<boolean>;
  nowPlayingLeftTab: Ref<NowPlayingLeftTab>;
  lyricPanelMode: Ref<LyricPanelMode>;
  /** 影子播放（歌词元信息面板的单句朗读）当前句起点；null = 未在影子播放。 */
  shadowCurrentSegmentStart: Ref<number | null>;
}

/**
 * 分词面板的同步口径：面板何时可见、按哪一行同步。
 *
 * 两处输入之间存在优先级——影子播放（forcedLineTime）播放到哪一行，分词就跟到哪一行，
 * 优先于「手动钉住的行」（metadataPinnedTokenLineTime）。钉住只在影子播放停止后生效，
 * 且在「回到时间轴模式并开始播放」或切歌时解除。
 */
export function useTokenizationSync(options: UseTokenizationSyncOptions) {
  const metadataPinnedTokenLineTime = ref<number | null>(null);

  const isTokenizationPanelVisible = computed(
    () => options.isNowPlayingOpen.value && options.nowPlayingLeftTab.value === 'tokenization'
  );

  const forcedLineTime = computed(() => {
    if (options.shadowCurrentSegmentStart.value !== null) {
      return options.shadowCurrentSegmentStart.value;
    }

    return metadataPinnedTokenLineTime.value;
  });

  watch(options.shadowCurrentSegmentStart, (segmentStart) => {
    if (segmentStart !== null) {
      metadataPinnedTokenLineTime.value = segmentStart;
    }
  });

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
    forcedLineTime
  };
}
