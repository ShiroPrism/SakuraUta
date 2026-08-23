<template>
  <div class="mb-[14px] flex gap-[10px]">
    <input
      :value="props.searchQuery"
      type="text"
      class="flex-1 rounded-[10px] border border-[var(--ok-paper-border)] bg-[var(--ok-paper)] px-4 py-[13px] text-base text-[var(--ok-paper-text)] outline-none placeholder:text-[var(--ok-paper-subtle)] focus:shadow-[0_0_0_3px_rgba(64,96,239,0.24)]"
      placeholder="输入日语或罗马音... (例如：食べる, taberu)"
      @input="props.onSearchInput"
      @keyup.enter="props.handleSearch"
      :disabled="props.isSearchLocked"
    />
    <button
      class="min-w-[88px] cursor-pointer rounded-[10px] border-none bg-[var(--colorCureidol)] px-[18px] py-3 text-lg font-semibold text-white shadow-[0_10px_24px_rgba(237,45,122,0.24)] transition duration-200 ease-out hover:-translate-y-px hover:bg-[#d92a70] hover:shadow-[0_14px_28px_rgba(237,45,122,0.3)] disabled:cursor-not-allowed disabled:opacity-60"
      @click="props.handleSearch"
      :disabled="props.isSearching || props.isSearchLocked"
    >
      {{ props.isSearching ? '搜索中...' : '搜索' }}
    </button>
  </div>

  <div
    v-if="props.searchHistory.length > 0"
    class="mb-3 rounded-[10px] border border-[var(--ok-paper-border)] bg-[var(--ok-paper-soft)] px-3 py-2"
  >
    <div class="mb-1 flex items-center justify-between text-xs text-[var(--ok-paper-muted)]">
      <span>搜索历史</span>
      <div class="flex items-center gap-3">
        <button
          class="inline-flex cursor-pointer items-center gap-1 text-[var(--colorCurewink)]"
          @click="isHistoryExpanded = !isHistoryExpanded"
        >
          <component :is="isHistoryExpanded ? ChevronUp : ChevronDown" class="h-3.5 w-3.5" />
          {{ isHistoryExpanded ? '收起' : '展开' }}
        </button>
        <button class="cursor-pointer text-[var(--colorCurewink)]" @click="props.clearSearchHistory">清空</button>
      </div>
    </div>

    <div
      ref="collapsedContainerRef"
      class="gap-2"
      :class="isHistoryExpanded ? 'flex flex-wrap' : 'flex flex-nowrap overflow-hidden'"
    >
      <div v-for="(item, index) in visibleHistory" :key="`${item}-${index}`" class="group relative shrink-0">
        <button
          class="cursor-pointer rounded-full border border-[var(--ok-paper-border)] bg-[rgba(255,255,255,0.86)] px-3 py-1 text-xs text-[var(--ok-paper-text)] transition hover:border-[rgba(64,96,239,0.24)] hover:bg-[rgba(64,96,239,0.08)]"
          @click="props.runSearchFromHistory(item)"
          :disabled="props.isSearchLocked"
        >
          {{ item }}
        </button>

        <button
          class="absolute -right-1 -top-1 flex h-4 w-4 cursor-pointer items-center justify-center rounded-full border border-[var(--ok-paper-border)] bg-[var(--ok-paper)] text-[var(--ok-paper-muted)] opacity-0 shadow-sm transition hover:border-[rgba(237,45,122,0.34)] hover:text-[var(--colorCureidol)] group-hover:opacity-100 focus-visible:opacity-100"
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
        class="shrink-0 cursor-pointer rounded-full border border-[var(--ok-paper-border)] bg-[rgba(255,255,255,0.86)] px-3 py-1 text-xs text-[var(--ok-paper-muted)] transition hover:border-[rgba(64,96,239,0.24)] hover:bg-[rgba(64,96,239,0.08)] hover:text-[var(--ok-paper-text)]"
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
          class="rounded-full border border-[var(--ok-paper-border)] px-3 py-1 text-xs whitespace-nowrap"
        >
          {{ item }}
        </span>
        <span
          ref="measureEllipsisRef"
          class="rounded-full border border-[var(--ok-paper-border)] px-3 py-1 text-xs whitespace-nowrap"
        >
          ...
        </span>
      </div>
    </div>
  </div>

  <div
    v-if="props.isSearchLocked"
    class="mb-3 rounded-[10px] border border-[rgba(167,78,255,0.34)] bg-[rgba(167,78,255,0.12)] px-3 py-[10px] text-[rgba(247,230,255,0.9)]"
  >
    正在重建索引，暂不可搜索。
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ChevronDown, ChevronUp, X } from 'lucide-vue-next';

interface Props {
  searchQuery: string;
  isSearching: boolean;
  isSearchLocked: boolean;
  searchHistory: string[];
  onSearchInput: (event: Event) => void;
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

  const containerWidth = collapsedContainerRef.value?.clientWidth ?? 0;
  const ellipsisWidth = measureEllipsisRef.value?.offsetWidth ?? 0;
  const itemWidths = props.searchHistory.map((_, index) => measureItemRefs.value[index]?.offsetWidth ?? 0);

  if (containerWidth <= 0 || ellipsisWidth <= 0 || itemWidths.some((width) => width <= 0)) {
    collapsedVisibleCount.value = Math.min(total, 1);
    showCollapsedEllipsis.value = total > collapsedVisibleCount.value;
    return;
  }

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

  collapsedVisibleCount.value = fitCount;
  showCollapsedEllipsis.value = fitCount < total;
};

const scheduleRecalculateCollapsedHistory = () => {
  void nextTick(() => {
    recalculateCollapsedHistory();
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
  window.removeEventListener('resize', handleWindowResize);
});
</script>
