import { onMounted, onUnmounted, ref } from 'vue';

export function useWindowControls() {
  const isMaximized = ref(false);
  const isFullScreen = ref(false);
  const isElectron = typeof window !== 'undefined' && Boolean(window.okashi?.windowMinimize);

  const updateMaximizedState = async () => {
    if (!isElectron) return;
    isMaximized.value = await window.okashi.windowIsMaximized();
  };

  const updateFullScreenState = async () => {
    if (!isElectron) return;
    isFullScreen.value = await window.okashi.windowIsFullscreen();
  };

  const minimize = async () => {
    if (!isElectron) return;
    await window.okashi.windowMinimize();
  };

  const maximize = async () => {
    if (!isElectron) return;
    await window.okashi.windowMaximize();
    await updateMaximizedState();
  };

  const close = async () => {
    if (!isElectron) return;
    await window.okashi.windowClose();
  };

  // 用 invoke 返回的意图值而不是回读 `isFullScreen()`：Windows 上 setFullScreen 异步生效，
  // 立刻回读会拿到旧值。若 OS 实际没切成，`onWindowFullscreenChange` 会把真值纠回来。
  const toggleFullscreen = async () => {
    if (!isElectron) return;
    isFullScreen.value = await window.okashi.windowToggleFullscreen();
  };

  const exitFullScreen = async () => {
    if (!isElectron) return;
    await window.okashi.windowExitFullscreen();
    isFullScreen.value = false;
  };

  let unsubscribe: (() => void) | null = null;
  let unsubscribeFullScreen: (() => void) | null = null;

  onMounted(() => {
    if (!isElectron) return;
    void updateMaximizedState();
    void updateFullScreenState();
    unsubscribe = window.okashi.onWindowMaximizedChange((maximized) => {
      isMaximized.value = maximized;
    });
    unsubscribeFullScreen = window.okashi.onWindowFullscreenChange((fullScreen) => {
      isFullScreen.value = fullScreen;
    });
  });

  onUnmounted(() => {
    unsubscribe?.();
    unsubscribeFullScreen?.();
  });

  return {
    isElectron,
    isMaximized,
    isFullScreen,
    minimize,
    maximize,
    toggleFullscreen,
    exitFullScreen,
    close
  };
}
