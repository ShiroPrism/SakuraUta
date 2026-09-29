import { ref, type Ref } from 'vue';
import { isJapanese, toKana } from 'wanakana';
import type { GroupedSearchResult, SearchQueryMeta } from '@shared/types/search.js';

// arch-gate:allow-no-ipc-business-search 现状：renderer 逐个 composable 自行二选一 IPC/HTTP（审计 A-05）。
// 由 C3（.trellis/tasks/09-29-one-business-channel）收敛到统一 apiClient 后删除本豁免。

interface SearchApiResponse {
  results: GroupedSearchResult[];
  query?: SearchQueryMeta;
}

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

  const handleSearch = async () => {
    if (options.isSearchLocked.value) {
      return;
    }

    if (!searchQuery.value.trim()) {
      return;
    }

    isSearching.value = true;
    options.clearError();
    hasSearched.value = true;

    try {
      let payload: SearchApiResponse | GroupedSearchResult[];

      if (window.okashi?.search) {
        payload = await window.okashi.search(searchQuery.value);
      } else {
        const response = await fetch(`http://localhost:3001/api/search?word=${encodeURIComponent(searchQuery.value)}`);
        if (!response.ok) {
          throw new Error('搜索请求失败');
        }
        payload = await response.json();
      }

      const normalized = Array.isArray(payload) ? { results: payload, query: undefined } : payload;
      results.value = normalized.results ?? [];
      queryMeta.value = normalized.query ?? null;

      const normalizedWord = normalized.query?.word ?? searchQuery.value;
      if (recordNoResultSearchHistory.value || results.value.length > 0) {
        pushSearchHistory(normalizedWord);
      }
      // 搜索不改写任何播放侧状态：播放队列由「入队播放」装载（ADR-0023）。
    } catch (searchError) {
      options.setError(`搜索失败: ${searchError instanceof Error ? searchError.message : '未知错误'}`);
      results.value = [];
      queryMeta.value = null;
    } finally {
      isSearching.value = false;
    }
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
    handleSearch,
    clearSearchHistory,
    removeSearchHistoryItem,
    runSearchFromHistory,
    applySearchHistoryLimit,
    setDisplayedSearchQuery,
    loadSearchHistoryFromStorage,
    clampSearchHistoryLimit
  };
}
