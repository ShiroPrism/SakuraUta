<template>
  <div class="flex h-full min-h-0 flex-col gap-3 p-4">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div class="flex items-center gap-2">
          <Select :model-value="scope" @update:model-value="onScopeChange">
            <SelectTrigger :aria-label="t('wordStats.scopeAria')">
              <component
                :is="scope === 'playlist' ? ListMusic : scope === 'media' ? AudioLines : Library"
                class="size-3.5 shrink-0 text-[var(--ok-text-muted)]"
                aria-hidden="true"
              />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="library">{{ t('wordStats.scopes.library') }}</SelectItem>
              <SelectItem value="playlist">{{ t('wordStats.scopes.playlist') }}</SelectItem>
              <SelectItem value="media">{{ t('wordStats.scopes.media') }}</SelectItem>
            </SelectContent>
          </Select>

          <Select :model-value="language" @update:model-value="onLanguageChange">
            <SelectTrigger :aria-label="t('wordStats.languageAria')">
              <Languages class="size-3.5 shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ja">{{ languageLabel('ja') }}</SelectItem>
              <SelectItem value="en">{{ languageLabel('en') }}</SelectItem>
              <SelectItem value="zh">{{ languageLabel('zh') }}</SelectItem>
              <SelectItem value="ko">{{ languageLabel('ko') }}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <span class="hidden h-4 w-px bg-[var(--ok-divider)] sm:inline-block" aria-hidden="true"></span>

        <div class="flex flex-wrap items-center gap-2">
          <Select :model-value="posFilter" @update:model-value="onPosFilterChange">
            <SelectTrigger :aria-label="t('wordStats.posFilterAria')">
              <Funnel class="size-3.5 shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem v-for="option in posFilterOptions" :key="option.value" :value="option.value">
                {{ option.label }}
              </SelectItem>
            </SelectContent>
          </Select>

          <WordStatsInitialPicker :model-value="initial" :language="language" @update:model-value="onInitialChange" />

          <Button
            variant="secondary"
            :aria-pressed="singleOnly"
            :title="singleOnly ? t('wordStats.singleOnlyDisableTitle') : t('wordStats.singleOnlyEnableTitle')"
            :class="
              singleOnly
                ? 'border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)] font-medium text-[var(--ok-brand-text)] hover:bg-[var(--ok-brand-subtle)]'
                : 'border-[var(--ok-border-strong)] font-normal'
            "
            @click="$emit('update-single-only', !singleOnly)"
          >
            <Check v-if="singleOnly" class="size-3.5" aria-hidden="true" />
            <ListFilter v-else class="size-3.5" aria-hidden="true" />
            {{ t('wordStats.singleOnly') }}
          </Button>
        </div>

        <span class="hidden h-4 w-px bg-[var(--ok-divider)] sm:inline-block" aria-hidden="true"></span>

        <Select :model-value="sort" @update:model-value="onSortChange">
          <SelectTrigger :aria-label="t('wordStats.sortAria')">
            <ArrowDownWideNarrow class="size-3.5 shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="songCount">{{ t('wordStats.sortOptions.songCount') }}</SelectItem>
            <SelectItem value="tokenCount">{{ t('wordStats.sortOptions.tokenCount') }}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div class="flex min-w-0 flex-wrap items-center justify-end gap-x-4 gap-y-1 text-xs text-[var(--ok-text-muted)]">
        <p v-if="scope === 'media'" class="max-w-[260px] min-w-0 truncate" :title="currentMediaTitle || undefined">
          {{ t('wordStats.currentMediaSummary', { title: currentMediaTitle || t('wordStats.unselectedMedia') }) }}
        </p>
        <p
          v-if="!isLoading && !loadError && !isRebuilding && (stats.length > 0 || totalWords > 0)"
          class="tabular-nums"
        >
          {{ t('wordStats.summaryMetrics', { songs: totalSongs, count: totalCount, words: totalWords }) }}
        </p>
        <p v-if="singleOnly && !isRebuilding" class="text-[var(--ok-text-secondary)]">
          {{ t('wordStats.singleOnlyBanner') }}
        </p>
      </div>
    </div>

    <div
      v-if="showCcCedictPosHint"
      class="flex items-start gap-2 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-3 py-2 text-xs text-[var(--ok-text-secondary)]"
      role="status"
    >
      <p class="min-w-0 leading-relaxed">
        {{ t('wordStats.ccCedictPosHint') }}
      </p>
    </div>

    <div
      class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]"
    >
      <div
        v-if="isRebuilding"
        class="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-sm text-[var(--ok-text-secondary)]"
      >
        <LoaderCircle class="size-4 animate-spin text-[var(--ok-text-muted)]" aria-hidden="true" />
        <p>{{ t('wordStats.rebuilding') }}</p>
      </div>

      <template v-else>
        <div
          role="table"
          class="flex min-h-0 flex-1 flex-col"
          :aria-label="t('wordStats.tableAria')"
          :aria-rowcount="Math.max(matchedWords, stats.length) + 1"
          :aria-colcount="columns.length"
        >
          <p class="sr-only">
            {{
              t('wordStats.tableCaption', {
                reading: showReadingColumn ? t('wordStats.captionReadingSegment') : '',
                romaji: showRomajiColumn ? t('wordStats.captionRomajiSegment') : ''
              })
            }}
          </p>

          <div
            role="row"
            class="grid h-9 shrink-0 items-center border-b border-[var(--ok-border)] bg-[var(--ok-surface-1)] px-[var(--ok-scrollbar-size)] text-xs font-medium text-[var(--ok-text-secondary)]"
            :style="{ gridTemplateColumns: gridTemplate }"
          >
            <div
              v-for="column in columns"
              :key="column.key"
              role="columnheader"
              class="min-w-0 truncate"
              :class="column.cellClass"
              :title="column.label"
            >
              {{ column.label }}
            </div>
          </div>

          <div ref="scrollRef" class="ok-scroll min-h-0 flex-1 overflow-y-auto" @scroll.passive="onScroll">
            <div v-if="isLoading" class="min-h-[264px]" role="status" aria-live="polite">
              <div
                v-for="(row, rowIndex) in SKELETON_ROWS"
                :key="rowIndex"
                role="row"
                class="grid h-11 items-center border-b border-[var(--ok-divider)]"
                :style="{ gridTemplateColumns: gridTemplate }"
              >
                <div
                  v-for="(column, columnIndex) in columns"
                  :key="column.key"
                  role="cell"
                  class="min-w-0"
                  :class="column.cellClass"
                >
                  <Skeleton class="h-3.5 rounded-sm" :style="{ width: skeletonWidths[columnIndex] ?? '4rem' }" />
                </div>
              </div>
              <span class="sr-only">{{ t('wordStats.loadingSrOnly') }}</span>
            </div>

            <div
              v-else-if="loadError"
              class="flex min-h-[264px] flex-col items-center justify-center gap-3 px-6 text-center"
            >
              <p class="max-w-[52ch] text-sm text-[var(--ok-danger)]">{{ loadError }}</p>
              <Button variant="outline" size="sm" @click="$emit('retry')">{{ t('wordStats.reload') }}</Button>
            </div>

            <div
              v-else-if="stats.length === 0"
              class="flex min-h-[264px] flex-col items-center justify-center gap-2 px-6 text-center"
            >
              <p class="text-sm text-[var(--ok-text-secondary)]">{{ emptyTitle }}</p>
              <p class="max-w-[46ch] text-xs text-[var(--ok-text-muted)]">{{ emptyHint }}</p>
            </div>

            <div v-else :style="{ height: `${virtualRange.totalHeight}px`, position: 'relative' }">
              <div :style="{ transform: `translateY(${virtualRange.offsetY}px)` }">
                <WordStatRow
                  v-for="row in visibleRows"
                  :key="`${row.rank}:${row.stat.word}`"
                  :rank="row.rank"
                  :stat="row.stat"
                  :grid-template="gridTemplate"
                  :show-reading="showReadingColumn"
                  :show-romaji="showRomajiColumn"
                  @select="$emit('select-word', $event)"
                  @detail="(rowStat, event) => $emit('open-detail', rowStat, event)"
                />
              </div>
            </div>
          </div>
        </div>

        <div
          class="flex h-9 shrink-0 items-center justify-between gap-3 border-t border-[var(--ok-border)] px-4 text-xs text-[var(--ok-text-muted)]"
          aria-live="polite"
        >
          <span class="tabular-nums">{{
            t('wordStats.footerCount', { shown: stats.length, total: matchedWords })
          }}</span>
          <div class="flex min-w-0 items-center gap-3">
            <span v-if="loadMoreError" class="min-w-0 truncate text-[var(--ok-danger)]" :title="loadMoreError">
              {{ loadMoreError }}
            </span>
            <Button v-if="loadMoreError" variant="outline" size="xs" @click="$emit('load-more')">
              {{ t('wordStats.retry') }}
            </Button>
            <span v-if="isLoadingMore" class="inline-flex items-center gap-2 tabular-nums">
              <LoaderCircle class="size-3.5 animate-spin" aria-hidden="true" />
              {{ t('wordStats.loadingMore') }}
            </span>
            <span v-else-if="!hasMore && stats.length > 0" class="tabular-nums">{{ t('wordStats.allShown') }}</span>
            <span v-else-if="hasMore && !loadError" class="tabular-nums">{{ t('wordStats.scrollToLoadMore') }}</span>
          </div>
        </div>
      </template>
    </div>

    <WordDetailPopup
      v-if="isWordDetailVisible"
      :selected-token="detailToken"
      :word-detail="wordDetail"
      :is-loading="isLoadingWordDetail"
      :position="wordDetailPosition"
      @close="$emit('close-detail')"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onActivated, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  ArrowDownWideNarrow,
  AudioLines,
  Check,
  Funnel,
  Languages,
  Library,
  ListFilter,
  ListMusic,
  LoaderCircle
} from '@lucide/vue';
import WordDetailPopup from '../components/WordDetailPopup.vue';
import WordStatRow from '../components/stats/WordStatRow.vue';
import WordStatsInitialPicker from '../components/stats/WordStatsInitialPicker.vue';
import { Button } from '../components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import Skeleton from '../components/ui/skeleton/Skeleton.vue';
import { useScrollRestore } from '../composables/useScrollRestore.js';
import { useTokenizerDictionaries } from '../composables/useTokenizerDictionaries.js';
import { languageLabel } from '../utils/displayLabels.js';
import { calculateWordStatsVirtualRange, shouldAutoLoadMore } from '../utils/wordStatsVirtual.js';
import type { WordStat } from '../types/ui.js';
import type { TokenDetail, WordDetailResponse } from '@shared/types/tokenization.js';
import type { WordStatsLanguage } from '@shared/types/wordStats.js';

interface Props {
  stats: WordStat[];
  language?: WordStatsLanguage;
  scope: string;
  posFilter: string;
  sort: string;
  initial?: string | null;
  singleOnly?: boolean;
  totalSongs: number;
  totalCount: number;
  totalWords: number;
  matchedWords: number;
  hasMore: boolean;
  isLoading: boolean;
  isLoadingMore: boolean;
  loadMoreError: string;
  loadError: string;
  /** 曲库重建进行中（ADR-0018）：此时 lyric_tokens 正在被重写，不展示统计以免误导 */
  isRebuilding: boolean;
  /** 当前媒体展示名（scope=media 时说明统计的是哪首歌）。 */
  currentMediaTitle: string;
  detailToken: TokenDetail | null;
  wordDetail: WordDetailResponse | null;
  isLoadingWordDetail: boolean;
  isWordDetailVisible: boolean;
  wordDetailPosition: { x: number; y: number };
}

const props = withDefaults(defineProps<Props>(), {
  language: 'ja',
  initial: null,
  singleOnly: false
});

const emit = defineEmits<{
  'update:scope': [value: string];
  'update:language': [value: string];
  'update:pos-filter': [value: string];
  'update:sort': [value: string];
  'update-initial': [value: string | null];
  'update-single-only': [value: boolean];
  'load-more': [];
  retry: [];
  'select-word': [word: string];
  'open-detail': [stat: WordStat, event: MouseEvent];
  'close-detail': [];
}>();

const { t } = useI18n();

const posFilterOptions = computed(() => [
  { value: 'content', label: t('wordStats.posOptions.content') },
  { value: 'noun', label: t('wordStats.posOptions.noun') },
  { value: 'verb', label: t('wordStats.posOptions.verb') },
  { value: 'adjective', label: t('wordStats.posOptions.adjective') },
  { value: 'adverb', label: t('wordStats.posOptions.adverb') },
  { value: 'all', label: t('wordStats.posOptions.all') }
]);

const tokenizerDictionaries = useTokenizerDictionaries();
const showReadingColumn = computed(() => props.language === 'ja' || props.language === 'zh');
const showRomajiColumn = computed(() => props.language === 'ja' || props.language === 'ko');
const showCcCedictPosHint = computed(
  () =>
    props.language === 'zh' &&
    props.posFilter !== 'all' &&
    tokenizerDictionaries.zhState.value.effective === 'cc-cedict'
);

interface ColumnDef {
  key: string;
  label: string;
  cellClass: string;
}

const columns = computed<ColumnDef[]>(() => [
  { key: 'rank', label: t('wordStats.columns.rank'), cellClass: 'pl-4 pr-2 text-left tabular-nums' },
  { key: 'word', label: t('wordStats.columns.word'), cellClass: 'px-2 text-left font-medium' },
  ...(showReadingColumn.value
    ? [
        {
          key: 'reading',
          label: props.language === 'zh' ? t('wordStats.columns.readingZh') : t('wordStats.columns.readingDefault'),
          cellClass: 'px-2 text-left'
        }
      ]
    : []),
  ...(showRomajiColumn.value
    ? [
        {
          key: 'romaji',
          label: props.language === 'ko' ? t('wordStats.columns.romajiKo') : t('wordStats.columns.romajiDefault'),
          cellClass: 'px-2 text-left'
        }
      ]
    : []),
  { key: 'pos', label: t('wordStats.columns.pos'), cellClass: 'px-2 text-left' },
  { key: 'songCount', label: t('wordStats.columns.songCount'), cellClass: 'px-2 text-left tabular-nums' },
  { key: 'tokenCount', label: t('wordStats.columns.tokenCount'), cellClass: 'px-2 text-left tabular-nums' },
  { key: 'percentage', label: t('wordStats.columns.percentage'), cellClass: 'px-2 text-left' },
  { key: 'action', label: t('wordStats.columns.action'), cellClass: 'px-2 text-center' }
]);

const gridTemplate = computed(() => {
  if (showReadingColumn.value && showRomajiColumn.value) {
    return '4.5rem minmax(0,1.6fr) minmax(0,1.15fr) minmax(0,1.15fr) minmax(6rem,0.9fr) 5rem 5rem 8.5rem 3.5rem';
  }
  if (showReadingColumn.value || showRomajiColumn.value) {
    return '4.5rem minmax(0,1.6fr) minmax(0,1.25fr) minmax(6rem,0.9fr) 5rem 5rem 8.5rem 3.5rem';
  }
  return '4.5rem minmax(0,1.8fr) minmax(6rem,0.9fr) 5rem 5rem 8.5rem 3.5rem';
});

const SKELETON_ROWS = 6;
const skeletonWidths = computed(() => [
  '1.5rem',
  '6.5rem',
  ...(showReadingColumn.value ? ['4rem'] : []),
  ...(showRomajiColumn.value ? ['5rem'] : []),
  '4rem',
  '2.5rem',
  '2.5rem',
  '6.5rem',
  '1.75rem'
]);

const LOAD_MORE_THRESHOLD_PX = 320;
const scrollRef = ref<HTMLElement | null>(null);
const scrollTop = ref(0);
const viewportHeight = ref(0);
useScrollRestore(scrollRef);

const virtualRange = computed(() =>
  calculateWordStatsVirtualRange({
    scrollTop: scrollTop.value,
    viewportHeight: viewportHeight.value,
    totalRows: props.stats.length
  })
);

const visibleRows = computed(() => {
  const start = virtualRange.value.start;
  return props.stats.slice(start, virtualRange.value.end).map((stat, index) => ({
    stat,
    rank: start + index + 1
  }));
});

const syncScrollMetrics = (): void => {
  const element = scrollRef.value;
  if (!element) {
    return;
  }
  scrollTop.value = element.scrollTop;
  viewportHeight.value = element.clientHeight;
};

const tryLoadMore = (): void => {
  if (
    !shouldAutoLoadMore({
      isLoading: props.isLoading,
      isLoadingMore: props.isLoadingMore,
      loadMoreError: props.loadMoreError,
      hasMore: props.hasMore,
      rowCount: props.stats.length,
      distanceToBottom: virtualRange.value.distanceToBottom,
      threshold: LOAD_MORE_THRESHOLD_PX
    })
  ) {
    return;
  }
  emit('load-more');
};

const onScroll = (): void => {
  syncScrollMetrics();
  tryLoadMore();
};

let resizeObserver: ResizeObserver | null = null;
watch(
  scrollRef,
  (element) => {
    resizeObserver?.disconnect();
    resizeObserver = null;
    if (!element) {
      return;
    }
    syncScrollMetrics();
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        syncScrollMetrics();
        tryLoadMore();
      });
      resizeObserver.observe(element);
    }
  },
  { immediate: true }
);

watch(
  () => props.stats.length,
  async () => {
    await nextTick();
    syncScrollMetrics();
    tryLoadMore();
  }
);

watch(
  () => [props.language, props.scope, props.posFilter, props.sort, props.initial, props.singleOnly],
  async () => {
    await nextTick();
    if (scrollRef.value) {
      scrollRef.value.scrollTop = 0;
    }
    scrollTop.value = 0;
    syncScrollMetrics();
  }
);

onMounted(() => {
  void tokenizerDictionaries.load({ silent: true });
});

onActivated(async () => {
  void tokenizerDictionaries.load({ silent: true });
  await nextTick();
  syncScrollMetrics();
  tryLoadMore();
});

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  resizeObserver = null;
});

const emptyTitle = computed(() => {
  if (props.scope === 'playlist') {
    return t('wordStats.empty.playlistTitle');
  }
  if (props.scope === 'media') {
    return props.currentMediaTitle
      ? t('wordStats.empty.mediaNoLyricsTitle')
      : t('wordStats.empty.mediaUnselectedTitle');
  }
  return t('wordStats.empty.libraryTitle');
});

const emptyHint = computed(() => {
  if (props.scope === 'playlist') {
    return t('wordStats.empty.playlistHint');
  }
  if (props.scope === 'media') {
    return props.currentMediaTitle ? t('wordStats.empty.mediaNoLyricsHint') : t('wordStats.empty.mediaUnselectedHint');
  }
  if (props.initial) {
    return t('wordStats.empty.libraryInitialHint');
  }
  return t('wordStats.empty.libraryDefaultHint');
});

const onScopeChange = (value: unknown): void => {
  emit('update:scope', String(value));
};

const onLanguageChange = (value: unknown): void => {
  emit('update:language', String(value));
};

const onPosFilterChange = (value: unknown): void => {
  emit('update:pos-filter', String(value));
};

const onSortChange = (value: unknown): void => {
  emit('update:sort', String(value));
};

const onInitialChange = (value: string | null): void => {
  emit('update-initial', value);
};
</script>
