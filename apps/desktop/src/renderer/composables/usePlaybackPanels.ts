import { ref } from 'vue';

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
  const nowPlayingLeftTab = ref<'cover' | 'tokenization'>('cover');
  // Queue panel open state (subtask C): toggled by the player-bar queue button,
  // closed by the panel header X or Escape (Escape 由 QueuePanel 自行监听)。
  const isQueuePanelOpen = ref(false);

  const openNowPlaying = () => {
    // Default to tokenized lyrics when a song is already playing.
    nowPlayingLeftTab.value = options.getPlayingSongId() ? 'tokenization' : 'cover';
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
