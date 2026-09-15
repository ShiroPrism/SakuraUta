import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue';
import type { ComponentPublicInstance } from 'vue';
import { cancelSmoothScroll, smoothScrollTo } from '../utils/smoothScroll.js';
import type { SongLine } from '../types/media.js';

interface DisplaySongLine {
  time: number;
  rawText: string;
  rubyText?: string;
  romajiText?: string;
  translationText?: string;
}

interface UseLyricsTimelineOptions {
  songLines: Ref<SongLine[]>;
  currentPlayTime: Ref<number>;
  lyricClickOffset: Ref<number>;
  lyricsContainer: Ref<HTMLDivElement | null>;
  closeLyricsContextMenu: () => void;
  isAdjustingLyricLayout: () => boolean;
}

const KANA_CHAR_PATTERN = /[\u3040-\u30ff]/;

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
  const containsKanaChars = (text: string) => KANA_CHAR_PATTERN.test(text);

  const displayedSongLines = computed<DisplaySongLine[]>(() => {
    if (!options.songLines.value.length) {
      return [];
    }

    const grouped = new Map<string, SongLine[]>();
    for (const line of options.songLines.value) {
      const key = line.time.toFixed(3);
      const current = grouped.get(key);
      if (current) {
        current.push(line);
      } else {
        grouped.set(key, [line]);
      }
    }

    const merged: DisplaySongLine[] = [];
    for (const linesAtSameTime of grouped.values()) {
      const japaneseLine = linesAtSameTime.find((item) => containsKanaChars(item.rawText));
      const primary = japaneseLine ?? linesAtSameTime[0];
      const noKanaInGroup = linesAtSameTime.every((item) => !containsKanaChars(item.rawText));
      const translation = noKanaInGroup
        ? linesAtSameTime[1]
        : linesAtSameTime.find((item) => item !== primary && !containsKanaChars(item.rawText));

      merged.push({
        time: primary.time,
        rawText: primary.rawText,
        rubyText: primary.rubyText,
        romajiText: primary.romajiText,
        translationText: translation?.rawText
      });
    }

    return merged;
  });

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

  const scrollLyricLineToCenter = (targetIndex: number) => {
    if (targetIndex < 0) {
      return;
    }

    const lineElement = lyricLineRefs.value[targetIndex];
    const container = options.lyricsContainer.value;
    if (!lineElement || !container) {
      return;
    }

    const containerRect = container.getBoundingClientRect();
    const lineRect = lineElement.getBoundingClientRect();
    const lineTopInContainer = lineRect.top - containerRect.top + container.scrollTop;
    const offsetTop = lineTopInContainer - (container.clientHeight - lineRect.height) / 2;

    isAutoScrollingLyrics = true;
    if (autoLyricScrollResetTimer !== null) {
      window.clearTimeout(autoLyricScrollResetTimer);
    }
    // Native smooth scrollTo is broken in this Electron renderer; animate manually.
    if (prefersReducedMotion) {
      container.scrollTo({ top: Math.max(0, offsetTop), behavior: 'auto' });
    } else {
      smoothScrollTo(container, offsetTop);
    }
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

  watch(activeLyricIndex, async (nextIndex) => {
    if (nextIndex < 0 || isLyricScrolling.value) {
      return;
    }
    await nextTick();
    recalculateLyricEdgeSpacers();
    scrollLyricLineToCenter(nextIndex);
  });

  watch(
    displayedSongLines,
    async () => {
      await nextTick();
      recalculateLyricEdgeSpacers();
    },
    { deep: true }
  );

  /**
   * 按时间戳（3 位小数）索引的罗马音。歌词元信息面板有自己的条目时间，
   * 无法直接用行对象，故在此把 displayedSongLines 的罗马音摊成查表。
   */
  const romajiByTime = computed(() => {
    const record: Record<string, string> = {};
    for (const line of displayedSongLines.value) {
      if (!line.romajiText) {
        continue;
      }
      record[line.time.toFixed(3)] = line.romajiText;
    }
    return record;
  });

  onMounted(() => {
    window.addEventListener('resize', recalculateLyricEdgeSpacers);
    nextTick(() => {
      recalculateLyricEdgeSpacers();
    });
  });

  onBeforeUnmount(() => {
    window.removeEventListener('resize', recalculateLyricEdgeSpacers);
    // 隐藏滚动提示的定时器由本模块拥有，卸载时自行收口（此前由 App.vue 代为清理）。
    clearHideLyricScrollTimer();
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
