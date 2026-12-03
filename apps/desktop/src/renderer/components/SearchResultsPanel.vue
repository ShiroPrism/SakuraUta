<template>
  <div
    v-if="error"
    class="rounded-[10px] border border-[var(--ok-danger)] bg-[var(--ok-surface-2)] px-3 py-[10px] text-[var(--ok-danger)]"
  >
    {{ error }}
  </div>

  <div
    ref="resultsScrollRef"
    class="ok-scroll min-h-0 flex-1 overflow-y-auto rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)] p-3"
    @scroll.passive="onResultsScroll"
  >
    <div
      v-if="showQueryDetail"
      class="mb-2 min-w-0 truncate px-1 text-[11px] leading-4 text-[var(--ok-text-muted)]"
      :title="queryDetailTitle"
    >
      <template v-if="queryInfo && queryInfo.originalWord !== queryInfo.displayBase">
        {{ queryInfo.originalWord }} →
      </template>
      <span class="text-[var(--ok-text-secondary)]">
        {{ t('search.queryDetailBase', { base: queryInfo?.displayBase ?? '' }) }}
      </span>
      <template v-if="queryInfo?.primaryToken?.reading"> · {{ queryInfo.primaryToken.reading }}</template>
      <template v-if="queryInfo?.primaryToken?.pos"> · {{ queryInfo.primaryToken.pos }}</template>
    </div>

    <div v-if="isSearching" class="px-[14px] py-6 text-center text-[var(--ok-text-muted)]">
      {{ t('search.searching') }}
    </div>

    <div
      v-else-if="results.length === 0 && hasSearched"
      class="flex flex-col items-center gap-2 px-[14px] py-6 text-center text-[var(--ok-text-muted)]"
    >
      <template v-if="mediaFilter !== 'all'">
        <span>
          {{
            t('search.emptyFiltered', {
              media: mediaFilter === 'video' ? t('common.mediaKind.video') : t('common.mediaKind.audio')
            })
          }}
        </span>
        <button
          class="cursor-pointer rounded-lg border border-[var(--ok-border)] bg-[var(--ok-surface-2)] px-3 py-1.5 text-xs text-[var(--ok-brand-text)] transition-colors hover:bg-[var(--ok-control-hover)]"
          @click="setMediaFilter('all')"
        >
          {{ t('search.emptyFilteredAllMedia') }}
        </button>
      </template>
      <template v-else-if="searchMode === 'vocabulary'">
        <span>{{ t('search.emptyVocabulary') }}</span>
        <button
          class="cursor-pointer rounded-lg border border-[var(--ok-border)] bg-[var(--ok-surface-2)] px-3 py-1.5 text-xs text-[var(--ok-brand-text)] transition-colors hover:bg-[var(--ok-control-hover)]"
          @click="setSearchMode('raw')"
        >
          {{ t('search.emptySwitchRaw') }}
        </button>
      </template>
      <span v-else>{{ t('search.emptyRaw') }}</span>
    </div>

    <div v-else-if="results.length === 0" class="px-[14px] py-6 text-center text-[var(--ok-text-muted)]">
      {{ t('search.emptyInitial') }}
    </div>

    <!--
      卡片本体（歌曲卡 + 命中行 + 「Anki」）由 `SongHitsCard` 提供，与全屏播放面板左栏的「播放队列」
      共用同一份 markup——"视觉一致"靠同一个组件保证，不靠两处保持同步（ADR-0024）。
      搜索页与面板的差异只有两处：点行 = 单句试听（这里），且行尾保留「入队播放」按钮。
    -->
    <ul v-else class="flex list-none flex-col gap-3">
      <SongHitsCard
        v-for="(song, songIndex) in results"
        :key="`${song.songId}-${songIndex}`"
        :song-id="song.songId"
        :title="song.displayTitle"
        :audio-source="song.audioSource"
        :hits="song.hits"
        :format-time="formatTime"
        :active-hit="activeHit"
        :on-hit-click="playHit"
        :on-play-song="onPlaySong"
        :open-anki-modal="openAnkiModal"
      >
        <template #hit-actions="{ hit }">
          <!--
            文案是「入队播放」而不是「全局播放」（ADR-0032）：这个按钮的真实动作是
            **装载播放队列 + 从这一句开始播放 + 打开学习面板**，「入队」把它说清楚了；
            「全局播放」作为**领域词**保留（它命名的是那条交叉边，不是按钮文字）。
            ⚠️ 不要把标签改成「查看分词」之类只描述落点的词 —— 它含起播，说"查看"会让人预期落空。
          -->
          <button
            class="m-1.5 inline-flex shrink-0 cursor-pointer items-center gap-1 self-center rounded-lg border border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)] px-2 py-1.5 text-[11px] font-medium text-[var(--ok-brand-text)] transition-colors hover:bg-[color-mix(in_srgb,var(--ok-brand)_18%,transparent)]"
            :title="t('search.enqueuePlayTitle')"
            @click.stop="playHitGlobally(hit)"
          >
            <ListMusic class="h-3.5 w-3.5" />
            {{ t('search.enqueuePlay') }}
          </button>
        </template>
      </SongHitsCard>
    </ul>

    <div v-if="!isSearching && hasMore" class="mt-3 flex flex-col items-center gap-1 px-[14px] py-2 text-center">
      <button
        class="cursor-pointer rounded-lg border border-[var(--ok-border)] bg-[var(--ok-surface-2)] px-3 py-1.5 text-xs text-[var(--ok-text-primary)] transition-colors hover:bg-[var(--ok-surface-3)] disabled:cursor-not-allowed disabled:opacity-60"
        :disabled="isLoadingMore"
        @click="loadMore"
      >
        {{ isLoadingMore ? t('common.loading') : t('search.showMore') }}
      </button>
      <span class="text-[11px] text-[var(--ok-text-muted)]">
        {{ t('search.visibleCount', { visible: visibleHitCount, total: totalHits }) }}
      </span>
      <span v-if="loadMoreError" class="text-[11px] text-[var(--ok-danger)]">{{ loadMoreError }}</span>
    </div>
    <p v-else-if="loadMoreError" class="mt-3 px-[14px] py-2 text-center text-[11px] text-[var(--ok-danger)]">
      {{ loadMoreError }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ListMusic } from '@lucide/vue';

const { t } = useI18n();
import SongHitsCard from './SongHitsCard.vue';
import { countSearchHits } from '../utils/searchResultsPaging.js';
import type {
  GroupedSearchResult,
  SearchHitItem as SearchHit,
  SearchMediaFilter,
  SearchMode
} from '@shared/types/search.js';
import type { AnkiModalTarget } from '@shared/types/anki.js';

interface QueryInfo {
  mode: SearchMode;
  primaryToken: {
    base: string;
    surface: string;
    reading?: string;
    pos?: string;
  } | null;
  displayBase: string;
  displayWord: string;
  originalWord: string;
  normalizedByWanakana: boolean;
}

interface Props {
  queryInfo: QueryInfo | null;
  searchMode: SearchMode;
  setSearchMode: (mode: SearchMode) => void | Promise<void>;
  mediaFilter: SearchMediaFilter;
  setMediaFilter: (filter: SearchMediaFilter) => void | Promise<void>;
  error: string;
  isSearching: boolean;
  hasSearched: boolean;
  results: GroupedSearchResult[];
  /** 后端返回的命中总数；用于「已显示 X / Y」。 */
  totalHits: number;
  /** 后端是否还有下一页。 */
  hasMore: boolean;
  isLoadingMore: boolean;
  loadMoreError: string;
  loadMore: () => void | Promise<void>;
  formatTime: (seconds: number) => string;
  /**
   * 点命中本体：选中它并**单句播放（试听）**这一句（ADR-0023）。
   * 只发生在搜索上下文里：不改全局播放状态、不打开面板。
   */
  playHit: (result: SearchHit) => void | Promise<void>;
  /**
   * 命中条目上的「入队播放」按钮（界面文案；领域词仍是「全局播放」）：装载播放队列、
   * 定位到这一句并开始播放，然后打开全屏学习面板。与 `playHit` 是两件事（按钮上带 `@click.stop`）。
   */
  playHitGlobally: (result: SearchHit) => void | Promise<void>;
  /**
   * 卡片标题行右侧的歌级播放按钮：**从 0 秒开始播整曲**（与 `playHit` 的试听一句、`playHitGlobally`
   * 的"从命中句起播"都不同）。
   *
   * ⚠️ 这是"从搜索进全局播放"的第二条路径（ADR-0025）：它会装载该次搜索的播放队列，但**不选中命中**、
   * **不打开全屏面板**。改动它之前先读那篇 ADR。
   */
  onPlaySong: (songId: string) => void | Promise<void>;
  openAnkiModal: (target: AnkiModalTarget) => void;
  /**
   * 当前**选中**命中的身份（= `hitContext.selectedHit` 的 `songId + time`），用于给那一行打上选中态。
   *
   * ⚠️ 0.34.0 之前这个 prop **从来没被传进来过**，于是搜索页左栏的命中行永远拿不到
   * `aria-current` / 高亮底 / `Volume2` 那枚非颜色线索 —— 而全屏面板的播放队列通过
   * `PlaybackQueueList` 一直在传。**这是搜索上下文与播放上下文共用 `SongHitsCard` 时漏掉的一份投影**：
   * 传的是「选中命中」的身份，不是播放进度（搜索页不得由 `currentPlayTime` 派生任何东西，ADR-0023）。
   * 只传 time 会让不同歌曲同一时间戳的命中一起高亮，因此必须带 songId。
   */
  activeHit: { songId: string; time: number } | null;
}

const props = defineProps<Props>();

const resultsScrollRef = ref<HTMLElement | null>(null);
const visibleHitCount = computed(() => countSearchHits(props.results));
const savedScrollTop = ref(0);

const onResultsScroll = () => {
  savedScrollTop.value = resultsScrollRef.value?.scrollTop ?? 0;
};

/**
 * 离开路由前捕获最终位置（此时 DOM 仍在文档里）。
 * 不能等 deactivated：KeepAlive 只对缓存根组件触发钩子，且 DOM 已移入隐藏容器时 scrollTop 已归零。
 */
const captureScrollTop = () => {
  savedScrollTop.value = resultsScrollRef.value?.scrollTop ?? savedScrollTop.value;
};

const restoreScrollTop = () => {
  const target = savedScrollTop.value;
  if (target <= 0) {
    return;
  }
  // 同步恢复优先，避免 KeepAlive 激活后先画顶部再跳回。
  const element = resultsScrollRef.value;
  if (element) {
    element.scrollTop = target;
    if (Math.abs(element.scrollTop - target) <= 1) {
      return;
    }
  }
  const delays = [0, 140, 380];
  const attempt = (index: number) => {
    const delay = delays[index];
    if (delay === undefined) {
      return;
    }
    window.setTimeout(() => {
      const current = resultsScrollRef.value;
      if (!current) {
        attempt(index + 1);
        return;
      }
      current.scrollTop = target;
      if (Math.abs(current.scrollTop - target) <= 1) {
        return;
      }
      attempt(index + 1);
    }, delay);
  };
  attempt(0);
};

defineExpose({ captureScrollTop, restoreScrollTop });

// 只在输入被归一化或词形发生变化时解释“为什么匹配到这个词典形”；
// 输入本来就是词典形（如 壊す → 壊す）时不再重复占一行。
const showQueryDetail = computed(() => {
  const info = props.queryInfo;
  if (!info || info.mode !== 'vocabulary' || !info.primaryToken) {
    return false;
  }
  return info.originalWord !== info.displayBase || info.displayWord !== info.displayBase || info.normalizedByWanakana;
});

const queryDetailTitle = computed(() => {
  const info = props.queryInfo;
  if (!info) {
    return '';
  }
  const parts = [t('search.queryDetailTooltip.base', { value: info.displayBase })];
  if (info.primaryToken?.reading) {
    parts.push(t('search.queryDetailTooltip.reading', { value: info.primaryToken.reading }));
  }
  if (info.primaryToken?.pos) {
    parts.push(t('search.queryDetailTooltip.pos', { value: info.primaryToken.pos }));
  }
  const conversion = info.originalWord !== info.displayBase ? `${info.originalWord} → ` : '';
  return `${conversion}${parts.join(' · ')}`;
});

// 新查询 / 切换模式后回到顶部：否则上一次结果列表的滚动位置会让首组
// （常见是在线歌单的 remote 组）落在视野外，看起来像没有集成在线数据。
// queryInfo 在视图激活的瞬间可能短暂为空；只有非空且 key 真正变化时才复位。
let lastQueryKey = '';
watch(
  () => `${props.searchMode}:${props.queryInfo?.originalWord ?? ''}`,
  (key) => {
    if (!props.queryInfo || key === lastQueryKey) {
      return;
    }
    lastQueryKey = key;
    savedScrollTop.value = 0;
    void nextTick(() => {
      if (resultsScrollRef.value) {
        resultsScrollRef.value.scrollTop = 0;
      }
    });
  }
);
</script>
