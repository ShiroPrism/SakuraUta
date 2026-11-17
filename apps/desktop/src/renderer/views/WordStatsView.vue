<template>
  <div class="flex h-full flex-col p-4">
    <div class="flex min-h-0 flex-1 flex-col gap-4">
      <!-- 工具条：统计范围 / 词性筛选 + 总量摘要 -->
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-wrap items-center gap-2">
          <Select :model-value="language" @update:model-value="onLanguageChange">
            <SelectTrigger aria-label="统计语言">
              <Languages class="size-3.5 shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ja">日语</SelectItem>
              <SelectItem value="en">英语</SelectItem>
            </SelectContent>
          </Select>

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

        <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--ok-text-muted)]">
          <p v-if="scope === 'media'" class="min-w-0 truncate" :title="currentMediaTitle || undefined">
            当前歌曲：{{ currentMediaTitle || '未选择' }}
          </p>
          <p v-if="!isLoading && !loadError && !isRebuilding && stats.length > 0" class="tabular-nums">
            {{ totalSongs }} 首歌 · {{ totalCount }} 次 · {{ totalWords }} 个词
          </p>
        </div>
      </div>

      <!-- 数据区：单一滚动容器，表头在其内部吸附 -->
      <div
        ref="scrollRef"
        class="ok-scroll min-h-0 flex-1 overflow-y-auto rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]"
        @scroll.passive="onScroll"
      >
        <div
          v-if="isRebuilding"
          class="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-sm text-[var(--ok-text-secondary)]"
        >
          <LoaderCircle class="size-4 animate-spin text-[var(--ok-text-muted)]" aria-hidden="true" />
          <p>曲库正在重建索引，词频统计将在完成后自动更新</p>
        </div>

        <template v-else-if="isLoading || stats.length > 0">
          <table class="w-full text-left text-sm">
            <caption class="sr-only">
              按词典形聚合的歌词用词统计，含{{
                language === 'ja' ? '读音、' : ''
              }}词性、歌曲数、次数与占比
            </caption>
            <thead>
              <tr>
                <th
                  v-for="column in COLUMNS"
                  :key="column.key"
                  scope="col"
                  class="sticky top-0 z-20 bg-[var(--ok-surface-1)] py-2.5 pr-4 text-xs font-medium text-[var(--ok-text-secondary)]"
                  :class="[column.class, headerElevationClass]"
                >
                  {{ column.label }}
                </th>
              </tr>
            </thead>

            <!-- 首屏加载：骨架，列结构与真实行一致 -->
            <tbody v-if="isLoading" class="text-[var(--ok-text-primary)]" role="status" aria-live="polite">
              <tr v-for="(row, rowIndex) in SKELETON_ROWS" :key="rowIndex">
                <td
                  v-for="(width, cellIndex) in row"
                  :key="cellIndex"
                  class="py-2.5 pr-4"
                  :class="COLUMNS[cellIndex].class"
                >
                  <Skeleton class="h-3.5 rounded-sm" :style="{ width }" />
                </td>
              </tr>
              <tr>
                <td :colspan="COLUMNS.length" class="sr-only">正在加载词频统计</td>
              </tr>
            </tbody>

            <tbody v-else class="text-[var(--ok-text-primary)]">
              <WordStatRow
                v-for="(stat, index) in stats"
                :key="stat.word"
                :rank="index + 1"
                :stat="stat"
                :show-reading="language === 'ja'"
                :show-romaji="language === 'ja'"
                @select="$emit('select-word', $event)"
                @detail="(rowStat, event) => $emit('open-detail', rowStat, event)"
              />
            </tbody>
          </table>

          <!-- 触底自动翻页的尾部状态：加载中 / 已到底 -->
          <div
            v-if="!isLoading"
            class="flex items-center justify-center px-4 pt-3 pb-4 text-xs text-[var(--ok-text-muted)]"
          >
            <span v-if="loadMoreError" class="text-[var(--ok-danger)]">{{ loadMoreError }}</span>
            <span v-if="isLoadingMore" class="inline-flex items-center gap-2 tabular-nums">
              <LoaderCircle class="size-3.5 animate-spin" aria-hidden="true" />
              正在加载更多单词…
            </span>
            <span v-else-if="remainingCount === 0" class="tabular-nums">已显示全部 {{ stats.length }} 个单词</span>
          </div>
        </template>

        <div v-else-if="loadError" class="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
          <p class="text-sm text-[var(--ok-danger)]">{{ loadError }}</p>
          <button
            type="button"
            class="h-8 cursor-pointer rounded-lg border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-3 text-sm text-[var(--ok-text-primary)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-3)]"
            @click="$emit('retry')"
          >
            重新加载
          </button>
        </div>

        <div v-else class="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
          <p class="text-sm text-[var(--ok-text-secondary)]">{{ emptyTitle }}</p>
          <p class="max-w-[46ch] text-xs text-[var(--ok-text-muted)]">{{ emptyHint }}</p>
        </div>
      </div>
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
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { ArrowDownWideNarrow, AudioLines, Funnel, Languages, Library, ListMusic, LoaderCircle } from '@lucide/vue';
import WordDetailPopup from '../components/WordDetailPopup.vue';
import WordStatRow from '../components/stats/WordStatRow.vue';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import Skeleton from '../components/ui/skeleton/Skeleton.vue';
import { useScrollRestore } from '../composables/useScrollRestore.js';
import type { WordStat } from '../types/ui.js';
import type { TokenDetail, WordDetailResponse } from '@shared/types/tokenization.js';
import type { WordStatsLanguage } from '@shared/types/wordStats.js';

interface Props {
  stats: WordStat[];
  language?: WordStatsLanguage;
  scope: string;
  posFilter: string;
  sort: string;
  totalSongs: number;
  totalCount: number;
  totalWords: number;
  remainingCount: number;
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
  language: 'ja'
});

const emit = defineEmits<{
  'update:scope': [value: string];
  'update:language': [value: string];
  'update:pos-filter': [value: string];
  'update:sort': [value: string];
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

interface ColumnDef {
  key: string;
  label: string;
  class?: string;
}

const COLUMNS = computed<ColumnDef[]>(() => [
  { key: 'rank', label: '#', class: 'w-14 pl-4' },
  { key: 'word', label: '单词' },
  ...(props.language === 'ja'
    ? [
        { key: 'reading', label: '平假名' },
        { key: 'romaji', label: '罗马音' }
      ]
    : []),
  { key: 'pos', label: '词性' },
  { key: 'songCount', label: '歌曲数', class: 'tabular-nums' },
  { key: 'count', label: '次数', class: 'tabular-nums' },
  { key: 'percentage', label: '占比' },
  { key: 'action', label: '搜词', class: 'text-center' }
]);

/** 骨架行宽按列给出，避免加载态看起来像一堆等长灰条 */
const SKELETON_ROWS = computed<string[][]>(() =>
  props.language === 'ja'
    ? [
        ['2rem', '6.5rem', '4rem', '5rem', '4rem', '2.5rem', '2.5rem', '6.5rem', '1.75rem'],
        ['2rem', '5rem', '3.5rem', '6.5rem', '4rem', '3rem', '2.5rem', '5.5rem', '1.75rem'],
        ['2rem', '7.5rem', '4.5rem', '4rem', '4rem', '2.5rem', '2.5rem', '5rem', '1.75rem'],
        ['2rem', '5.5rem', '3rem', '7rem', '4rem', '2.75rem', '2.5rem', '6rem', '1.75rem'],
        ['2rem', '6rem', '4.25rem', '4.5rem', '4rem', '3.25rem', '2.5rem', '5.25rem', '1.75rem'],
        ['2rem', '4.5rem', '3.75rem', '5.5rem', '4rem', '2.5rem', '2.5rem', '6.75rem', '1.75rem']
      ]
    : [
        ['2rem', '6.5rem', '4rem', '2.5rem', '2.5rem', '6.5rem', '1.75rem'],
        ['2rem', '5rem', '4rem', '3rem', '2.5rem', '5.5rem', '1.75rem'],
        ['2rem', '7.5rem', '4rem', '2.5rem', '2.5rem', '5rem', '1.75rem'],
        ['2rem', '5.5rem', '4rem', '2.75rem', '2.5rem', '6rem', '1.75rem'],
        ['2rem', '6rem', '4rem', '3.25rem', '2.5rem', '5.25rem', '1.75rem'],
        ['2rem', '4.5rem', '4rem', '2.5rem', '2.5rem', '6.75rem', '1.75rem']
      ]
);

// ── 触底自动加载 ──────────────────────────────────────────────────────────────
// 数据层按页取（首屏 200，之后用 offset 追加）；这里只负责在接近底部时请求下一页。
// 阈值取一屏内的高度，让翻页发生在用户看到底部之前。
const LOAD_MORE_THRESHOLD_PX = 320;

const scrollRef = ref<HTMLElement | null>(null);
useScrollRestore(scrollRef);
/** 表头是否压住了内容：只在需要时才加投影，静止时保持平面 */
const isScrolled = ref(false);
let scrollFrame = 0;

const headerElevationClass = computed(() =>
  isScrolled.value
    ? 'shadow-[0_8px_16px_-12px_rgba(0,0,0,0.75),inset_0_-1px_0_var(--ok-border)]'
    : 'shadow-[inset_0_-1px_0_var(--ok-border)]'
);

const canAutoLoad = (): boolean =>
  !props.isLoading && !props.isRebuilding && props.remainingCount > 0 && props.stats.length > 0;

/** 滚动路径：接近底部（一屏内）就揭示下一页，翻页发生在用户看到底部之前。 */
const tryLoadMore = (): void => {
  if (props.isLoadingMore || !canAutoLoad()) {
    return;
  }

  const element = scrollRef.value;
  if (!element) {
    return;
  }

  const distanceToBottom = element.scrollHeight - element.scrollTop - element.clientHeight;
  if (distanceToBottom > LOAD_MORE_THRESHOLD_PX) {
    return;
  }

  emit('load-more');
};

/**
 * 补齐路径：只有「内容不足一屏、根本没有滚动条」时才主动补页——否则用户在列表中途
 * 切换筛选、滚动位置尚未归零，旧位置会被误判成"接近底部"而多揭示一页。
 */
const fillViewportIfNeeded = (): void => {
  if (props.isLoadingMore || !canAutoLoad()) {
    return;
  }

  const element = scrollRef.value;
  if (!element || element.scrollHeight > element.clientHeight + 1) {
    return;
  }

  emit('load-more');
};

const syncScrollState = (): void => {
  const element = scrollRef.value;
  isScrolled.value = Boolean(element && element.scrollTop > 0);
};

const onScroll = (): void => {
  syncScrollState();
  if (scrollFrame !== 0) {
    return;
  }
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = 0;
    tryLoadMore();
  });
};

// 追加一页后解除加载态；内容仍不足一屏时继续补齐（否则滑不动，永远触发不了下一次）
watch(
  () => [props.remainingCount, props.stats.length],
  async () => {
    await nextTick();
    syncScrollState();
    fillViewportIfNeeded();
  }
);

// 数据源变化（范围 / 词性 / 曲库版本带来的总量变化）→ 回到顶部重新看榜
watch(
  () => [
    props.language,
    props.scope,
    props.posFilter,
    props.sort,
    props.totalSongs,
    props.totalWords,
    props.totalCount
  ],
  async () => {
    await nextTick();
    if (scrollRef.value) {
      scrollRef.value.scrollTop = 0;
    }
    syncScrollState();
    fillViewportIfNeeded();
  }
);

// 首次有数据（容器从空态/骨架切到表格）时做一次容量检查
watch(scrollRef, async (element) => {
  if (!element) {
    return;
  }
  await nextTick();
  syncScrollState();
  fillViewportIfNeeded();
});

onBeforeUnmount(() => {
  if (scrollFrame !== 0) {
    cancelAnimationFrame(scrollFrame);
    scrollFrame = 0;
  }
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
</script>
