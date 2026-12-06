import { nextTick, onBeforeUnmount, ref, watch, type Ref } from 'vue';
import gsap from 'gsap';

export interface UseLyricsSublineMotionOptions {
  scrollerRef: Readonly<Ref<HTMLElement | null>>;
  lineElements: ReadonlyMap<number, HTMLElement>;
  activeLyricIndex: () => number;
  showTranslation: () => boolean;
  showRomaji: () => boolean;
  lineCount: () => number;
  isTimelineMode: () => boolean;
}

const VIEWPORT_BUFFER_PX = 360;
const MIN_SHIFT_PX = 0.5;
const SUBLINE_OUT_DURATION_S = 0.16;
const ROWS_SHIFT_DURATION_S = 0.22;
const SUBLINE_IN_DELAY_S = 0.14;
const SUBLINE_IN_DURATION_S = 0.18;

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function measureMainTop(rowEl: HTMLElement): number {
  const mainEl = rowEl.querySelector<HTMLElement>('[data-lyric-main]');
  return (mainEl ?? rowEl).getBoundingClientRect().top;
}

/**
 * 滚动歌词译文/罗马音显隐动效（GSAP，ADR-0081）。
 *
 * - 打开时：记录可见行原文坐标 → 切换 DOM 并同步补偿 `scrollTop` 保持 `active` 行居中
 *   → 上下行从原坐标平滑让位 → 译文/罗马音渐变出现。
 * - 关闭时：先淡出待隐藏的副行 → 卸载 DOM 并同步锚定居中 → 上下行平滑合拢。
 * - 互斥切换（译文 ↔ 罗马音）复用同一条两阶段时间线，快速连点 / 切歌 / 卸载立即 `kill()` 并清理内联样式。
 */
export function useLyricsSublineMotion(options: UseLyricsSublineMotionOptions) {
  const renderedShowTranslation = ref(options.showTranslation());
  const renderedShowRomaji = ref(options.showRomaji());
  const isAnchoringScroll = ref(false);

  let activeTimeline: gsap.core.Timeline | null = null;
  let resolvePhase1Wait: (() => void) | null = null;
  let transitionSeq = 0;
  let anchorResetFrame: number | null = null;
  let anchorResetTimer: number | null = null;
  const trackedRowElements = new Set<HTMLElement>();
  const trackedSublineElements = new Set<HTMLElement>();

  const clearAnchorResetHandles = () => {
    if (anchorResetFrame !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(anchorResetFrame);
      anchorResetFrame = null;
    }
    if (anchorResetTimer !== null) {
      window.clearTimeout(anchorResetTimer);
      anchorResetTimer = null;
    }
  };

  const clearTrackedRows = () => {
    if (trackedRowElements.size > 0) {
      gsap.set([...trackedRowElements], { clearProps: 'transform,willChange' });
      trackedRowElements.clear();
    }
  };

  const clearTrackedSublines = () => {
    if (trackedSublineElements.size > 0) {
      gsap.set([...trackedSublineElements], { clearProps: 'opacity,transform,willChange' });
      trackedSublineElements.clear();
    }
  };

  const clearAllTrackedProps = () => {
    clearTrackedRows();
    clearTrackedSublines();
  };

  const killActiveTimeline = (clearRows = true, clearSublines = true) => {
    if (activeTimeline) {
      activeTimeline.kill();
      activeTimeline = null;
    }
    if (resolvePhase1Wait) {
      const resolve = resolvePhase1Wait;
      resolvePhase1Wait = null;
      resolve();
    }
    if (clearRows) {
      clearTrackedRows();
    }
    if (clearSublines) {
      clearTrackedSublines();
    }
  };

  const collectVisibleIndices = (scroller: HTMLElement): number[] => {
    const scrollerRect = scroller.getBoundingClientRect();
    const minTop = scrollerRect.top - VIEWPORT_BUFFER_PX;
    const maxBottom = scrollerRect.bottom + VIEWPORT_BUFFER_PX;
    const indices: number[] = [];

    for (const [index, rowEl] of options.lineElements.entries()) {
      const rect = rowEl.getBoundingClientRect();
      if (rect.bottom >= minTop && rect.top <= maxBottom) {
        indices.push(index);
      }
    }
    return indices;
  };

  const pickAnchor = (
    scroller: HTMLElement,
    visibleIndices: number[]
  ): { index: number; targetCenterY: number } | null => {
    const scrollerRect = scroller.getBoundingClientRect();
    const viewportCenterY = scrollerRect.top + scroller.clientHeight / 2;
    const activeIndex = options.activeLyricIndex();

    if (activeIndex >= 0 && options.lineElements.has(activeIndex)) {
      return { index: activeIndex, targetCenterY: viewportCenterY };
    }

    let bestIndex = -1;
    let bestDistance = Number.POSITIVE_INFINITY;
    let bestCenterY = viewportCenterY;
    for (const index of visibleIndices) {
      const rowEl = options.lineElements.get(index);
      if (!rowEl) {
        continue;
      }
      const rect = rowEl.getBoundingClientRect();
      const rowCenterY = rect.top + rect.height / 2;
      const distance = Math.abs(rowCenterY - viewportCenterY);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = index;
        bestCenterY = rowCenterY;
      }
    }

    return bestIndex >= 0 ? { index: bestIndex, targetCenterY: bestCenterY } : null;
  };

  const anchorScrollToCenter = (scroller: HTMLElement, anchor: { index: number; targetCenterY: number } | null) => {
    if (!anchor) {
      return;
    }
    const anchorEl = options.lineElements.get(anchor.index);
    if (!anchorEl) {
      return;
    }

    const rect = anchorEl.getBoundingClientRect();
    const currentCenterY = rect.top + rect.height / 2;
    const delta = currentCenterY - anchor.targetCenterY;
    if (Math.abs(delta) <= MIN_SHIFT_PX) {
      return;
    }

    clearAnchorResetHandles();
    isAnchoringScroll.value = true;
    scroller.scrollTop += delta;

    const release = () => {
      clearAnchorResetHandles();
      isAnchoringScroll.value = false;
    };
    if (typeof requestAnimationFrame !== 'undefined') {
      anchorResetFrame = requestAnimationFrame(() => {
        anchorResetFrame = null;
        isAnchoringScroll.value = false;
      });
    }
    anchorResetTimer = window.setTimeout(release, 60);
  };

  const collectSublineElements = (indices: Iterable<number>, kind: 'translation' | 'romaji'): HTMLElement[] => {
    const elements: HTMLElement[] = [];
    for (const index of indices) {
      const rowEl = options.lineElements.get(index);
      const sublineEl = rowEl?.querySelector<HTMLElement>(`[data-lyric-subline="${kind}"]`);
      if (sublineEl) {
        elements.push(sublineEl);
      }
    }
    return elements;
  };

  const resetImmediately = () => {
    transitionSeq += 1;
    killActiveTimeline(true, true);
    clearAnchorResetHandles();
    isAnchoringScroll.value = false;
    renderedShowTranslation.value = options.showTranslation();
    renderedShowRomaji.value = options.showRomaji();
  };

  const runSublineTransition = async (targetTranslation: boolean, targetRomaji: boolean) => {
    const seq = ++transitionSeq;
    // 先终止旧时间线；若在途中打断，暂不立刻清掉行 transform，等测量完当前视觉位置后再统一清零重算，避免 1 帧跳回。
    killActiveTimeline(false, false);

    const scroller = options.scrollerRef.value;
    if (!scroller || !options.isTimelineMode() || scroller.clientHeight <= 0 || prefersReducedMotion()) {
      clearAllTrackedProps();
      renderedShowTranslation.value = targetTranslation;
      renderedShowRomaji.value = targetRomaji;
      await nextTick();
      if (seq !== transitionSeq || !scroller || !options.isTimelineMode() || scroller.clientHeight <= 0) {
        return;
      }
      const visible = collectVisibleIndices(scroller);
      anchorScrollToCenter(scroller, pickAnchor(scroller, visible));
      return;
    }

    const closingTranslation = renderedShowTranslation.value && !targetTranslation;
    const closingRomaji = renderedShowRomaji.value && !targetRomaji;
    const openingTranslation = !renderedShowTranslation.value && targetTranslation;
    const openingRomaji = !renderedShowRomaji.value && targetRomaji;

    const visibleBeforePhase1 = collectVisibleIndices(scroller);
    const closingEls: HTMLElement[] = [
      ...(closingTranslation ? collectSublineElements(visibleBeforePhase1, 'translation') : []),
      ...(closingRomaji ? collectSublineElements(visibleBeforePhase1, 'romaji') : [])
    ];

    if (closingEls.length > 0) {
      closingEls.forEach((el) => trackedSublineElements.add(el));
      await new Promise<void>((resolve) => {
        resolvePhase1Wait = resolve;
        const tl = gsap.timeline({
          onComplete: () => {
            if (activeTimeline === tl) {
              activeTimeline = null;
            }
            if (resolvePhase1Wait === resolve) {
              resolvePhase1Wait = null;
            }
            resolve();
          }
        });
        activeTimeline = tl;
        tl.to(closingEls, {
          opacity: 0,
          y: -3,
          duration: SUBLINE_OUT_DURATION_S,
          ease: 'power2.in',
          overwrite: 'auto'
        });
      });
      if (seq !== transitionSeq) {
        return;
      }
    }

    // 测量当前视觉基准坐标（若上轮动画刚被打断，这里读到的就是中断当刻的屏幕坐标）。
    const visibleBeforeDom = collectVisibleIndices(scroller);
    const anchor = pickAnchor(scroller, visibleBeforeDom);
    const beforeMainTops = new Map<number, number>();
    for (const index of visibleBeforeDom) {
      const rowEl = options.lineElements.get(index);
      if (rowEl) {
        beforeMainTops.set(index, measureMainTop(rowEl));
      }
    }

    clearTrackedSublines();
    renderedShowTranslation.value = targetTranslation;
    renderedShowRomaji.value = targetRomaji;
    await nextTick();
    if (seq !== transitionSeq) {
      return;
    }

    // 同步移除旧行位移 → 补偿 scrollTop 保持 active 行居中 → 测量目标原文坐标（均在同一帧绘制前完成）。
    clearTrackedRows();
    anchorScrollToCenter(scroller, anchor);

    const visibleAfterDom = collectVisibleIndices(scroller);
    const candidateIndices = new Set<number>([...visibleBeforeDom, ...visibleAfterDom]);
    const movingRows: Array<{ el: HTMLElement; deltaY: number }> = [];

    for (const index of candidateIndices) {
      const rowEl = options.lineElements.get(index);
      const beforeTop = beforeMainTops.get(index);
      if (!rowEl || beforeTop === undefined) {
        continue;
      }
      const afterTop = measureMainTop(rowEl);
      const deltaY = beforeTop - afterTop;
      if (Math.abs(deltaY) > MIN_SHIFT_PX) {
        movingRows.push({ el: rowEl, deltaY });
      }
    }

    const openingEls: HTMLElement[] = [
      ...(openingTranslation ? collectSublineElements(visibleAfterDom, 'translation') : []),
      ...(openingRomaji ? collectSublineElements(visibleAfterDom, 'romaji') : [])
    ];

    if (movingRows.length === 0 && openingEls.length === 0) {
      return;
    }

    for (const { el, deltaY } of movingRows) {
      trackedRowElements.add(el);
      gsap.set(el, { y: deltaY, willChange: 'transform' });
    }
    if (openingEls.length > 0) {
      for (const el of openingEls) {
        trackedSublineElements.add(el);
      }
      gsap.set(openingEls, { opacity: 0, y: -4, willChange: 'transform,opacity' });
    }

    const timeline = gsap.timeline({
      onComplete: () => {
        if (activeTimeline === timeline) {
          activeTimeline = null;
        }
        clearAllTrackedProps();
      }
    });
    activeTimeline = timeline;

    if (movingRows.length > 0) {
      timeline.to(
        movingRows.map((item) => item.el),
        {
          y: 0,
          duration: ROWS_SHIFT_DURATION_S,
          ease: 'power3.out',
          overwrite: 'auto'
        },
        0
      );
    }

    if (openingEls.length > 0) {
      timeline.to(
        openingEls,
        {
          opacity: 1,
          y: 0,
          duration: SUBLINE_IN_DURATION_S,
          ease: 'power2.out',
          overwrite: 'auto'
        },
        movingRows.length > 0 ? SUBLINE_IN_DELAY_S : 0
      );
    }
  };

  watch([options.showTranslation, options.showRomaji], ([nextTranslation, nextRomaji]) => {
    if (nextTranslation === renderedShowTranslation.value && nextRomaji === renderedShowRomaji.value) {
      return;
    }
    void runSublineTransition(nextTranslation, nextRomaji);
  });

  watch(options.lineCount, () => {
    resetImmediately();
  });

  watch(options.isTimelineMode, (timelineMode) => {
    if (!timelineMode) {
      resetImmediately();
    }
  });

  onBeforeUnmount(() => {
    transitionSeq += 1;
    killActiveTimeline(true, true);
    clearAnchorResetHandles();
    isAnchoringScroll.value = false;
  });

  return {
    renderedShowTranslation,
    renderedShowRomaji,
    isAnchoringScroll,
    resetImmediately
  };
}
