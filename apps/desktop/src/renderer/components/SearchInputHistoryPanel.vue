<template>
  <section
    class="flex flex-col gap-3 rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)] p-3"
    :aria-label="t('search.regionLabel')"
  >
    <!-- 模式是搜索的从属条件，不是与输入框同级的主控件 -->
    <div class="flex items-center justify-between gap-3">
      <div
        class="inline-flex shrink-0 rounded-lg border border-[var(--ok-border)] bg-[var(--ok-surface-2)] p-0.5"
        role="group"
        :aria-label="t('search.modeGroupLabel')"
      >
        <button
          v-for="mode in searchModes"
          :key="mode.value"
          type="button"
          class="h-7 cursor-pointer rounded-md px-2.5 text-[11px] transition-colors"
          :class="
            props.searchMode === mode.value
              ? 'bg-[var(--ok-brand-subtle)] font-medium text-[var(--ok-brand-text)]'
              : 'text-[var(--ok-text-muted)] hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)]'
          "
          :aria-pressed="props.searchMode === mode.value"
          :disabled="props.isSearchLocked"
          @click="props.setSearchMode(mode.value)"
        >
          {{ mode.label }}
        </button>
      </div>
      <div class="flex min-w-0 items-center justify-end gap-2">
        <span class="hidden min-w-0 truncate text-right text-[11px] leading-4 text-[var(--ok-text-muted)] sm:block">
          {{ modeHelper }}
        </span>
        <Select
          :model-value="props.mediaFilter"
          :disabled="props.isSearchLocked"
          @update:model-value="onMediaFilterChange"
          @update:open="onMediaFilterOpenChange"
        >
          <SelectTrigger
            ref="mediaFilterTriggerRef"
            size="sm"
            class="h-7 shrink-0 gap-1 rounded-md px-2 text-[11px]"
            :aria-label="t('search.mediaFilterAria', { label: mediaFilterLabel })"
            data-testid="search-media-filter"
          >
            <Funnel class="size-3 shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
            <span>{{ mediaFilterLabel }}</span>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{{ t('search.mediaSelect.all') }}</SelectItem>
            <SelectItem value="audio">{{ t('search.mediaSelect.audio') }}</SelectItem>
            <SelectItem value="video">{{ t('search.mediaSelect.video') }}</SelectItem>
          </SelectContent>
        </Select>
      </div>
    </div>

    <!-- 输入是唯一主焦点；按钮与输入同高但更窄、字更小 -->
    <div class="flex items-stretch gap-2">
      <div class="relative min-w-0 flex-1">
        <Search
          class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ok-text-muted)]"
          aria-hidden="true"
        />
        <input
          :value="props.searchQuery"
          type="text"
          :aria-label="t('search.inputAria')"
          class="h-11 w-full rounded-lg border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] pr-10 pl-9 text-[15px] placeholder:text-[var(--ok-text-muted)] focus-visible:border-[var(--ok-border-strong)]"
          :style="{ color: 'var(--ok-text-primary)' }"
          :placeholder="placeholder"
          @input="props.onSearchInput"
          @keyup.enter="props.handleSearch"
          :disabled="props.isSearchLocked"
        />
        <ClearInputButton
          v-if="props.searchQuery"
          :label="t('search.clearInput')"
          :disabled="props.isSearchLocked"
          @clear="props.clearSearchQuery"
        />
      </div>
      <button
        class="inline-flex h-11 min-w-[84px] shrink-0 cursor-pointer items-center justify-center rounded-lg border-none bg-[var(--ok-brand)] px-4 text-[13px] font-semibold whitespace-nowrap text-[var(--ok-brand-foreground)] transition-colors duration-200 hover:bg-[var(--ok-brand-hover)] active:bg-[var(--ok-brand-active)] disabled:cursor-not-allowed disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]"
        @click="props.handleSearch"
        :disabled="props.isSearching || props.isSearchLocked"
      >
        {{ props.isSearching ? t('search.searching') : t('search.submit') }}
      </button>
    </div>

    <div
      v-if="props.isSearchLocked"
      class="rounded-md border border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)] px-3 py-2 text-[11px] leading-relaxed text-[var(--ok-text-primary)]"
      role="status"
    >
      {{ t('search.lockedBanner') }}
    </div>

    <!-- 历史是输入后的次级层：无外框卡片，只用分隔线与更轻的 chip -->
    <div
      v-if="props.searchHistory.length > 0"
      class="relative overflow-clip border-t border-[var(--ok-divider)] pt-3 [overflow-clip-margin:6px]"
    >
      <div class="mb-2 flex items-center justify-between gap-3">
        <span class="text-[11px] font-medium text-[var(--ok-text-muted)]">
          {{ props.searchMode === 'raw' ? t('search.recentPrefixRaw') : t('search.recentPrefixVocabulary') }}
        </span>
        <div class="flex items-center gap-3 text-[11px]">
          <button
            class="inline-flex cursor-pointer items-center gap-1 text-[var(--ok-text-muted)] transition-colors hover:text-[var(--ok-text-primary)]"
            @click="isHistoryExpanded = !isHistoryExpanded"
          >
            <component :is="isHistoryExpanded ? ChevronUp : ChevronDown" class="h-3 w-3" />
            {{ isHistoryExpanded ? t('search.collapseHistory') : t('search.expandHistory') }}
          </button>
          <button
            class="cursor-pointer text-[var(--ok-text-muted)] transition-colors hover:text-[var(--ok-danger)]"
            @click="props.clearSearchHistory"
          >
            {{ t('search.clearHistory') }}
          </button>
        </div>
      </div>

      <div
        ref="collapsedContainerRef"
        class="gap-2"
        :class="isHistoryExpanded ? 'flex flex-wrap' : 'flex flex-nowrap overflow-clip [overflow-clip-margin:6px]'"
      >
        <div v-for="(item, index) in visibleHistory" :key="`${item}-${index}`" class="group relative shrink-0">
          <button
            class="cursor-pointer rounded-[6px] border border-[var(--ok-border)] bg-transparent px-2.5 py-1 text-[11px] text-[var(--ok-text-secondary)] transition-colors hover:border-[var(--ok-border-strong)] hover:bg-[var(--ok-surface-2)] hover:text-[var(--ok-text-primary)]"
            @click="props.runSearchFromHistory(item)"
            :disabled="props.isSearchLocked"
          >
            {{ item }}
          </button>

          <button
            class="absolute -right-1 -top-1 flex h-4 w-4 cursor-pointer items-center justify-center rounded-full border border-[var(--ok-border)] bg-[var(--ok-surface-2)] text-[var(--ok-text-muted)] opacity-0 transition-colors hover:border-[var(--ok-danger)] hover:text-[var(--ok-danger)] group-hover:opacity-100 focus-visible:opacity-100"
            @click.stop="props.removeSearchHistoryItem(item)"
            :disabled="props.isSearchLocked"
            :aria-label="t('search.removeHistoryItem', { item })"
            :title="t('common.delete')"
          >
            <X class="h-3 w-3" />
          </button>
        </div>

        <button
          v-if="showCollapsedEllipsis"
          class="shrink-0 cursor-pointer rounded-[6px] border border-[var(--ok-border)] bg-transparent px-2.5 py-1 text-[11px] text-[var(--ok-text-muted)] transition-colors hover:border-[var(--ok-border-strong)] hover:bg-[var(--ok-surface-2)] hover:text-[var(--ok-text-primary)]"
          @click="isHistoryExpanded = true"
          :title="t('search.expandMoreHistory')"
        >
          …
        </button>
      </div>

      <div class="pointer-events-none absolute left-0 top-0 -z-10 opacity-0" aria-hidden="true">
        <div class="flex flex-nowrap gap-2">
          <span
            v-for="(item, index) in props.searchHistory"
            :key="`measure-${item}-${index}`"
            :ref="measureItemRefFor(index)"
            class="rounded-[6px] border border-[var(--ok-border)] px-2.5 py-1 text-[11px] whitespace-nowrap"
          >
            {{ item }}
          </span>
          <span
            ref="measureEllipsisRef"
            class="rounded-[6px] border border-[var(--ok-border)] px-2.5 py-1 text-[11px] whitespace-nowrap"
          >
            …
          </span>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type ComponentPublicInstance } from 'vue';
import { useI18n } from 'vue-i18n';
import { ChevronDown, ChevronUp, Funnel, Search, X } from '@lucide/vue';
import type { SearchMediaFilter, SearchMode } from '@shared/types/search.js';
import { ClearInputButton } from './ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger } from './ui/select';

const { t } = useI18n();

const searchModes = computed<ReadonlyArray<{ value: SearchMode; label: string }>>(() => [
  { value: 'vocabulary', label: t('search.modes.vocabulary') },
  { value: 'raw', label: t('search.modes.raw') }
]);

interface Props {
  searchQuery: string;
  searchMode: SearchMode;
  setSearchMode: (mode: SearchMode) => void | Promise<void>;
  mediaFilter: SearchMediaFilter;
  setMediaFilter: (filter: SearchMediaFilter) => void | Promise<void>;
  isSearching: boolean;
  isSearchLocked: boolean;
  searchHistory: string[];
  onSearchInput: (event: Event) => void;
  clearSearchQuery: () => void;
  handleSearch: () => void | Promise<void>;
  clearSearchHistory: () => void;
  removeSearchHistoryItem: (word: string) => void;
  runSearchFromHistory: (word: string) => void | Promise<void>;
}

const props = defineProps<Props>();

const placeholder = computed(() =>
  props.searchMode === 'raw' ? t('search.placeholderRaw') : t('search.placeholderVocabulary')
);

const modeHelper = computed(() =>
  props.searchMode === 'raw' ? t('search.modeHelper.raw') : t('search.modeHelper.vocabulary')
);

const mediaFilterLabel = computed(() => {
  if (props.mediaFilter === 'video') {
    return t('search.mediaFilter.video');
  }
  if (props.mediaFilter === 'audio') {
    return t('search.mediaFilter.audio');
  }
  return t('search.mediaFilter.all');
});

const onMediaFilterChange = (value: unknown) => {
  if (value === 'all' || value === 'audio' || value === 'video') {
    void props.setMediaFilter(value);
  }
};

const mediaFilterTriggerRef = ref<ComponentPublicInstance | null>(null);

const focusMediaFilterSelectedOption = (attempt = 0): void => {
  const trigger = mediaFilterTriggerRef.value?.$el;
  if (!(trigger instanceof HTMLElement) || trigger.getAttribute('data-state') !== 'open') {
    return;
  }
  const contentId = trigger.getAttribute('aria-controls');
  const content = contentId ? document.getElementById(contentId) : null;
  const option =
    content?.querySelector<HTMLElement>('[role="option"][data-state="checked"]') ??
    content?.querySelector<HTMLElement>('[role="option"]');
  if (option) {
    option.focus({ preventScroll: true });
    return;
  }
  if (attempt < 6) {
    window.setTimeout(() => focusMediaFilterSelectedOption(attempt + 1), 30);
  }
};

/**
 * Electron 的 Select 退出动画不一定触发 FocusScope 的 unmount 回焦，焦点会停在隐藏 option 上。
 * 菜单关闭时只把「仍在 listbox 内 / 落在 body」的焦点收回触发器；用户点到其它控件时不抢焦点。
 * 打开时同理：rAF 不触发会让已选项拿不到焦点，用定时器补一次。
 */
const onMediaFilterOpenChange = (open: boolean) => {
  if (open) {
    window.setTimeout(() => focusMediaFilterSelectedOption(0), 30);
    return;
  }
  void nextTick(() => {
    const active = document.activeElement;
    const activeInListbox = active instanceof HTMLElement && active.closest('[role="listbox"]') !== null;
    if (!activeInListbox && active !== document.body) {
      return;
    }
    const trigger = mediaFilterTriggerRef.value?.$el;
    if (trigger instanceof HTMLElement) {
      trigger.focus({ preventScroll: true });
    }
  });
};

const isHistoryExpanded = ref(false);

const HISTORY_GAP_PX = 8;

const collapsedContainerRef = ref<HTMLElement | null>(null);
const measureEllipsisRef = ref<HTMLElement | null>(null);
const measureItemRefs = ref<HTMLElement[]>([]);
const collapsedVisibleCount = ref(0);
const showCollapsedEllipsis = ref(false);

const visibleHistory = computed(() =>
  isHistoryExpanded.value ? props.searchHistory : props.searchHistory.slice(0, collapsedVisibleCount.value)
);

const setMeasureItemRef = (element: Element | ComponentPublicInstance | null, index: number) => {
  if (!(element instanceof HTMLElement)) {
    return;
  }
  measureItemRefs.value[index] = element;
};

// Cached per-index function refs: inline arrow refs inside v-for are not supported by Vue.
const measureItemRefFor = (index: number) => (element: Element | ComponentPublicInstance | null) => {
  setMeasureItemRef(element, index);
};

/**
 * 「一次测量 → 纯 JS 计算 → 一次写」（R1）：
 * - **读段**：容器 `clientWidth` + 隐藏测量层的全部条目宽度与省略号宽度，一次读完。
 *   测量层（模板底部 `aria-hidden` 那份）恒渲染**全部**历史条目，宽度与 `collapsedVisibleCount`
 *   无关 ⇒ 读不需要分多轮，测量结果也不会被本函数自己的写改变；
 * - **算段**：可容纳条数在 JS 里累加求出，不触碰 DOM；
 * - **写段**：最后只写 `collapsedVisibleCount` / `showCollapsedEllipsis`，写完即止，**不再回读**。
 * 调度层见下方 `scheduleRecalculateCollapsedHistory`（rAF 合帧）。展开态（非 collapsed）行为不变。
 */
const recalculateCollapsedHistory = () => {
  const total = props.searchHistory.length;

  if (isHistoryExpanded.value) {
    collapsedVisibleCount.value = total;
    showCollapsedEllipsis.value = false;
    return;
  }

  if (total === 0) {
    collapsedVisibleCount.value = 0;
    showCollapsedEllipsis.value = false;
    return;
  }

  // ── 读段（一次测量）──
  const containerWidth = collapsedContainerRef.value?.clientWidth ?? 0;
  const ellipsisWidth = measureEllipsisRef.value?.offsetWidth ?? 0;
  const itemWidths = props.searchHistory.map((_, index) => measureItemRefs.value[index]?.offsetWidth ?? 0);

  if (containerWidth <= 0 || ellipsisWidth <= 0 || itemWidths.some((width) => width <= 0)) {
    collapsedVisibleCount.value = Math.min(total, 1);
    showCollapsedEllipsis.value = total > collapsedVisibleCount.value;
    return;
  }

  // ── 算段（纯 JS 累加，不触碰 DOM）──
  let usedWidth = 0;
  let fitCount = 0;

  for (let index = 0; index < total; index += 1) {
    const width = itemWidths[index];
    const remaining = total - (index + 1);
    const itemNeed = width + (fitCount > 0 ? HISTORY_GAP_PX : 0);
    const ellipsisNeed = remaining > 0 ? HISTORY_GAP_PX + ellipsisWidth : 0;

    if (usedWidth + itemNeed + ellipsisNeed <= containerWidth) {
      usedWidth += itemNeed;
      fitCount += 1;
      continue;
    }
    break;
  }

  // ── 写段（一次写，写完不回读）──
  collapsedVisibleCount.value = fitCount;
  showCollapsedEllipsis.value = fitCount < total;
};

/** rAF 合帧句柄（R1）：拖拽缩放时 resize 一帧多次触发，只跑一轮「测量→计算→写」。 */
let recalcRafId: number | null = null;
/** 卸载守卫：nextTick 回调在卸载后仍会执行，若无守卫会在 cancel 之后调度出无人取消的 rAF。 */
let unmounted = false;

const cancelScheduledRecalculate = () => {
  if (recalcRafId !== null) {
    cancelAnimationFrame(recalcRafId);
    recalcRafId = null;
  }
};

const scheduleRecalculateCollapsedHistory = () => {
  // 先等 Vue 把 DOM flush 完：历史条目刚变化时隐藏测量层的 span 还没渲染、
  // 展开态刚切换时容器的 class（flex-wrap ↔ nowrap）还没换上，此刻测量会拿到旧布局。
  void nextTick(() => {
    if (unmounted) {
      return;
    }
    // 再进 rAF 合帧：连续触发时后一次调度覆盖前一次，测量落在下一帧的新布局上。
    cancelScheduledRecalculate();
    recalcRafId = requestAnimationFrame(() => {
      recalcRafId = null;
      recalculateCollapsedHistory();
    });
  });
};

/**
 * 折叠条数跟随**容器实际宽度**，而不是只跟随 window.resize。
 *
 * 最大化 / 还原时外壳有 `--ok-motion-base` 的尺寸缓动：resize 事件在缓动开始时只发一次，
 * 之后容器继续变宽却没有新事件；只在 window.resize 里重算会停在中间宽度。
 * ResizeObserver 会在缓动每帧与最终尺寸上回调，最后一帧的 rAF 量到最终宽度。
 */
let historyResizeObserver: ResizeObserver | null = null;
let lastHistoryWidth = 0;

const observeHistoryContainer = (element: HTMLElement | null) => {
  historyResizeObserver?.disconnect();
  historyResizeObserver = null;
  lastHistoryWidth = 0;
  if (!element || typeof ResizeObserver === 'undefined') {
    return;
  }
  lastHistoryWidth = element.clientWidth;
  historyResizeObserver = new ResizeObserver((entries) => {
    if (!element.isConnected) {
      return;
    }
    const width = entries[0]?.contentRect.width ?? element.clientWidth;
    if (Math.abs(width - lastHistoryWidth) < 0.5) {
      return;
    }
    lastHistoryWidth = width;
    scheduleRecalculateCollapsedHistory();
  });
  historyResizeObserver.observe(element);
};

watch(collapsedContainerRef, observeHistoryContainer, { immediate: true });

watch(
  () => props.searchHistory,
  () => {
    measureItemRefs.value = [];
    scheduleRecalculateCollapsedHistory();
  }
);

watch(isHistoryExpanded, () => {
  scheduleRecalculateCollapsedHistory();
});

const handleWindowResize = () => {
  scheduleRecalculateCollapsedHistory();
};

onMounted(() => {
  window.addEventListener('resize', handleWindowResize);
  scheduleRecalculateCollapsedHistory();
});

onBeforeUnmount(() => {
  unmounted = true;
  window.removeEventListener('resize', handleWindowResize);
  historyResizeObserver?.disconnect();
  historyResizeObserver = null;
  cancelScheduledRecalculate();
});
</script>
