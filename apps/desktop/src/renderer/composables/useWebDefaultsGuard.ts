import { onMounted, onUnmounted } from 'vue';

const isEditableElement = (target: EventTarget | null): boolean =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;

/**
 * 网页遗留键与拖放的护栏（0.68.1）。
 *
 * Ctrl+A 是 Blink 的编辑命令，不归应用菜单管：菜单为 null 时它照样选中整页。只有渲染层
 * 能同步判断焦点是否在可编辑元素上，所以栏在这一层；输入框/文本域与 designMode 放行。
 * 全局 `user-select` 基线由 `globals.css` 的 `@layer base` 统一设为 `none`，只对输入控件
 * 与显式标记 `select-text` 的阅读/诊断区域开放选择。
 *
 * 拖放护栏：
 * - 文件拖入：应用没有拖放导入，浏览器默认会把它解释成导航、整窗跳走丢状态。只拦带
 *   `Files` 的拖放，保留「把文本拖进输入框」的原生编辑行为；其它导航由主进程
 *   `will-navigate` 兜底（见 `windows/mainWindow.ts`）。
 * - 原生元素拖出：拦截 `<img>` / `<a>` 的 `dragstart`，防止专辑封面、头像或链接被拖出应用。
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

  const blockNativeDrag = (event: DragEvent) => {
    const target = event.target;
    if (target instanceof HTMLImageElement || target instanceof HTMLAnchorElement) {
      event.preventDefault();
      return;
    }
    if (target instanceof Element && target.closest('img, a')) {
      event.preventDefault();
    }
  };

  onMounted(() => {
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('dragstart', blockNativeDrag, true);
    document.addEventListener('dragover', blockFileDrop);
    document.addEventListener('drop', blockFileDrop);
  });

  onUnmounted(() => {
    document.removeEventListener('keydown', onKeyDown, true);
    document.removeEventListener('dragstart', blockNativeDrag, true);
    document.removeEventListener('dragover', blockFileDrop);
    document.removeEventListener('drop', blockFileDrop);
  });
}
