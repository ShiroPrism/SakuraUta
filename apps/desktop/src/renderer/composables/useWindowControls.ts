import { onMounted, onUnmounted, ref } from 'vue';

export function useWindowControls() {
  const isMaximized = ref(false);
  const isElectron = typeof window !== 'undefined' && Boolean(window.okashi?.windowMinimize);

  const updateMaximizedState = async () => {
    if (!isElectron) return;
    isMaximized.value = await window.okashi.windowIsMaximized();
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

  let unsubscribe: (() => void) | null = null;

  onMounted(() => {
    if (!isElectron) return;
    void updateMaximizedState();
    unsubscribe = window.okashi.onWindowMaximizedChange((maximized) => {
      isMaximized.value = maximized;
    });
  });

  onUnmounted(() => {
    unsubscribe?.();
  });

  return {
    isElectron,
    isMaximized,
    minimize,
    maximize,
    close
  };
}
