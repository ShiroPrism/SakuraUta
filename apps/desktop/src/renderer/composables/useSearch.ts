import { computed, ref, shallowRef, type Ref } from 'vue';
import {
  SEARCH_PAGE_DEFAULT_HITS,
  SEARCH_PAGE_MAX_HITS,
  type GroupedSearchResult,
  type SearchApiResponse,
  type SearchMediaFilter,
  type SearchMode,
  type SearchQueryMeta
} from '@shared/types/search.js';

import { t } from '../i18n/index.js';
import { apiClient, apiErrorMessage } from '../utils/apiClient.js';
import { appendResultGroups, countSearchHits } from '../utils/searchResultsPaging.js';

interface UseSearchOptions {
  isSearchLocked: Ref<boolean>;
  setError: (message: string) => void;
  clearError: () => void;
  persistUiSettings: () => void;
}

interface SearchHistoryEntry {
  word: string;
  mode: SearchMode;
}

/** v2：按模式保存；不读取旧的无模式 `string[]`（ADR-0054，无兼容层）。 */
const SEARCH_HISTORY_KEY = 'okashi:search-history:v2';

export function useSearch(options: UseSearchOptions) {
  const searchQuery = ref('');
  const searchMode = ref<SearchMode>('vocabulary');
  /** 媒体筛选：搜索条件的一部分，只在本次会话保留。 */
  const mediaFilter = ref<SearchMediaFilter>('all');
  /**
   * 用户键盘输入的原始字符串。输入框始终原样显示用户输入（不做日语 romaji→假名转换）：
   * 英语 `love / build` 与日语 `たべる` 都不会被改写；romaji 归一化只在主进程搜索链路里做。
   */
  const rawSearchInput = ref('');
  // 结果集只做整批替换，不做深层变更；用 shallowRef 避免数万条命中被深层代理。
  const results = shallowRef<GroupedSearchResult[]>([]);
  const isSearching = ref(false);
  const hasSearched = ref(false);
  const historyEntries = ref<SearchHistoryEntry[]>([]);
  const searchHistoryLimit = ref(10);
  // 「无结果的查询也进历史」开关：属于搜索行为本身，由本模块持有（持久化见 useUiPreferences）。
  const recordNoResultSearchHistory = ref(true);
  const queryMeta = ref<SearchQueryMeta | null>(null);
  const totalHits = ref(0);
  const totalGroups = ref(0);
  const nextCursor = ref<string | null>(null);
  const hasMore = ref(false);
  const revision = ref<number | null>(null);
  const isLoadingMore = ref(false);
  const loadMoreError = ref('');
  const loadedHitCount = computed(() => countSearchHits(results.value));
  /**
   * 请求世代：手动搜索、历史搜索、翻页、remote-delete 自动刷新共用。
   * 只有最后发起的请求可以写可见状态；迟到响应一律丢弃。
   */
  let searchGeneration = 0;

  const resetPagingState = () => {
    totalHits.value = 0;
    totalGroups.value = 0;
    nextCursor.value = null;
    hasMore.value = false;
    revision.value = null;
    isLoadingMore.value = false;
    loadMoreError.value = '';
  };

  /** 清空当前结果集并让在途请求失效；输入框与筛选保留。 */
  const clearSearchState = () => {
    searchGeneration += 1;
    isSearching.value = false;
    results.value = [];
    queryMeta.value = null;
    hasSearched.value = false;
    resetPagingState();
  };

  const applyPage = (payload: SearchApiResponse, append: boolean) => {
    results.value = append ? appendResultGroups(results.value, payload.results ?? []) : (payload.results ?? []);
    queryMeta.value = payload.query ?? null;
    totalHits.value = payload.page.totalHits;
    totalGroups.value = payload.page.totalGroups;
    nextCursor.value = payload.page.nextCursor;
    hasMore.value = payload.page.hasMore;
    revision.value = payload.page.revision;
  };

  /** 当前模式的词列表；保留可写 setter 供 App.vue 的异常恢复清空当前模式。 */
  const searchHistory = computed<string[]>({
    get: () => historyEntries.value.filter((entry) => entry.mode === searchMode.value).map((entry) => entry.word),
    set: (value) => {
      if (Array.isArray(value) && value.length === 0) {
        historyEntries.value = historyEntries.value.filter((entry) => entry.mode !== searchMode.value);
        persistSearchHistory();
      }
    }
  });

  const persistSearchHistory = () => {
    try {
      localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(historyEntries.value));
    } catch {
      // ignore storage write failure
    }
  };

  const clampSearchHistoryLimit = (value: number): number => {
    if (!Number.isFinite(value)) {
      return 10;
    }
    return Math.min(100, Math.max(1, Math.floor(value)));
  };

  /** 每个模式各自保留 limit 条；跨模式顺序不影响展示。 */
  const trimSearchHistoryToLimit = () => {
    const counts = new Map<SearchMode, number>();
    const next = historyEntries.value.filter((entry) => {
      const count = counts.get(entry.mode) ?? 0;
      if (count >= searchHistoryLimit.value) {
        return false;
      }
      counts.set(entry.mode, count + 1);
      return true;
    });
    historyEntries.value = next;
    persistSearchHistory();
  };

  const pushSearchHistory = (word: string, mode: SearchMode = searchMode.value) => {
    const normalized = word.trim();
    if (!normalized) {
      return;
    }
    const sameMode = historyEntries.value.filter((entry) => entry.mode === mode && entry.word !== normalized);
    const otherModes = historyEntries.value.filter((entry) => entry.mode !== mode);
    historyEntries.value = [
      { word: normalized, mode },
      ...sameMode.slice(0, Math.max(0, searchHistoryLimit.value - 1)),
      ...otherModes
    ];
    persistSearchHistory();
  };

  const clearSearchHistory = () => {
    historyEntries.value = historyEntries.value.filter((entry) => entry.mode !== searchMode.value);
    persistSearchHistory();
  };

  const removeSearchHistoryItem = (word: string) => {
    const normalized = word.trim();
    if (!normalized) {
      return;
    }

    const next = historyEntries.value.filter(
      (entry) => !(entry.mode === searchMode.value && entry.word === normalized)
    );
    if (next.length === historyEntries.value.length) {
      return;
    }

    historyEntries.value = next;
    persistSearchHistory();
  };

  const setDisplayedSearchQuery = (text: string) => {
    rawSearchInput.value = text;
    searchQuery.value = text;
  };

  const onSearchInput = (event: Event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) {
      return;
    }

    rawSearchInput.value = target.value;
    searchQuery.value = target.value;
  };

  const clearSearchQuery = () => {
    rawSearchInput.value = '';
    searchQuery.value = '';
  };

  const setSearchMode = async (mode: SearchMode): Promise<void> => {
    if (searchMode.value === mode || options.isSearchLocked.value) {
      return;
    }
    searchMode.value = mode;
    // 使在途请求失效；否则切换模式后旧响应会写进新模式的界面。
    clearSearchState();
    searchQuery.value = rawSearchInput.value;
    const word = rawSearchInput.value.trim();
    if (word) {
      await runSearch(word, 'auto');
    }
  };

  const setMediaFilter = async (filter: SearchMediaFilter): Promise<void> => {
    if (mediaFilter.value === filter || options.isSearchLocked.value) {
      return;
    }
    mediaFilter.value = filter;
    const word = rawSearchInput.value.trim();
    if (hasSearched.value && word) {
      searchQuery.value = rawSearchInput.value;
      // 旧结果与选中命中都属于旧筛选；先清掉，避免自动重搜期间右栏仍停在旧引用上。
      clearSearchState();
      await runSearch(word, 'auto');
      return;
    }
    if (hasSearched.value) {
      // 输入框已清空：旧结果属于旧筛选，不能继续留在新筛选下。
      clearSearchState();
    }
  };

  const runSearchFromHistory = async (word: string) => {
    if (options.isSearchLocked.value) {
      return;
    }
    setDisplayedSearchQuery(word);
    await handleSearch();
  };

  const applySearchHistoryLimit = () => {
    searchHistoryLimit.value = clampSearchHistoryLimit(searchHistoryLimit.value);
    trimSearchHistoryToLimit();
    options.persistUiSettings();
  };

  const loadSearchHistoryFromStorage = () => {
    try {
      const raw = localStorage.getItem(SEARCH_HISTORY_KEY);
      if (!raw) {
        return;
      }

      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) {
        return;
      }

      historyEntries.value = parsed
        .filter(
          (item): item is SearchHistoryEntry =>
            typeof item === 'object' &&
            item !== null &&
            typeof (item as SearchHistoryEntry).word === 'string' &&
            ((item as SearchHistoryEntry).mode === 'vocabulary' || (item as SearchHistoryEntry).mode === 'raw')
        )
        .map((item) => ({ word: item.word.trim(), mode: item.mode }))
        .filter((item) => item.word.length > 0);
      trimSearchHistoryToLimit();
    } catch {
      historyEntries.value = [];
    }
  };

  const runSearch = async (word: string, trigger: 'manual' | 'auto' | 'remote-delete'): Promise<void> => {
    const generation = ++searchGeneration;
    const isCurrent = () => generation === searchGeneration;

    isSearching.value = true;
    loadMoreError.value = '';
    options.clearError();
    hasSearched.value = true;

    try {
      const payload = await apiClient.search(word, searchMode.value, {
        limit: SEARCH_PAGE_DEFAULT_HITS,
        mediaFilter: mediaFilter.value
      });
      if (!isCurrent()) {
        return;
      }

      applyPage(payload, false);

      if (trigger === 'manual') {
        const normalizedWord = payload.query?.word ?? word;
        if (recordNoResultSearchHistory.value || results.value.length > 0) {
          pushSearchHistory(normalizedWord, searchMode.value);
        }
      }
      // 搜索不改写任何播放侧状态：播放队列由「入队播放」装载（ADR-0023）。
    } catch (searchError) {
      if (!isCurrent()) {
        return;
      }
      // 自动刷新失败必须保留旧结果，不能用“空结果”冒充刷新成功。
      options.setError(
        t('search.errors.searchFailed', { message: apiErrorMessage(searchError, t('search.errors.unknown')) })
      );
      if (trigger !== 'remote-delete') {
        results.value = [];
        queryMeta.value = null;
        resetPagingState();
      }
    } finally {
      if (isCurrent()) {
        isSearching.value = false;
      }
    }
  };

  /**
   * 翻页：只追加，不替换。请求世代与搜索共用；迟到的页响应丢弃。
   * 曲库版本变化时丢弃旧游标并回到第 1 页。
   */
  const loadMore = async (): Promise<void> => {
    if (
      options.isSearchLocked.value ||
      !hasSearched.value ||
      isSearching.value ||
      isLoadingMore.value ||
      !hasMore.value ||
      !nextCursor.value
    ) {
      return;
    }

    const word = (queryMeta.value?.word ?? searchQuery.value).trim();
    if (!word) {
      return;
    }

    const generation = searchGeneration;
    isLoadingMore.value = true;
    loadMoreError.value = '';

    try {
      const payload = await apiClient.search(word, searchMode.value, {
        cursor: nextCursor.value,
        limit: SEARCH_PAGE_DEFAULT_HITS,
        mediaFilter: mediaFilter.value
      });
      if (generation !== searchGeneration) {
        return;
      }

      if (revision.value !== null && payload.page.revision !== revision.value) {
        const firstPage = await apiClient.search(word, searchMode.value, {
          limit: SEARCH_PAGE_DEFAULT_HITS,
          mediaFilter: mediaFilter.value
        });
        if (generation !== searchGeneration) {
          return;
        }
        applyPage(firstPage, false);
        loadMoreError.value = t('search.errors.revisionReset');
        return;
      }

      applyPage(payload, true);
    } catch (searchError) {
      if (generation === searchGeneration) {
        loadMoreError.value = t('search.errors.loadMoreFailed', {
          message: apiErrorMessage(searchError, t('search.errors.unknown'))
        });
      }
    } finally {
      // 世代变了也必须复位：新查询不会清 `isLoadingMore`（`applyPage` 只管页元数据），
      // 少了这一步按钮会永远停在「加载中…」，本查询的「显示更多」再也发不出去。
      // 单飞守卫保证同一时刻只有一条翻页在飞，所以这里不会清掉别人的加载态。
      isLoadingMore.value = false;
    }
  };

  const handleSearch = async () => {
    if (options.isSearchLocked.value) {
      return;
    }

    // 两种模式都提交用户原文；romaji 归一化只在主进程按英语 / 日语判据执行。
    const word = rawSearchInput.value.trim();
    if (!word) {
      return;
    }

    searchQuery.value = word;
    await runSearch(word, 'manual');
  };

  /**
   * 在线歌单删除后的自动收敛（ADR-0042 2026-10-24 修订注记）：
   * 后端投影已删，搜索页必须重跑当前查询；不写搜索历史、不触碰播放队列。
   * 重取已加载前缀（≤ SEARCH_PAGE_MAX_HITS），超出则回到第 1 页；失败保留旧结果。
   */
  const refreshAfterRemoteDelete = async (): Promise<void> => {
    if (options.isSearchLocked.value || !hasSearched.value) {
      return;
    }
    const word = (queryMeta.value?.originalWord ?? searchQuery.value).trim();
    if (!word) {
      return;
    }

    const generation = ++searchGeneration;
    const isCurrent = () => generation === searchGeneration;
    const loaded = Math.max(SEARCH_PAGE_DEFAULT_HITS, loadedHitCount.value);
    isSearching.value = true;
    isLoadingMore.value = false;
    loadMoreError.value = '';
    options.clearError();

    try {
      const payload = await apiClient.search(word, searchMode.value, {
        limit: loaded <= SEARCH_PAGE_MAX_HITS ? loaded : SEARCH_PAGE_DEFAULT_HITS,
        mediaFilter: mediaFilter.value
      });
      if (!isCurrent()) {
        return;
      }
      applyPage(payload, false);
      if (loaded > SEARCH_PAGE_MAX_HITS) {
        loadMoreError.value = t('search.errors.remoteTrimReset');
      }
    } catch (searchError) {
      if (!isCurrent()) {
        return;
      }
      options.setError(
        t('search.errors.searchFailed', { message: apiErrorMessage(searchError, t('search.errors.unknown')) })
      );
    } finally {
      if (isCurrent()) {
        isSearching.value = false;
      }
    }
  };

  const pagerSnapshot = () => ({
    word: (queryMeta.value?.word ?? searchQuery.value).trim(),
    mode: searchMode.value,
    mediaFilter: mediaFilter.value,
    nextCursor: nextCursor.value,
    hasMore: hasMore.value,
    totalHits: totalHits.value,
    revision: revision.value
  });

  return {
    searchQuery,
    searchMode,
    mediaFilter,
    results,
    isSearching,
    hasSearched,
    searchHistory,
    searchHistoryLimit,
    recordNoResultSearchHistory,
    queryMeta,
    totalHits,
    totalGroups,
    nextCursor,
    hasMore,
    revision,
    isLoadingMore,
    loadMoreError,
    loadedHitCount,
    pagerSnapshot,
    loadMore,
    setSearchMode,
    setMediaFilter,
    onSearchInput,
    clearSearchQuery,
    handleSearch,
    refreshAfterRemoteDelete,
    clearSearchHistory,
    removeSearchHistoryItem,
    runSearchFromHistory,
    applySearchHistoryLimit,
    setDisplayedSearchQuery,
    loadSearchHistoryFromStorage,
    clampSearchHistoryLimit
  };
}
