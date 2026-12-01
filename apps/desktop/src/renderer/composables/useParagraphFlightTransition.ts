import { nextTick, onBeforeUnmount, ref, type Ref } from 'vue';
import gsap from 'gsap';

interface UseParagraphFlightTransitionOptions {
  panelRootRef: Ref<HTMLElement | null>;
  flightLayerRef: Ref<HTMLElement | null>;
  isReducedMotion: () => boolean;
}

interface FlightPair {
  lineId: string;
  text: string;
  active: boolean;
  fromRect: DOMRect;
  toRect: DOMRect;
  fontSize: string;
  lineHeight: string;
  fontWeight: string;
}

function isRectVisibleInContainer(rect: DOMRect, containerRect: DOMRect): boolean {
  return (
    rect.width > 0 && rect.height > 0 && rect.bottom > containerRect.top + 4 && rect.top < containerRect.bottom - 4
  );
}

function collectVisibleGrammarSourceLines(
  root: HTMLElement
): Map<string, { el: HTMLElement; rect: DOMRect; text: string; active: boolean }> {
  const result = new Map<string, { el: HTMLElement; rect: DOMRect; text: string; active: boolean }>();
  const scroller = root.querySelector<HTMLElement>('[data-grammar-detail-scroll]');
  if (!scroller) {
    return result;
  }
  const containerRect = scroller.getBoundingClientRect();
  const rows = scroller.querySelectorAll<HTMLElement>('[data-grammar-source-line-id]');
  for (const row of rows) {
    const lineId = row.dataset.grammarSourceLineId;
    if (!lineId) {
      continue;
    }
    const textEl = row.querySelector<HTMLElement>('.grammar-source-line-text') ?? row;
    const rect = textEl.getBoundingClientRect();
    if (!isRectVisibleInContainer(rect, containerRect)) {
      continue;
    }
    result.set(lineId, {
      el: textEl,
      rect,
      text: (textEl.textContent ?? '').trim(),
      active: row.getAttribute('aria-current') === 'true'
    });
  }
  return result;
}

function collectVisibleParagraphLines(
  root: HTMLElement
): Map<string, { row: HTMLElement; textEl: HTMLElement; rect: DOMRect; active: boolean }> {
  const result = new Map<string, { row: HTMLElement; textEl: HTMLElement; rect: DOMRect; active: boolean }>();
  const scroller = root.querySelector<HTMLElement>('[data-paragraph-token-scroll]');
  if (!scroller) {
    return result;
  }
  const containerRect = scroller.getBoundingClientRect();
  const rows = scroller.querySelectorAll<HTMLElement>('[data-paragraph-token-line-id]');
  for (const row of rows) {
    const lineId = row.dataset.paragraphTokenLineId;
    if (!lineId) {
      continue;
    }
    const textEl = row.querySelector<HTMLElement>('[data-paragraph-token-line-text]') ?? row;
    const rect = textEl.getBoundingClientRect();
    if (!isRectVisibleInContainer(rect, containerRect)) {
      continue;
    }
    result.set(lineId, {
      row,
      textEl,
      rect,
      active: row.getAttribute('aria-current') === 'true'
    });
  }
  return result;
}

function createFlightClone(layer: HTMLElement, pair: FlightPair): HTMLElement {
  const node = document.createElement('div');
  node.textContent = pair.text;
  node.style.position = 'fixed';
  node.style.left = '0px';
  node.style.top = '0px';
  node.style.margin = '0px';
  node.style.pointerEvents = 'none';
  node.style.whiteSpace = 'pre-wrap';
  node.style.wordBreak = 'break-word';
  node.style.width = `${Math.max(Math.round(pair.fromRect.width), 48)}px`;
  node.style.fontSize = pair.fontSize;
  node.style.lineHeight = pair.lineHeight;
  node.style.fontWeight = pair.fontWeight;
  node.style.color = pair.active ? 'var(--ok-brand-text)' : 'var(--ok-text-primary)';
  node.style.willChange = 'transform, opacity';
  layer.appendChild(node);
  gsap.set(node, { x: pair.fromRect.left, y: pair.fromRect.top, opacity: 1 });
  return node;
}

/**
 * 段落分词视图与右栏原文之间的 GSAP 跨栏逐句飞行编排（ADR-0081）。
 */
export function useParagraphFlightTransition(options: UseParagraphFlightTransitionOptions) {
  const isTransitioning = ref(false);
  const paragraphLinesHiddenForFlight = ref(false);
  const grammarSourceVisuallyHidden = ref(false);
  const lineViewHiddenForFlight = ref(false);

  let activeTimeline: gsap.core.Timeline | null = null;
  let flightToken = 0;

  function clearDomArtifacts(): void {
    const layer = options.flightLayerRef.value;
    if (layer) {
      layer.replaceChildren();
    }
    const root = options.panelRootRef.value;
    if (!root) {
      return;
    }
    const targets: HTMLElement[] = [];
    const lineView = root.querySelector<HTMLElement>('[data-token-line-view]');
    if (lineView) {
      targets.push(lineView);
    }
    const meaningSection = root.querySelector<HTMLElement>('[aria-labelledby="grammar-meaning-heading"]');
    if (meaningSection) {
      targets.push(meaningSection);
    }
    const gridEl = root.querySelector<HTMLElement>('.grammar-reading-grid');
    if (gridEl) {
      targets.push(gridEl);
    }
    const sourceSectionEl = root.querySelector<HTMLElement>('.grammar-source-section');
    if (sourceSectionEl) {
      targets.push(sourceSectionEl);
    }
    const sourceListEl = root.querySelector<HTMLElement>('[aria-labelledby="grammar-source-heading"] ol');
    if (sourceListEl) {
      targets.push(sourceListEl);
    }
    root.querySelectorAll<HTMLElement>('[data-paragraph-token-line-id]').forEach((el) => targets.push(el));
    root.querySelectorAll<HTMLElement>('[data-grammar-source-line-id]').forEach((el) => targets.push(el));
    if (targets.length > 0) {
      gsap.killTweensOf(targets);
      gsap.set(targets, { clearProps: 'opacity,transform,width,height,overflow' });
    }
  }

  function cancelActiveFlight(): void {
    flightToken += 1;
    if (activeTimeline) {
      activeTimeline.kill();
      activeTimeline = null;
    }
    clearDomArtifacts();
    isTransitioning.value = false;
    paragraphLinesHiddenForFlight.value = false;
    grammarSourceVisuallyHidden.value = false;
    lineViewHiddenForFlight.value = false;
  }

  function animateReadingGridHeight(
    timeline: gsap.core.Timeline,
    gridEl: HTMLElement | null,
    firstHeight: number | null,
    startAt: number
  ): void {
    if (!gridEl || firstHeight === null) {
      return;
    }
    const lastHeight = gridEl.getBoundingClientRect().height;
    if (Math.abs(firstHeight - lastHeight) <= 0.5) {
      return;
    }
    gsap.set(gridEl, {
      height: firstHeight,
      overflow: 'hidden'
    });
    timeline.to(
      gridEl,
      {
        height: lastHeight,
        duration: 0.38,
        ease: 'power3.inOut',
        clearProps: 'height,overflow'
      },
      startAt
    );
  }

  function animateMeaningFlip(
    timeline: gsap.core.Timeline,
    meaningEl: HTMLElement | null,
    firstRect: DOMRect | null,
    startAt: number
  ): void {
    if (!meaningEl || !firstRect) {
      return;
    }
    const lastRect = meaningEl.getBoundingClientRect();
    const dx = firstRect.left - lastRect.left;
    const dy = firstRect.top - lastRect.top;
    const widthChanged = Math.abs(firstRect.width - lastRect.width) > 1;
    if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1 && !widthChanged) {
      return;
    }
    gsap.set(meaningEl, {
      x: dx,
      y: dy,
      width: firstRect.width
    });
    timeline.to(
      meaningEl,
      {
        x: 0,
        y: 0,
        width: lastRect.width,
        duration: 0.38,
        ease: 'power3.inOut',
        clearProps: 'transform,width'
      },
      startAt
    );
  }

  async function flyLineToParagraph(commitToParagraph: () => void): Promise<void> {
    cancelActiveFlight();
    const token = ++flightToken;

    if (options.isReducedMotion()) {
      commitToParagraph();
      return;
    }

    const root = options.panelRootRef.value;
    const layer = options.flightLayerRef.value;
    if (!root || !layer) {
      commitToParagraph();
      return;
    }

    isTransitioning.value = true;

    const lineViewEl = root.querySelector<HTMLElement>('[data-token-line-view]');
    if (lineViewEl) {
      await new Promise<void>((resolve) => {
        const tl = gsap.timeline({
          onComplete: resolve
        });
        activeTimeline = tl;
        tl.to(lineViewEl, {
          opacity: 0,
          y: -6,
          duration: 0.16,
          ease: 'power2.in'
        });
      });
    }

    if (token !== flightToken) {
      return;
    }

    const sourceLines = collectVisibleGrammarSourceLines(root);
    const gridElBefore = root.querySelector<HTMLElement>('.grammar-reading-grid');
    const firstGridHeight = gridElBefore ? gridElBefore.getBoundingClientRect().height : null;
    const meaningElBefore = root.querySelector<HTMLElement>('[aria-labelledby="grammar-meaning-heading"]');
    const firstMeaningRect = meaningElBefore ? meaningElBefore.getBoundingClientRect() : null;

    paragraphLinesHiddenForFlight.value = true;
    commitToParagraph();
    await nextTick();

    if (token !== flightToken) {
      return;
    }

    const targetLines = collectVisibleParagraphLines(root);
    const pairs: FlightPair[] = [];
    for (const [lineId, source] of sourceLines.entries()) {
      const target = targetLines.get(lineId);
      if (!target || !source.text) {
        continue;
      }
      const computed = window.getComputedStyle(source.el);
      pairs.push({
        lineId,
        text: source.text,
        active: source.active || target.active,
        fromRect: source.rect,
        toRect: target.rect,
        fontSize: computed.fontSize || '16px',
        lineHeight: computed.lineHeight || '26px',
        fontWeight: computed.fontWeight || '400'
      });
    }

    const gridElAfter = root.querySelector<HTMLElement>('.grammar-reading-grid');
    const meaningElAfter = root.querySelector<HTMLElement>('[aria-labelledby="grammar-meaning-heading"]');
    const targetRowEls = [...targetLines.values()].map((entry) => entry.row);
    const clones = pairs.map((pair) => createFlightClone(layer, pair));

    const timeline = gsap.timeline({
      onComplete: () => {
        if (token !== flightToken) {
          return;
        }
        activeTimeline = null;
        clearDomArtifacts();
        paragraphLinesHiddenForFlight.value = false;
        isTransitioning.value = false;
      }
    });
    activeTimeline = timeline;

    animateReadingGridHeight(timeline, gridElAfter, firstGridHeight, 0);
    animateMeaningFlip(timeline, meaningElAfter, firstMeaningRect, 0);

    if (clones.length > 0) {
      clones.forEach((clone, index) => {
        const pair = pairs[index];
        timeline.to(
          clone,
          {
            x: pair.toRect.left,
            y: pair.toRect.top,
            duration: 0.42,
            ease: 'power3.inOut'
          },
          index * 0.035
        );
      });

      const revealAt = Math.max(0.28, (clones.length - 1) * 0.035 + 0.3);
      if (targetRowEls.length > 0) {
        timeline.to(
          targetRowEls,
          {
            opacity: 1,
            duration: 0.18,
            ease: 'power1.out'
          },
          revealAt
        );
      }
      timeline.to(
        clones,
        {
          opacity: 0,
          duration: 0.14,
          ease: 'power1.out'
        },
        revealAt
      );
    } else if (targetRowEls.length > 0) {
      timeline.to(
        targetRowEls,
        {
          opacity: 1,
          duration: 0.2,
          ease: 'power1.out'
        },
        0.08
      );
    }
  }

  async function flyParagraphToLine(commitToLine: () => void): Promise<void> {
    cancelActiveFlight();
    const token = ++flightToken;

    if (options.isReducedMotion()) {
      commitToLine();
      return;
    }

    const root = options.panelRootRef.value;
    const layer = options.flightLayerRef.value;
    if (!root || !layer) {
      commitToLine();
      return;
    }

    isTransitioning.value = true;

    const visibleParagraphLines = collectVisibleParagraphLines(root);
    const sourceTextByLineId = new Map<string, { text: string; rect: DOMRect; active: boolean }>();
    for (const [lineId, entry] of visibleParagraphLines.entries()) {
      const sourceTextEl = root.querySelector<HTMLElement>(
        `[data-grammar-source-line-id="${CSS.escape(lineId)}"] .grammar-source-line-text`
      );
      const rawText = (sourceTextEl?.textContent ?? '').trim();
      if (!rawText) {
        continue;
      }
      sourceTextByLineId.set(lineId, {
        text: rawText,
        rect: entry.rect,
        active: entry.active
      });
    }

    const gridElBefore = root.querySelector<HTMLElement>('.grammar-reading-grid');
    const firstGridHeight = gridElBefore ? gridElBefore.getBoundingClientRect().height : null;
    const meaningElBefore = root.querySelector<HTMLElement>('[aria-labelledby="grammar-meaning-heading"]');
    const firstMeaningRect = meaningElBefore ? meaningElBefore.getBoundingClientRect() : null;

    grammarSourceVisuallyHidden.value = true;
    lineViewHiddenForFlight.value = true;
    commitToLine();
    await nextTick();

    if (token !== flightToken) {
      return;
    }

    const targetSourceLines = collectVisibleGrammarSourceLines(root);
    const pairs: FlightPair[] = [];
    for (const [lineId, source] of sourceTextByLineId.entries()) {
      const target = targetSourceLines.get(lineId);
      if (!target) {
        continue;
      }
      const computed = window.getComputedStyle(target.el);
      pairs.push({
        lineId,
        text: source.text,
        active: source.active || target.active,
        fromRect: source.rect,
        toRect: target.rect,
        fontSize: computed.fontSize || '16px',
        lineHeight: computed.lineHeight || '26px',
        fontWeight: computed.fontWeight || '400'
      });
    }

    const gridElAfter = root.querySelector<HTMLElement>('.grammar-reading-grid');
    const meaningElAfter = root.querySelector<HTMLElement>('[aria-labelledby="grammar-meaning-heading"]');
    const sourceSectionEl = root.querySelector<HTMLElement>('.grammar-source-section');
    const lineViewEl = root.querySelector<HTMLElement>('[data-token-line-view]');
    const clones = pairs.map((pair) => createFlightClone(layer, pair));

    const timeline = gsap.timeline({
      onComplete: () => {
        if (token !== flightToken) {
          return;
        }
        activeTimeline = null;
        clearDomArtifacts();
        grammarSourceVisuallyHidden.value = false;
        lineViewHiddenForFlight.value = false;
        isTransitioning.value = false;
      }
    });
    activeTimeline = timeline;

    animateReadingGridHeight(timeline, gridElAfter, firstGridHeight, 0);
    animateMeaningFlip(timeline, meaningElAfter, firstMeaningRect, 0);

    if (clones.length > 0) {
      clones.forEach((clone, index) => {
        const pair = pairs[index];
        timeline.to(
          clone,
          {
            x: pair.toRect.left,
            y: pair.toRect.top,
            duration: 0.42,
            ease: 'power3.inOut'
          },
          index * 0.035
        );
      });

      const revealAt = Math.max(0.28, (clones.length - 1) * 0.035 + 0.3);
      if (sourceSectionEl) {
        timeline.to(
          sourceSectionEl,
          {
            opacity: 1,
            duration: 0.14,
            ease: 'power1.out'
          },
          revealAt
        );
      }
      timeline.to(
        clones,
        {
          opacity: 0,
          duration: 0.12,
          ease: 'power1.out'
        },
        revealAt
      );
      if (lineViewEl) {
        timeline.fromTo(
          lineViewEl,
          { opacity: 0, y: 6 },
          { opacity: 1, y: 0, duration: 0.18, ease: 'power2.out' },
          revealAt + 0.04
        );
      }
    } else {
      if (sourceSectionEl) {
        timeline.to(sourceSectionEl, { opacity: 1, duration: 0.16, ease: 'power1.out' }, 0.05);
      }
      if (lineViewEl) {
        timeline.fromTo(
          lineViewEl,
          { opacity: 0, y: 6 },
          { opacity: 1, y: 0, duration: 0.18, ease: 'power2.out' },
          0.1
        );
      }
    }
  }

  onBeforeUnmount(cancelActiveFlight);

  return {
    isTransitioning,
    paragraphLinesHiddenForFlight,
    grammarSourceVisuallyHidden,
    lineViewHiddenForFlight,
    flyLineToParagraph,
    flyParagraphToLine,
    cancelActiveFlight
  };
}
