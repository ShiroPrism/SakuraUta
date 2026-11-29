import { cancelSmoothScroll, smoothScrollTo } from './smoothScroll.js';

export type CenterRowMode = 'instant' | 'smooth';

export interface CenterRowResult {
  /**
   * 调用**当时**行几何中心与容器中心的像素差（正 = 行偏下）。
   *
   * 调用方据此决定后续修正是否必要：行高在 `font-size` 过渡期持续变化，
   * 过渡结束后的偏差若只有一两像素，再滚一次只会让 `smoothScrollTo` 重启动画
   * （速度归零再起步，视觉上"抖一下"），得不偿失。
   */
  offsetDelta: number;
}

/**
 * 行几何中心与容器中心的像素差（正 = 行偏下）。**只测不滚**。
 *
 * `centerRowInScroller` 与"是否需要修正"的判定必须共用这一份公式，
 * 否则量出来的偏差与滚过去的落点会因两份实现而错位。
 */
export const measureRowCenterDelta = (container: HTMLElement, row: HTMLElement): number => {
  const containerRect = container.getBoundingClientRect();
  const rowRect = row.getBoundingClientRect();
  return rowRect.top + rowRect.height / 2 - (containerRect.top + container.clientHeight / 2);
};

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

export const centerRowInScroller = (
  container: HTMLElement,
  row: HTMLElement,
  mode: CenterRowMode = 'smooth',
  smoothDurationMs = 320
): CenterRowResult => {
  const containerRect = container.getBoundingClientRect();
  const rowRect = row.getBoundingClientRect();
  const rowTopInContainer = rowRect.top - containerRect.top + container.scrollTop;
  const offsetTop = rowTopInContainer - (container.clientHeight - rowRect.height) / 2;
  const offsetDelta = measureRowCenterDelta(container, row);

  if (mode === 'instant' || prefersReducedMotion) {
    cancelSmoothScroll(container);
    container.scrollTo({ top: Math.max(0, offsetTop), behavior: 'auto' });
    return { offsetDelta };
  }

  smoothScrollTo(container, offsetTop, smoothDurationMs);
  return { offsetDelta };
};
