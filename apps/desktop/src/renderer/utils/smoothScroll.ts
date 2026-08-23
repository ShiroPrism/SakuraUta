/**
 * Timer-driven smooth scroll.
 *
 * Two platform quirks in this Electron renderer shape this implementation:
 * - `scrollTo({ behavior: 'smooth' })` is silently ignored (the scroll
 *   position never moves).
 * - `requestAnimationFrame` callbacks never fire, so the animation must be
 *   driven by `setTimeout` instead.
 *
 * All animation state lives on the element itself (as DOM properties): in
 * Vite dev the same module can be loaded twice under different URL forms,
 * and any module-level state would not be shared between instances, letting
 * concurrent copies cancel each other's animation and leave the container
 * stuck.
 */
const ANIMATION_TIMER_KEY = '__okashiSmoothScrollTimer';
const ANIMATION_DEADLINE_KEY = '__okashiSmoothScrollDeadline';

type AnimatedElement = HTMLElement & {
  [ANIMATION_TIMER_KEY]?: number;
  [ANIMATION_DEADLINE_KEY]?: number;
};

export const cancelSmoothScroll = (container: Element) => {
  const element = container as AnimatedElement;
  if (element[ANIMATION_TIMER_KEY] !== undefined) {
    window.clearTimeout(element[ANIMATION_TIMER_KEY]);
  }
  // Expire instead of delete so racing module copies also treat it as cancelled.
  element[ANIMATION_DEADLINE_KEY] = 0;
  delete element[ANIMATION_TIMER_KEY];
};

export const smoothScrollTo = (container: HTMLElement, top: number, duration = 320) => {
  const element = container as AnimatedElement;

  const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
  const target = Math.max(0, Math.min(top, maxTop));
  const start = container.scrollTop;
  const delta = target - start;
  const startTime = performance.now();
  const deadline = startTime + duration;
  element[ANIMATION_DEADLINE_KEY] = deadline;

  // Always replace the pending timer: a stale tick from a duplicate module
  // copy must not keep animating with an outdated deadline check.
  if (element[ANIMATION_TIMER_KEY] !== undefined) {
    window.clearTimeout(element[ANIMATION_TIMER_KEY]);
  }
  if (delta === 0) {
    delete element[ANIMATION_TIMER_KEY];
    return;
  }

  const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;

  const step = () => {
    // Lost the race against a newer animation (same or duplicate module): stop.
    if (element[ANIMATION_DEADLINE_KEY] !== deadline) {
      return;
    }
    const progress = Math.min(1, (performance.now() - startTime) / duration);
    container.scrollTop = start + delta * easeOutCubic(progress);
    if (progress < 1) {
      element[ANIMATION_TIMER_KEY] = window.setTimeout(step, 16);
    } else {
      delete element[ANIMATION_TIMER_KEY];
      delete element[ANIMATION_DEADLINE_KEY];
    }
  };

  element[ANIMATION_TIMER_KEY] = window.setTimeout(step, 16);
};
