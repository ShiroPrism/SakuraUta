import { onMounted, onUnmounted } from 'vue';

const isEditableElement = (target: EventTarget | null): boolean =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;

/**
 * 网页遗留键与拖放的护栏（0.68.1）。
 *
 * Ctrl+A 是 Blink 的编辑命令，不归应用菜单管：菜单为 null 时它照样选中整页。只有渲染层
 * 能同步判断焦点是否在可编辑元素上，所以栏在这一层；输入框/文本域与 designMode 放行。
 * 本护栏**不改 `user-select`** —— 「哪些面可选」仍按 ADR-0033 逐面决定。
 *
 * 文件拖放：应用没有拖放导入，浏览器默认会把它解释成导航、整窗跳走丢状态。只拦带
 * `Files` 的拖放，保留「把文本拖进输入框」的原生编辑行为；其它导航由主进程
 * `will-navigate` 兜底（见 `windows/mainWindow.ts`）。
 */
export function useWebDefaultsGuard(): void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) {
      return;
    }
    if (event.key.toLowerCase() !== 'a') {
      return;
    }
    if (isEditableElement(event.target) || document.designMode === 'on') {
      return;
    }
    event.preventDefault();
  };

  const blockFileDrop = (event: DragEvent) => {
    if (event.dataTransfer?.types.includes('Files')) {
      event.preventDefault();
    }
  };

  onMounted(() => {
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('dragover', blockFileDrop);
    document.addEventListener('drop', blockFileDrop);
  });

  onUnmounted(() => {
    document.removeEventListener('keydown', onKeyDown, true);
    document.removeEventListener('dragover', blockFileDrop);
    document.removeEventListener('drop', blockFileDrop);
  });
}
