import { ref } from 'vue';
import type { NowPlayingLeftTab } from '../types/ui.js';

interface UsePlaybackPanelsOptions {
  /**
   * 运行时读取当前播放的歌曲 ID。
   * 播放器状态在本模块之后创建（模块间存在创建顺序），故用回调而非 ref 参数。
   */
  getPlayingSongId: () => string;
}

/**
 * 播放浮层编排：正在播放面板（含左侧页签）与播放队列面板的开关状态。
 *
 * 只持有「哪个播放面板是开着的」，不持有面板内容——队列内容见 usePlaybackQueue，
 * 播放器状态见 useAudioPlayer。
 */
export function usePlaybackPanels(options: UsePlaybackPanelsOptions) {
  const isNowPlayingOpen = ref(false);
  const nowPlayingLeftTab = ref<NowPlayingLeftTab>('queue');
  // Queue panel open state (subtask C): toggled by the player-bar queue button,
  // closed by the panel header X or Escape (Escape 由 QueuePanel 自行监听)。
  const isQueuePanelOpen = ref(false);

  const openNowPlaying = () => {
    // Default to tokenized lyrics when a song is already playing.
    // ⚠️ 保持现状口径（ADR-0024 D7）：从搜索结果点「全局播放」进来时**有歌在播**，因此默认落在
    // 「分词」而不是刚装载好的「播放队列」——这是被明确接受的行为，不要顺手"修正"它。
    nowPlayingLeftTab.value = options.getPlayingSongId() ? 'tokenization' : 'queue';
    isNowPlayingOpen.value = true;
  };

  const closeNowPlaying = () => {
    isNowPlayingOpen.value = false;
  };

  const toggleNowPlaying = () => {
    if (isNowPlayingOpen.value) {
      closeNowPlaying();
      return;
    }
    openNowPlaying();
  };

  const toggleQueuePanel = () => {
    isQueuePanelOpen.value = !isQueuePanelOpen.value;
  };

  const closeQueuePanel = () => {
    isQueuePanelOpen.value = false;
  };

  return {
    isNowPlayingOpen,
    nowPlayingLeftTab,
    isQueuePanelOpen,
    openNowPlaying,
    closeNowPlaying,
    toggleNowPlaying,
    toggleQueuePanel,
    closeQueuePanel
  };
}
