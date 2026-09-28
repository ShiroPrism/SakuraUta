import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue';
import type { ComponentPublicInstance } from 'vue';
import { cancelSmoothScroll } from '../utils/smoothScroll.js';
import { centerRowInScroller } from '../utils/centerRowInScroller.js';
import { buildDisplayLyricLines, buildRomajiByTime } from '../utils/lyricLines.js';
import type { DisplayLyricLine } from '../types/lyrics.js';
import type { SongLine } from '../types/media.js';

interface UseLyricsTimelineOptions {
  /**
   * 当前播放歌曲的歌词行（由 `App.vue` 从按 songId 归属的歌词行缓存投影而来），
   * 因此用只读 ref —— 本模块只读它，不拥有它。
   */
  songLines: Readonly<Ref<SongLine[]>>;
  currentPlayTime: Ref<number>;
  lyricClickOffset: Ref<number>;
  lyricsContainer: Ref<HTMLDivElement | null>;
  closeLyricsContextMenu: () => void;
  isAdjustingLyricLayout: () => boolean;
}

export function useLyricsTimeline(options: UseLyricsTimelineOptions) {
  const lyricLineRefs = ref<Array<HTMLElement | null>>([]);
  const isLyricScrolling = ref(false);
  const scrollFocusLyricIndex = ref(-1);
  const lyricTopSpacerHeight = ref(52);
  const lyricBottomSpacerHeight = ref(90);
  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let hideLyricScrollTimelineTimer: number | null = null;
  let isAutoScrollingLyrics = false;
  let autoLyricScrollResetTimer: number | null = null;
  let manualLyricScrollIntentTimer: number | null = null;
  let hasManualLyricScrollIntent = false;

  const getEffectiveLyricTime = (lineTime: number) => Math.max(0, lineTime + options.lyricClickOffset.value);

  // 展示行的构造口径与搜索侧的命中上下文窗口共用一份实现（ADR-0023）：
  // 同一批歌词在两处显示的文本必然一致，差异只来自各自的取行范围。
  const displayedSongLines = computed<DisplayLyricLine[]>(() => buildDisplayLyricLines(options.songLines.value));

  const activeLyricIndex = computed(() => {
    if (!displayedSongLines.value.length) {
      return -1;
    }

    let index = -1;
    for (let cursor = 0; cursor < displayedSongLines.value.length; cursor += 1) {
      if (getEffectiveLyricTime(displayedSongLines.value[cursor].time) <= options.currentPlayTime.value) {
        index = cursor;
      } else {
        break;
      }
    }
    return index;
  });

  const isLyricTimelineVisible = computed(() => isLyricScrolling.value);

  const timelineDisplayTime = computed(() => {
    const index =
      isLyricScrolling.value && scrollFocusLyricIndex.value >= 0 ? scrollFocusLyricIndex.value : activeLyricIndex.value;

    if (index < 0 || index >= displayedSongLines.value.length) {
      return options.currentPlayTime.value;
    }

    return getEffectiveLyricTime(displayedSongLines.value[index].time);
  });

  const getFirstLyricElement = () => {
    for (const element of lyricLineRefs.value) {
      if (element) {
        return element;
      }
    }
    return null;
  };

  const getLastLyricElement = () => {
    for (let index = lyricLineRefs.value.length - 1; index >= 0; index -= 1) {
      const element = lyricLineRefs.value[index];
      if (element) {
        return element;
      }
    }
    return null;
  };

  const recalculateLyricEdgeSpacers = () => {
    const container = options.lyricsContainer.value;
    if (!container) {
      return;
    }

    if (!displayedSongLines.value.length) {
      lyricTopSpacerHeight.value = 52;
      lyricBottomSpacerHeight.value = 90;
      return;
    }

    const firstLine = getFirstLyricElement();
    const lastLine = getLastLyricElement();
    const containerHeight = container.clientHeight;
    const minimumSpacer = 32;
    const fallbackSpacer = Math.max(minimumSpacer, Math.round(containerHeight * 0.28));

    const firstLineHeight = firstLine?.getBoundingClientRect().height ?? 0;
    const lastLineHeight = lastLine?.getBoundingClientRect().height ?? firstLineHeight;

    const topSpacer = firstLineHeight > 0 ? Math.round((containerHeight - firstLineHeight) / 2) : fallbackSpacer;
    const bottomSpacer = lastLineHeight > 0 ? Math.round((containerHeight - lastLineHeight) / 2) : fallbackSpacer;

    lyricTopSpacerHeight.value = Math.max(minimumSpacer, topSpacer);
    lyricBottomSpacerHeight.value = Math.max(minimumSpacer, bottomSpacer);
  };

  const clearHideLyricScrollTimer = () => {
    if (hideLyricScrollTimelineTimer !== null) {
      window.clearTimeout(hideLyricScrollTimelineTimer);
      hideLyricScrollTimelineTimer = null;
    }
  };

  /**
   * 把某行滚到容器垂直中心。
   *
   * `mode`：
   * - `'smooth'`（默认）：播放推进时的跟随滚动，保持平滑位移。
   * - `'instant'`：歌词面**刚上屏**或行刚异步到达时的首次定位 —— 此时面板多半还在播自己的
   *   入场动画，用户不该看见歌词「从错的位置滑过来」，所以直接落位（并取消可能残留的平滑滚动）。
   *
   * ⚠️ 定位实现本身已提取到 `utils/centerRowInScroller.ts`（视频字幕列表共用同一份）；
   * 本函数只保留「模块内状态 + 重试结构」——**别**把重试结构或触发点搬走。
   */
  const scrollLyricLineToCenter = (targetIndex: number, mode: 'smooth' | 'instant' = 'smooth') => {
    if (targetIndex < 0) {
      return;
    }

    const lineElement = lyricLineRefs.value[targetIndex];
    const container = options.lyricsContainer.value;
    if (!lineElement || !container) {
      return;
    }

    isAutoScrollingLyrics = true;
    if (autoLyricScrollResetTimer !== null) {
      window.clearTimeout(autoLyricScrollResetTimer);
    }
    centerRowInScroller(container, lineElement, mode);
    autoLyricScrollResetTimer = window.setTimeout(
      () => {
        isAutoScrollingLyrics = false;
        autoLyricScrollResetTimer = null;
      },
      prefersReducedMotion ? 220 : 380
    );
  };

  const setLyricLineRef = (element: Element | ComponentPublicInstance | null, index: number) => {
    lyricLineRefs.value[index] = element instanceof HTMLElement ? element : null;

    if (index === 0 || index === displayedSongLines.value.length - 1) {
      queueMicrotask(() => {
        recalculateLyricEdgeSpacers();
      });
    }
  };

  const updateScrollFocusIndex = () => {
    const container = options.lyricsContainer.value;
    if (!container || lyricLineRefs.value.length === 0) {
      scrollFocusLyricIndex.value = -1;
      return;
    }

    const containerRect = container.getBoundingClientRect();
    const centerY = containerRect.top + container.clientHeight / 2;
    let bestIndex = -1;
    let bestDistance = Number.POSITIVE_INFINITY;

    for (let index = 0; index < lyricLineRefs.value.length; index += 1) {
      const element = lyricLineRefs.value[index];
      if (!element) {
        continue;
      }
      const rect = element.getBoundingClientRect();
      const elementCenter = rect.top + rect.height / 2;
      const distance = Math.abs(elementCenter - centerY);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = index;
      }
    }

    scrollFocusLyricIndex.value = bestIndex;
  };

  const markManualLyricScrollIntent = () => {
    hasManualLyricScrollIntent = true;
    const container = options.lyricsContainer.value;
    if (container) {
      cancelSmoothScroll(container);
    }
    if (manualLyricScrollIntentTimer !== null) {
      window.clearTimeout(manualLyricScrollIntentTimer);
    }
    manualLyricScrollIntentTimer = window.setTimeout(() => {
      hasManualLyricScrollIntent = false;
      manualLyricScrollIntentTimer = null;
    }, 320);
  };

  const onLyricsWheel = () => {
    markManualLyricScrollIntent();
  };

  const onLyricsPointerDown = () => {
    markManualLyricScrollIntent();
  };

  const onLyricsTouchStart = () => {
    markManualLyricScrollIntent();
  };

  const isManualLyricScrollActive = () => hasManualLyricScrollIntent;

  const markManualLyricScroll = () => {
    markManualLyricScrollIntent();
  };

  /** 有界重试节奏（ms），与搜索侧 `centerLocatedEntry` 的「立即 + 140ms + 380ms」同一口径。 */
  const CENTER_ATTEMPT_DELAYS_MS = [0, 140, 380];

  let centerAttemptTimers: number[] = [];
  let lyricsSurfaceObserver: ResizeObserver | null = null;
  let lastSurfaceHeight = 0;

  const cancelCenterAttempts = () => {
    centerAttemptTimers.forEach((timer) => window.clearTimeout(timer));
    centerAttemptTimers = [];
  };

  /**
   * 歌词面是否「真的能测」：容器已挂载且被布局出高度。
   *
   * `LyricsDisplayPanel` 用 `v-show` 切页签，隐藏态 `clientHeight` 为 0；面板关闭时整棵子树
   * 卸载、容器 ref 变回 null。这一条判据同时覆盖「不该触发定位」的两种情形，因此不必把
   * 面板/页签状态搬进播放上下文（页签的实时值是 `NowPlayingOverlay` 的局部 ref，
   * `props.lyricPanelMode` 与它可能不一致，不能拿来当判据）。
   */
  const isLyricsSurfaceMeasurable = () => {
    const container = options.lyricsContainer.value;
    return container !== null && container.clientHeight > 0;
  };

  /**
   * 请求把当前活动行居中。
   *
   * 面板打开时活动行索引通常**没有变化**（`watch(activeLyricIndex)` 不会触发），而行元素/容器
   * 又要等面板挂载才有 ref（`scrollLyricLineToCenter` 拿不到 ref 会直接 return）—— 所以
   * 「请求居中」与「真正能居中」必须解耦：按 `CENTER_ATTEMPT_DELAYS_MS` 尝试，首个测得准的胜出。
   *
   * 触发点：容器 ref 由 null 变元素（面板打开 / 切到滚动歌词页签）、`displayedSongLines` 变化
   * （歌词异步到达）、`activeLyricIndex` 变化（跟随滚动）。
   */
  const requestActiveLyricCenter = (mode: 'smooth' | 'instant' = 'smooth') => {
    cancelCenterAttempts();

    CENTER_ATTEMPT_DELAYS_MS.forEach((delay) => {
      centerAttemptTimers.push(
        window.setTimeout(async () => {
          const index = activeLyricIndex.value;
          // 用户正在手动滚动（或刚滚过）时不抢位置 —— 手动意图优先，与本模块既有规则一致。
          if (index < 0 || isLyricScrolling.value || isManualLyricScrollActive() || !isLyricsSurfaceMeasurable()) {
            return;
          }
          if (!lyricLineRefs.value[index]) {
            return;
          }

          cancelCenterAttempts();
          // 留白高度是反应式的，必须先算再等一拍：否则量到的仍是旧布局下的偏移。
          recalculateLyricEdgeSpacers();
          await nextTick();
          scrollLyricLineToCenter(index, mode);
        }, delay)
      );
    });
  };

  /**
   * 容器 ref 变化 = 歌词面刚上屏 / 刚下屏（面板开关或页签切换都会经过这里）。
   * 上屏即请求定位；下屏收掉未完成的尝试，避免对已卸载的容器动手。
   */
  watch(
    () => options.lyricsContainer.value,
    (container) => {
      lyricsSurfaceObserver?.disconnect();
      lyricsSurfaceObserver = null;
      lastSurfaceHeight = container?.clientHeight ?? 0;

      if (!container) {
        cancelCenterAttempts();
        return;
      }

      // 闭包里保持非空收窄（参数可能被重新赋值，TS 不会把收窄带进闭包）。
      const surface = container;
      requestActiveLyricCenter('instant');

      // 面板打开时容器可能还没被布局（高度为 0），而页签切换（`v-show`）只改高度、不换 ref，
      // 所以用「0 → 有高度」这一次跃迁把这两条路径都补上；普通窗口缩放（非零 → 非零）
      // 不重排滚动位置。
      if (typeof ResizeObserver === 'undefined') {
        return;
      }
      lyricsSurfaceObserver = new ResizeObserver(() => {
        const height = surface.clientHeight;
        if (lastSurfaceHeight <= 0 && height > 0) {
          requestActiveLyricCenter('instant');
        }
        lastSurfaceHeight = height;
      });
      lyricsSurfaceObserver.observe(surface);
    },
    { immediate: true }
  );

  const onLyricsScroll = () => {
    if (options.isAdjustingLyricLayout()) {
      return;
    }

    const fromManualIntent = hasManualLyricScrollIntent;
    if (isAutoScrollingLyrics && !fromManualIntent) {
      return;
    }

    if (fromManualIntent) {
      options.closeLyricsContextMenu();
      hasManualLyricScrollIntent = false;
    }

    isLyricScrolling.value = true;
    updateScrollFocusIndex();
    clearHideLyricScrollTimer();
    hideLyricScrollTimelineTimer = window.setTimeout(() => {
      isLyricScrolling.value = false;
      const index = activeLyricIndex.value;
      if (index >= 0) {
        scrollLyricLineToCenter(index);
      }
    }, 850);
  };

  watch(activeLyricIndex, (nextIndex) => {
    if (nextIndex < 0 || isLyricScrolling.value) {
      return;
    }
    // 走同一条有界重试：索引变化可能发生在行还没挂载时（面板刚打开那一拍里塞着约 1s 的长任务）。
    requestActiveLyricCenter();
  });

  watch(
    displayedSongLines,
    async () => {
      await nextTick();
      recalculateLyricEdgeSpacers();
      // 歌词可能是异步到达的（面板先上屏、行后到），到达即补一次定位；同样是首屏定位，走瞬时落位。
      requestActiveLyricCenter('instant');
    },
    { deep: true }
  );

  /**
   * 按时间戳（3 位小数）索引的罗马音。歌词元信息面板有自己的条目时间，
   * 无法直接用行对象，故在此把 displayedSongLines 的罗马音摊成查表。
   * 构造口径与搜索上下文共用一份实现（`buildRomajiByTime`）。
   */
  const romajiByTime = computed(() => buildRomajiByTime(displayedSongLines.value));

  /**
   * resize → rAF 合帧（R1）：拖拽缩放时每个 resize 事件都直调 `recalculateLyricEdgeSpacers`
   * 会让每帧各跑一轮「读几何 → 写响应式」（= 每帧多次强制同步布局）。改为回调只**调度**：
   * 连续触发时后一次覆盖前一次，一帧至多执行一轮；执行体内部的「先读后写」顺序保持不变。
   * ⚠️ 只包调度层 —— 其余调用点（行 ref 落位、歌词到达、居中前补算）仍是同步直调，语义不变；
   * 「0→有高度」ResizeObserver 跃迁重居中（上方 watch）也不经过这里。
   */
  let spacerRecalcRafId: number | null = null;

  const scheduleSpacerRecalcOnResize = () => {
    if (spacerRecalcRafId !== null) {
      cancelAnimationFrame(spacerRecalcRafId);
    }
    spacerRecalcRafId = requestAnimationFrame(() => {
      spacerRecalcRafId = null;
      recalculateLyricEdgeSpacers();
    });
  };

  onMounted(() => {
    window.addEventListener('resize', scheduleSpacerRecalcOnResize);
    nextTick(() => {
      recalculateLyricEdgeSpacers();
    });
  });

  onBeforeUnmount(() => {
    window.removeEventListener('resize', scheduleSpacerRecalcOnResize);
    if (spacerRecalcRafId !== null) {
      cancelAnimationFrame(spacerRecalcRafId);
      spacerRecalcRafId = null;
    }
    // 隐藏滚动提示的定时器由本模块拥有，卸载时自行收口（此前由 App.vue 代为清理）。
    clearHideLyricScrollTimer();
    // 居中重试的定时器与歌词面观察者同样由本模块拥有。
    cancelCenterAttempts();
    lyricsSurfaceObserver?.disconnect();
    lyricsSurfaceObserver = null;
  });

  return {
    displayedSongLines,
    activeLyricIndex,
    romajiByTime,
    lyricTopSpacerHeight,
    lyricBottomSpacerHeight,
    isLyricTimelineVisible,
    timelineDisplayTime,
    setLyricLineRef,
    onLyricsScroll,
    onLyricsWheel,
    onLyricsPointerDown,
    onLyricsTouchStart,
    isManualLyricScrollActive,
    markManualLyricScroll,
    getEffectiveLyricTime,
    clearHideLyricScrollTimer
  };
}
