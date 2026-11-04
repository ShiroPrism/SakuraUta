import { computed, ref, type Ref } from 'vue';
import { isJapanese, toKana } from 'wanakana';
import type { GroupedSearchResult, SearchMode, SearchQueryMeta } from '@shared/types/search.js';

import { apiClient } from '../utils/apiClient.js';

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
  /** 用户键盘输入的原始字符串；词汇模式显示归一化结果，原文模式原样显示/提交。 */
  const rawSearchInput = ref('');
  const results = ref<GroupedSearchResult[]>([]);
  const isSearching = ref(false);
  const hasSearched = ref(false);
  const historyEntries = ref<SearchHistoryEntry[]>([]);
  const searchHistoryLimit = ref(10);
  // 「无结果的查询也进历史」开关：属于搜索行为本身，由本模块持有（持久化见 useUiPreferences）。
  const recordNoResultSearchHistory = ref(true);
  const queryMeta = ref<SearchQueryMeta | null>(null);
  /**
   * 请求世代：手动搜索、历史搜索与 remote-delete 自动刷新共用。
   * 只有最后发起的请求可以写可见状态；迟到响应一律丢弃。
   */
  let searchGeneration = 0;

  const normalizeSearchInputForDisplay = (text: string, mode: SearchMode = searchMode.value) => {
    if (!text || mode === 'raw') {
      return text;
    }
    return isJapanese(text) ? text : toKana(text, { IMEMode: true });
  };

  const displayValueForMode = (text: string, mode: SearchMode): string =>
    mode === 'raw' ? text : normalizeSearchInputForDisplay(text, mode);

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
    searchQuery.value = displayValueForMode(text, searchMode.value);
  };

  const onSearchInput = (event: Event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) {
      return;
    }

    rawSearchInput.value = target.value;
    searchQuery.value = displayValueForMode(target.value, searchMode.value);
  };

  const clearSearchQuery = () => {
    rawSearchInput.value = '';
    searchQuery.value = '';
  };

  const setSearchMode = (mode: SearchMode) => {
    if (searchMode.value === mode) {
      return;
    }
    searchMode.value = mode;
    // 使在途请求失效；否则切换模式后旧响应会写进新模式的界面。
    searchGeneration += 1;
    isSearching.value = false;
    results.value = [];
    queryMeta.value = null;
    hasSearched.value = false;
    searchQuery.value = displayValueForMode(rawSearchInput.value, mode);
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

  const runSearch = async (word: string, trigger: 'manual' | 'remote-delete'): Promise<void> => {
    const generation = ++searchGeneration;
    const isCurrent = () => generation === searchGeneration;

    isSearching.value = true;
    options.clearError();
    hasSearched.value = true;

    try {
      const payload = await apiClient.search(word, searchMode.value);
      if (!isCurrent()) {
        return;
      }

      results.value = payload.results ?? [];
      queryMeta.value = payload.query ?? null;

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

    // 原文模式提交原始输入；词汇模式提交已归一化的显示值（保留现有 IME 行为）。
    const word = (searchMode.value === 'raw' ? rawSearchInput.value : searchQuery.value).trim();
    if (!word) {
      return;
    }

    searchQuery.value = word;
    await runSearch(word, 'manual');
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
    searchMode,
    results,
    isSearching,
    hasSearched,
    searchHistory,
    searchHistoryLimit,
    recordNoResultSearchHistory,
    queryMeta,
    setSearchMode,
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
