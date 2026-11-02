<template>
  <div class="flex gap-[10px]">
    <div class="relative min-w-0 flex-1">
      <input
        :value="props.searchQuery"
        type="text"
        class="w-full rounded-lg border border-[var(--ok-border)] bg-[var(--ok-surface-2)] py-[13px] pr-10 pl-4 text-base outline-hidden placeholder:text-[var(--ok-text-muted)] focus-visible:border-[var(--ok-border-strong)] focus-visible:ring-2 focus-visible:ring-ring"
        :style="{ color: 'var(--ok-text-primary)' }"
        placeholder="输入日语或罗马音... (例如：食べる, taberu)"
        @input="props.onSearchInput"
        @keyup.enter="props.handleSearch"
        :disabled="props.isSearchLocked"
      />
      <ClearInputButton
        v-if="props.searchQuery"
        label="清空搜索词"
        :disabled="props.isSearchLocked"
        @clear="props.clearSearchQuery"
      />
    </div>
    <button
      class="min-w-[88px] cursor-pointer rounded-lg border-none bg-[var(--ok-brand)] px-[18px] py-3 text-lg font-semibold text-[var(--ok-brand-foreground)] transition-colors duration-200 hover:bg-[var(--ok-brand-hover)] active:bg-[var(--ok-brand-active)] disabled:cursor-not-allowed disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]"
      @click="props.handleSearch"
      :disabled="props.isSearching || props.isSearchLocked"
    >
      {{ props.isSearching ? '搜索中...' : '搜索' }}
    </button>
  </div>

  <div
    v-if="props.searchHistory.length > 0"
    class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)] px-3 py-2"
  >
    <div class="mb-1 flex items-center justify-between text-xs text-[var(--ok-text-muted)]">
      <span>搜索历史</span>
      <div class="flex items-center gap-3">
        <button
          class="inline-flex cursor-pointer items-center gap-1 text-[var(--ok-brand-text)]"
          @click="isHistoryExpanded = !isHistoryExpanded"
        >
          <component :is="isHistoryExpanded ? ChevronUp : ChevronDown" class="h-3.5 w-3.5" />
          {{ isHistoryExpanded ? '收起' : '展开' }}
        </button>
        <button class="cursor-pointer text-[var(--ok-brand-text)]" @click="props.clearSearchHistory">清空</button>
      </div>
    </div>

    <div
      ref="collapsedContainerRef"
      class="gap-2"
      :class="isHistoryExpanded ? 'flex flex-wrap' : 'flex flex-nowrap overflow-hidden'"
    >
      <div v-for="(item, index) in visibleHistory" :key="`${item}-${index}`" class="group relative shrink-0">
        <button
          class="cursor-pointer rounded-full border border-[var(--ok-border)] bg-[var(--ok-control-bg)] px-3 py-1 text-xs text-[var(--ok-text-primary)] transition-colors hover:border-[color-mix(in_srgb,var(--ok-brand-text)_45%,transparent)] hover:bg-[var(--ok-control-hover)]"
          @click="props.runSearchFromHistory(item)"
          :disabled="props.isSearchLocked"
        >
          {{ item }}
        </button>

        <button
          class="absolute -right-1 -top-1 flex h-4 w-4 cursor-pointer items-center justify-center rounded-full border border-[var(--ok-border)] bg-[var(--ok-surface-2)] text-[var(--ok-text-muted)] opacity-0 transition-colors hover:border-[var(--ok-danger)] hover:text-[var(--ok-danger)] group-hover:opacity-100 focus-visible:opacity-100"
          @click.stop="props.removeSearchHistoryItem(item)"
          :disabled="props.isSearchLocked"
          :aria-label="`删除搜索历史 ${item}`"
          title="删除"
        >
          <X class="h-3 w-3" />
        </button>
      </div>

      <button
        v-if="showCollapsedEllipsis"
        class="shrink-0 cursor-pointer rounded-full border border-[var(--ok-border)] bg-[var(--ok-control-bg)] px-3 py-1 text-xs text-[var(--ok-text-muted)] transition-colors hover:border-[color-mix(in_srgb,var(--ok-brand-text)_45%,transparent)] hover:bg-[var(--ok-control-hover)] hover:text-[var(--ok-text-primary)]"
        @click="isHistoryExpanded = true"
        title="展开更多搜索历史"
      >
        ...
      </button>
    </div>

    <div class="pointer-events-none absolute left-0 top-0 -z-10 opacity-0" aria-hidden="true">
      <div class="flex flex-nowrap gap-2">
        <span
          v-for="(item, index) in props.searchHistory"
          :key="`measure-${item}-${index}`"
          :ref="measureItemRefFor(index)"
          class="rounded-full border border-[var(--ok-border)] px-3 py-1 text-xs whitespace-nowrap"
        >
          {{ item }}
        </span>
        <span
          ref="measureEllipsisRef"
          class="rounded-full border border-[var(--ok-border)] px-3 py-1 text-xs whitespace-nowrap"
        >
          ...
        </span>
      </div>
    </div>
  </div>

  <div
    v-if="props.isSearchLocked"
    class="mb-3 rounded-[10px] border border-[color-mix(in_srgb,var(--ok-brand-text)_45%,transparent)] bg-[var(--ok-brand-subtle)] px-3 py-[10px] text-[var(--ok-text-primary)]"
  >
    正在重建索引，暂不可搜索。
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ChevronDown, ChevronUp, X } from '@lucide/vue';
import { ClearInputButton } from './ui/input';

interface Props {
  searchQuery: string;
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

const setMeasureItemRef = (element: Element | null, index: number) => {
  if (!(element instanceof HTMLElement)) {
    return;
  }
  measureItemRefs.value[index] = element;
};

// Cached per-index function refs: inline arrow refs inside v-for are not supported by Vue.
const measureItemRefFor = (index: number) => (element: Element | null) => {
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
  cancelScheduledRecalculate();
});
</script>
