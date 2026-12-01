import { nextTick, onBeforeUnmount, onMounted, ref, watch, type CSSProperties, type Ref } from 'vue';

export interface SlidingTabMetrics {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface UseSlidingTabIndicatorOptions {
  containerRef: Ref<HTMLElement | null>;
  activeKey: () => string;
  deps?: () => readonly unknown[];
  isReducedMotion?: () => boolean;
}

export interface SlidingTabIndicatorResult {
  ready: Ref<boolean>;
  animated: Ref<boolean>;
  style: Ref<CSSProperties>;
  measure: (withAnimation?: boolean) => void;
}

/**
 * Pure helper computing transform/size CSS properties for a sliding active-tab pill.
 * Uses `translate3d` relative to the tab container's layout box so ancestor animations
 * (such as NowPlayingOverlay's Y slide-in) do not skew measurements.
 */
export function computeSlidingTabStyle(metrics: SlidingTabMetrics): CSSProperties {
  return {
    width: `${metrics.width}px`,
    height: `${metrics.height}px`,
    transform: `translate3d(${metrics.left}px, ${metrics.top}px, 0)`
  };
}

function measureActiveTab(container: HTMLElement | null, key: string): SlidingTabMetrics | null {
  if (!container || !key) {
    return null;
  }
  const selector = `[data-tab-key="${CSS.escape(key)}"]`;
  const target = container.querySelector<HTMLElement>(selector);
  if (!target || target.offsetWidth <= 0 || target.offsetHeight <= 0) {
    return null;
  }
  return {
    left: target.offsetLeft,
    top: target.offsetTop,
    width: target.offsetWidth,
    height: target.offsetHeight
  };
}

/**
 * Tracks the active tab button inside a container and positions a floating background pill
 * underneath it. Initial mount and layout resizes snap without animation (`animated = false`),
 * while active-key transitions slide smoothly unless `prefers-reduced-motion` is enabled.
 */
export function useSlidingTabIndicator(options: UseSlidingTabIndicatorOptions): SlidingTabIndicatorResult {
  const ready = ref(false);
  const animated = ref(false);
  const style = ref<CSSProperties>({});

  let resizeObserver: ResizeObserver | null = null;
  let measureToken = 0;

  const disconnectObserver = (): void => {
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
  };

  const applyMetrics = (metrics: SlidingTabMetrics | null, withAnimation: boolean): void => {
    if (!metrics) {
      ready.value = false;
      animated.value = false;
      style.value = {};
      return;
    }
    animated.value = withAnimation;
    style.value = computeSlidingTabStyle(metrics);
    ready.value = true;
  };

  const measure = (withAnimation = false): void => {
    const metrics = measureActiveTab(options.containerRef.value, options.activeKey());
    applyMetrics(metrics, withAnimation && !(options.isReducedMotion?.() ?? false));
  };

  const scheduleMeasure = async (withAnimation: boolean): Promise<void> => {
    const token = ++measureToken;
    await nextTick();
    if (token !== measureToken) {
      return;
    }
    measure(withAnimation);
  };

  const bindObserver = (container: HTMLElement | null): void => {
    disconnectObserver();
    if (!container || typeof ResizeObserver === 'undefined') {
      return;
    }
    resizeObserver = new ResizeObserver(() => {
      measure(false);
    });
    resizeObserver.observe(container);
  };

  onMounted(() => {
    bindObserver(options.containerRef.value);
    void scheduleMeasure(false);
  });

  watch(
    options.containerRef,
    (container) => {
      bindObserver(container);
      if (!container) {
        ready.value = false;
        animated.value = false;
        style.value = {};
        return;
      }
      void scheduleMeasure(false);
    },
    { flush: 'post' }
  );

  watch(
    options.activeKey,
    () => {
      const shouldAnimate = ready.value && !(options.isReducedMotion?.() ?? false);
      void scheduleMeasure(shouldAnimate);
    },
    { flush: 'post' }
  );

  if (options.deps) {
    watch(
      options.deps,
      () => {
        void scheduleMeasure(false);
      },
      { flush: 'post' }
    );
  }

  onBeforeUnmount(() => {
    measureToken += 1;
    disconnectObserver();
  });

  return {
    ready,
    animated,
    style,
    measure
  };
}
