import { computed, ref, type Ref } from 'vue';
import { isJapanese, toKana } from 'wanakana';
import type { GroupedSearchResult, SearchHitItem as SearchHit, SearchQueryMeta } from '../../types/search.js';

interface SearchApiResponse {
  results: GroupedSearchResult[];
  query?: SearchQueryMeta;
}

interface UseSearchOptions {
  isSearchLocked: Ref<boolean>;
  recordNoResultSearchHistory: Ref<boolean>;
  setError: (message: string) => void;
  clearError: () => void;
  persistUiSettings: () => void;
  onSearchCompleted: () => void;
}

const SEARCH_HISTORY_KEY = 'okashi:search-history';
const KATAKANA_ONLY_PATTERN = /^[\u30A1-\u30FA\u30FD\u30FE\u30FC\u30FF\u3000\s・]+$/;

export function useSearch(options: UseSearchOptions) {
  const searchQuery = ref('');
  const results = ref<GroupedSearchResult[]>([]);
  const isSearching = ref(false);
  const hasSearched = ref(false);
  const searchHistory = ref<string[]>([]);
  const searchHistoryLimit = ref(10);
  const queryMeta = ref<SearchQueryMeta | null>(null);
  const queryEnglishGlosses = ref<string[]>([]);
  const queryGlossLoading = ref(false);
  const dictGlossCache = ref<Record<string, string[]>>({});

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

  const isKatakanaOnly = (text: string) => {
    const trimmed = text.trim();
    return trimmed.length > 0 && KATAKANA_ONLY_PATTERN.test(trimmed);
  };

  const shouldShowEnglishGloss = computed(() => {
    if (!queryMeta.value) {
      return false;
    }
    return isKatakanaOnly(queryMeta.value.word);
  });

  const loadQueryEnglishGlosses = async (term: string) => {
    const normalizedTerm = term.trim();
    if (!normalizedTerm) {
      queryEnglishGlosses.value = [];
      return;
    }

    const cached = dictGlossCache.value[normalizedTerm];
    if (cached) {
      queryEnglishGlosses.value = cached;
      return;
    }

    queryGlossLoading.value = true;
    try {
      const response = await fetch(`http://localhost:3001/api/dict?term=${encodeURIComponent(normalizedTerm)}`);
      if (!response.ok) {
        queryEnglishGlosses.value = [];
        return;
      }

      const payload = (await response.json()) as { glosses?: string[] };
      const glosses = Array.isArray(payload.glosses)
        ? payload.glosses.filter((item) => typeof item === 'string' && item.trim().length > 0)
        : [];

      dictGlossCache.value = {
        ...dictGlossCache.value,
        [normalizedTerm]: glosses
      };
      queryEnglishGlosses.value = glosses;
    } catch {
      queryEnglishGlosses.value = [];
    } finally {
      queryGlossLoading.value = false;
    }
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
    const next = [normalized, ...searchHistory.value.filter((item) => item !== normalized)].slice(0, searchHistoryLimit.value);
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
      queryEnglishGlosses.value = [];
      queryGlossLoading.value = false;

      if (normalized.query && isKatakanaOnly(normalized.query.word)) {
        const term = normalized.query.tokens[0]?.base ?? normalized.query.word;
        await loadQueryEnglishGlosses(term);
      }

      const normalizedWord = normalized.query?.word ?? searchQuery.value;
      if (options.recordNoResultSearchHistory.value || results.value.length > 0) {
        pushSearchHistory(normalizedWord);
      }
      options.onSearchCompleted();
    } catch (searchError) {
      options.setError(`搜索失败: ${searchError instanceof Error ? searchError.message : '未知错误'}`);
      results.value = [];
      queryMeta.value = null;
      queryEnglishGlosses.value = [];
      queryGlossLoading.value = false;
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
    queryMeta,
    queryEnglishGlosses,
    queryGlossLoading,
    dictGlossCache,
    shouldShowEnglishGloss,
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
