import { ref, type Ref } from 'vue';
import { isJapanese, toKana } from 'wanakana';
import type { GroupedSearchResult, SearchQueryMeta } from '@shared/types/search.js';

import { apiClient } from '../utils/apiClient.js';

interface UseSearchOptions {
  isSearchLocked: Ref<boolean>;
  setError: (message: string) => void;
  clearError: () => void;
  persistUiSettings: () => void;
}

const SEARCH_HISTORY_KEY = 'okashi:search-history';

export function useSearch(options: UseSearchOptions) {
  const searchQuery = ref('');
  const results = ref<GroupedSearchResult[]>([]);
  const isSearching = ref(false);
  const hasSearched = ref(false);
  const searchHistory = ref<string[]>([]);
  const searchHistoryLimit = ref(10);
  // 「无结果的查询也进历史」开关：属于搜索行为本身，由本模块持有（持久化见 useUiPreferences）。
  const recordNoResultSearchHistory = ref(true);
  const queryMeta = ref<SearchQueryMeta | null>(null);
  /**
   * 请求世代：手动搜索、历史搜索与 remote-delete 自动刷新共用。
   * 只有最后发起的请求可以写可见状态；迟到响应一律丢弃。
   */
  let searchGeneration = 0;

  const normalizeSearchInputForDisplay = (text: string) => {
    if (!text) {
      return text;
    }

    return isJapanese(text) ? text : toKana(text, { IMEMode: true });
  };

  const setDisplayedSearchQuery = (text: string) => {
    searchQuery.value = normalizeSearchInputForDisplay(text);
  };

  const onSearchInput = (event: Event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) {
      return;
    }

    setDisplayedSearchQuery(target.value);
  };

  const clearSearchQuery = () => {
    searchQuery.value = '';
  };

  const persistSearchHistory = (items: string[]) => {
    try {
      localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(items));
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

  const trimSearchHistoryToLimit = () => {
    const next = searchHistory.value.slice(0, searchHistoryLimit.value);
    searchHistory.value = next;
    persistSearchHistory(next);
  };

  const pushSearchHistory = (word: string) => {
    const normalized = word.trim();
    if (!normalized) {
      return;
    }
    const next = [normalized, ...searchHistory.value.filter((item) => item !== normalized)].slice(
      0,
      searchHistoryLimit.value
    );
    searchHistory.value = next;
    persistSearchHistory(next);
  };

  const clearSearchHistory = () => {
    searchHistory.value = [];
    persistSearchHistory([]);
  };

  const removeSearchHistoryItem = (word: string) => {
    const normalized = word.trim();
    if (!normalized) {
      return;
    }

    const next = searchHistory.value.filter((item) => item !== normalized);
    if (next.length === searchHistory.value.length) {
      return;
    }

    searchHistory.value = next;
    persistSearchHistory(next);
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

      searchHistory.value = parsed
        .map((item) => (typeof item === 'string' ? item.trim() : ''))
        .filter((item) => item.length > 0)
        .slice(0, searchHistoryLimit.value);
    } catch {
      searchHistory.value = [];
    }
  };

  const runSearch = async (word: string, trigger: 'manual' | 'remote-delete'): Promise<void> => {
    const generation = ++searchGeneration;
    const isCurrent = () => generation === searchGeneration;

    isSearching.value = true;
    options.clearError();
    hasSearched.value = true;

    try {
      const payload = await apiClient.search(word);
      if (!isCurrent()) {
        return;
      }

      results.value = payload.results ?? [];
      queryMeta.value = payload.query ?? null;

      if (trigger === 'manual') {
        const normalizedWord = payload.query?.word ?? word;
        if (recordNoResultSearchHistory.value || results.value.length > 0) {
          pushSearchHistory(normalizedWord);
        }
      }
      // 搜索不改写任何播放侧状态：播放队列由「入队播放」装载（ADR-0023）。
    } catch (searchError) {
      if (!isCurrent()) {
        return;
      }
      // 自动刷新失败必须保留旧结果，不能用“空结果”冒充刷新成功。
      options.setError(`搜索失败: ${searchError instanceof Error ? searchError.message : '未知错误'}`);
      if (trigger === 'manual') {
        results.value = [];
        queryMeta.value = null;
      }
    } finally {
      if (isCurrent()) {
        isSearching.value = false;
      }
    }
  };

  const handleSearch = async () => {
    if (options.isSearchLocked.value) {
      return;
    }

    if (!searchQuery.value.trim()) {
      return;
    }

    await runSearch(searchQuery.value, 'manual');
  };

  /**
   * 在线歌单删除后的自动收敛（ADR-0042 2026-10-24 修订注记）：
   * 后端投影已删，搜索页必须重跑当前查询；不写搜索历史、不触碰播放队列。
   * 失败时保留旧结果，交由既有错误条提示。
   */
  const refreshAfterRemoteDelete = async (): Promise<void> => {
    if (options.isSearchLocked.value || !hasSearched.value) {
      return;
    }
    const word = (queryMeta.value?.originalWord ?? searchQuery.value).trim();
    if (!word) {
      return;
    }
    await runSearch(word, 'remote-delete');
  };

  return {
    searchQuery,
    results,
    isSearching,
    hasSearched,
    searchHistory,
    searchHistoryLimit,
    recordNoResultSearchHistory,
    queryMeta,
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
