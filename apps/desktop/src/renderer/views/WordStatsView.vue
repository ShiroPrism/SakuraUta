<template>
  <div class="flex h-full min-h-0 flex-col gap-3 p-4">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div class="flex items-center gap-2">
          <Select :model-value="scope" @update:model-value="onScopeChange">
            <SelectTrigger aria-label="统计范围">
              <component
                :is="scope === 'playlist' ? ListMusic : scope === 'media' ? AudioLines : Library"
                class="size-3.5 shrink-0 text-[var(--ok-text-muted)]"
                aria-hidden="true"
              />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="library">整个曲库</SelectItem>
              <SelectItem value="playlist">当前播放队列</SelectItem>
              <SelectItem value="media">当前歌曲</SelectItem>
            </SelectContent>
          </Select>

          <Select :model-value="language" @update:model-value="onLanguageChange">
            <SelectTrigger aria-label="统计语言">
              <Languages class="size-3.5 shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ja">日语</SelectItem>
              <SelectItem value="en">英语</SelectItem>
              <SelectItem value="zh">中文</SelectItem>
              <SelectItem value="ko">韩语</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <span class="hidden h-4 w-px bg-[var(--ok-divider)] sm:inline-block" aria-hidden="true"></span>

        <div class="flex flex-wrap items-center gap-2">
          <Select :model-value="posFilter" @update:model-value="onPosFilterChange">
            <SelectTrigger aria-label="词性筛选">
              <Funnel class="size-3.5 shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem v-for="option in POS_FILTER_OPTIONS" :key="option.value" :value="option.value">
                {{ option.label }}
              </SelectItem>
            </SelectContent>
          </Select>

          <WordStatsInitialPicker :model-value="initial" :language="language" @update:model-value="onInitialChange" />

          <Button
            variant="secondary"
            :aria-pressed="singleOnly"
            :title="singleOnly ? '取消只出现一次筛选' : '只显示出现 1 次的词'"
            :class="
              singleOnly
                ? 'border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)] font-medium text-[var(--ok-brand-text)] hover:bg-[var(--ok-brand-subtle)]'
                : 'border-[var(--ok-border-strong)] font-normal'
            "
            @click="$emit('update-single-only', !singleOnly)"
          >
            <Check v-if="singleOnly" class="size-3.5" aria-hidden="true" />
            <ListFilter v-else class="size-3.5" aria-hidden="true" />
            只出现一次
          </Button>
        </div>

        <span class="hidden h-4 w-px bg-[var(--ok-divider)] sm:inline-block" aria-hidden="true"></span>

        <Select :model-value="sort" @update:model-value="onSortChange">
          <SelectTrigger aria-label="统计排序">
            <ArrowDownWideNarrow class="size-3.5 shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="songCount">按歌曲数</SelectItem>
            <SelectItem value="tokenCount">按次数</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div class="flex min-w-0 flex-wrap items-center justify-end gap-x-4 gap-y-1 text-xs text-[var(--ok-text-muted)]">
        <p v-if="scope === 'media'" class="max-w-[260px] min-w-0 truncate" :title="currentMediaTitle || undefined">
          当前歌曲：{{ currentMediaTitle || '未选择' }}
        </p>
        <p
          v-if="!isLoading && !loadError && !isRebuilding && (stats.length > 0 || totalWords > 0)"
          class="tabular-nums"
        >
          {{ totalSongs }} 首歌 · {{ totalCount }} 次 · {{ totalWords }} 个词
        </p>
        <p v-if="singleOnly && !isRebuilding" class="text-[var(--ok-text-secondary)]">仅显示出现 1 次的词</p>
      </div>
    </div>

    <div
      v-if="showCcCedictPosHint"
      class="flex items-start gap-2 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-3 py-2 text-xs text-[var(--ok-text-secondary)]"
      role="status"
    >
      <p class="min-w-0 leading-relaxed">
        当前中文分词词典为 CC-CEDICT（不含词性与拼音），按词性筛选可能为空；可在「设置 → 分词词典」切换为 Jieba
        并重建索引。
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
        <p>曲库正在重建索引，词频统计将在完成后自动更新</p>
      </div>

      <template v-else>
        <div
          role="table"
          class="flex min-h-0 flex-1 flex-col"
          aria-label="按词典形聚合的歌词用词统计"
          :aria-rowcount="Math.max(matchedWords, stats.length) + 1"
          :aria-colcount="columns.length"
        >
          <p class="sr-only">
            词频统计，含{{ showReadingColumn ? '读音、' : ''
            }}{{ showRomajiColumn ? '罗马音、' : '' }}词性、歌曲数、次数与占比。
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
              <span class="sr-only">正在加载词频统计</span>
            </div>

            <div
              v-else-if="loadError"
              class="flex min-h-[264px] flex-col items-center justify-center gap-3 px-6 text-center"
            >
              <p class="max-w-[52ch] text-sm text-[var(--ok-danger)]">{{ loadError }}</p>
              <Button variant="outline" size="sm" @click="$emit('retry')">重新加载</Button>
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
          <span class="tabular-nums">已显示 {{ stats.length }} / {{ matchedWords }}</span>
          <div class="flex min-w-0 items-center gap-3">
            <span v-if="loadMoreError" class="min-w-0 truncate text-[var(--ok-danger)]" :title="loadMoreError">
              {{ loadMoreError }}
            </span>
            <Button v-if="loadMoreError" variant="outline" size="xs" @click="$emit('load-more')"> 重试 </Button>
            <span v-if="isLoadingMore" class="inline-flex items-center gap-2 tabular-nums">
              <LoaderCircle class="size-3.5 animate-spin" aria-hidden="true" />
              正在加载更多单词…
            </span>
            <span v-else-if="!hasMore && stats.length > 0" class="tabular-nums">已全部显示</span>
            <span v-else-if="hasMore && !loadError" class="tabular-nums">滚动到底部自动加载</span>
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

const POS_FILTER_OPTIONS = [
  { value: 'content', label: '实词' },
  { value: 'noun', label: '名词' },
  { value: 'verb', label: '动词' },
  { value: 'adjective', label: '形容词' },
  { value: 'adverb', label: '副词' },
  { value: 'all', label: '全部' }
] as const;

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
  { key: 'rank', label: '#', cellClass: 'pl-4 pr-2 text-left tabular-nums' },
  { key: 'word', label: '单词', cellClass: 'px-2 text-left font-medium' },
  ...(showReadingColumn.value
    ? [{ key: 'reading', label: props.language === 'zh' ? '拼音' : '平假名', cellClass: 'px-2 text-left' }]
    : []),
  ...(showRomajiColumn.value
    ? [{ key: 'romaji', label: props.language === 'ko' ? '罗马字' : '罗马音', cellClass: 'px-2 text-left' }]
    : []),
  { key: 'pos', label: '词性', cellClass: 'px-2 text-left' },
  { key: 'songCount', label: '歌曲数', cellClass: 'px-2 text-left tabular-nums' },
  { key: 'tokenCount', label: '次数', cellClass: 'px-2 text-left tabular-nums' },
  { key: 'percentage', label: '占比', cellClass: 'px-2 text-left' },
  { key: 'action', label: '搜词', cellClass: 'px-2 text-center' }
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
    return '当前播放队列还没有可统计的内容';
  }
  if (props.scope === 'media') {
    return props.currentMediaTitle ? '当前歌曲没有可统计的歌词' : '还没有当前歌曲';
  }
  return '这个口径下没有可统计的歌词词条';
});

const emptyHint = computed(() => {
  if (props.scope === 'playlist') {
    return '先搜索并播放一首歌，再回到这里查看它的用词。';
  }
  if (props.scope === 'media') {
    return props.currentMediaTitle
      ? '这首歌可能没有歌词，或歌词尚未完成分词；请确认曲库已索引并完成重建。'
      : '先通过搜索、曲库或播放队列播放一首歌，再回来查看当前歌曲的用词。';
  }
  if (props.initial) {
    return '换个首字或词性筛选试试。';
  }
  return '换个词性筛选试试；若整库为空，确认曲库已经完成索引。';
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
