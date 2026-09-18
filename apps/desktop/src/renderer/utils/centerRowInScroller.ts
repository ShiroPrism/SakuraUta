import { cancelSmoothScroll, smoothScrollTo } from './smoothScroll.js';

export type CenterRowMode = 'instant' | 'smooth';

/**
 * 把滚动容器里的某一行滚到容器垂直中心。
 *
 * 本函数是「按 rect 差值定位」的**唯一实现**：音频歌词面板（`useLyricsTimeline`）与
 * 视频字幕列表（`VideoPlaybackPanel`）都调它 —— 不要另写第二份。
 *
 * ⚠️ 用 rect 差值算，不要用 `row.offsetTop`：滚动容器没有 `position`，
 * `offsetTop` 是相对更外层的定位祖先的（实测偏 128px）。rect 差值与该祖先链无关。
 * 首/末行因 clamp 退化为贴边是预期行为。
 *
 * `mode`：
 * - `'smooth'`（默认）：播放推进时的跟随滚动，保持平滑位移。
 * - `'instant'`：面板**刚上屏**或行刚异步到达时的首次定位 —— 此时面板多半还在播自己的
 *   入场动画，用户不该看见内容「从错的位置滑过来」，所以直接落位（并取消可能残留的平滑滚动）。
 *
 * ⚠️ 原生 `scrollTo({ behavior: 'smooth' })` 在本 Electron 渲染器里无效，动画由
 * `utils/smoothScroll.ts` 用定时器驱动（`requestAnimationFrame` 也不触发）。
 */
const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export const centerRowInScroller = (container: HTMLElement, row: HTMLElement, mode: CenterRowMode = 'smooth'): void => {
  const containerRect = container.getBoundingClientRect();
  const rowRect = row.getBoundingClientRect();
  const rowTopInContainer = rowRect.top - containerRect.top + container.scrollTop;
  const offsetTop = rowTopInContainer - (container.clientHeight - rowRect.height) / 2;

  if (mode === 'instant' || prefersReducedMotion) {
    cancelSmoothScroll(container);
    container.scrollTo({ top: Math.max(0, offsetTop), behavior: 'auto' });
    return;
  }

  smoothScrollTo(container, offsetTop);
};
