import { getCurrentScope, onScopeDispose, ref, watch, type Ref } from 'vue';
import type { LineTokensResponse, WordDetailResponse, TokenDetail } from '@shared/types/tokenization.js';
import { onCorpusChanged } from './useLibraryRevision.js';

interface UseTokenizationOptions {
  /** 当前播放的歌曲 ID */
  playingSongId: Ref<string>;
  /** 当前活动的歌词行索引 */
  activeLyricIndex: Ref<number>;
  /** 显示的歌词行列表（用于获取时间戳） */
  displayedSongLines: Ref<Array<{ time: number; rawText: string }>>;
  /** 强制使用该时间戳进行分词同步（例如歌词元信息里的影子播放） */
  forcedLineTime?: Ref<number | null>;
  /** 是否显示分词面板 */
  isTokenizationPanelVisible: Ref<boolean>;
  /** 打开单词详情弹窗时的回调（用于暂停播放等） */
  onOpenWordPopup?: () => void;
}

// Cache key generator
function getCacheKey(songId: string, time: number): string {
  return `${songId}:${time}`;
}

// Number of lines to preload ahead
const PRELOAD_AHEAD = 3;

export function useTokenization(options: UseTokenizationOptions) {
  const lineTokens = ref<LineTokensResponse | null>(null);
  const isLoadingTokens = ref(false);
  const tokensError = ref('');

  // Word detail popup state
  const selectedToken = ref<TokenDetail | null>(null);
  const wordDetail = ref<WordDetailResponse | null>(null);
  const isLoadingWordDetail = ref(false);
  const isWordPopupVisible = ref(false);
  const wordPopupPosition = ref({ x: 0, y: 0 });

  // Cache for tokens data - cleared on song change
  const tokensCache = new Map<string, LineTokensResponse>();
  // Track in-flight requests to avoid duplicate fetches
  const pendingRequests = new Map<string, Promise<LineTokensResponse | null>>();

  // 曲库变更（ADR-0018）：songId 是「相对扫描根」的路径（scanner.normalizeSongId），
  // 换库后同一个 songId 可能指向另一首歌——不清则会把旧库的分词行串到新库上。
  const stopCorpusSubscription = onCorpusChanged(() => {
    tokensCache.clear();
  });
  if (getCurrentScope()) {
    onScopeDispose(() => {
      stopCorpusSubscription();
    });
  }

  let fetchAbortController: AbortController | null = null;

  // Internal fetch that supports caching and deduplication
  const fetchLineTokensInternal = async (
    songId: string,
    time: number,
    _isPreload: boolean = false
  ): Promise<LineTokensResponse | null> => {
    if (!songId) {
      return null;
    }

    const cacheKey = getCacheKey(songId, time);

    // Return cached data if available
    const cached = tokensCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    // Check if there's already a pending request for this line
    const pending = pendingRequests.get(cacheKey);
    if (pending) {
      return pending;
    }

    // Create new request
    const requestPromise = (async (): Promise<LineTokensResponse | null> => {
      try {
        const response = await fetch(
          `http://localhost:3001/api/line-tokens?songId=${encodeURIComponent(songId)}&time=${time}`
        );

        if (!response.ok) {
          if (response.status === 404) {
            return null;
          }
          throw new Error(`HTTP ${response.status}`);
        }

        const data = (await response.json()) as LineTokensResponse;
        // Store in cache
        tokensCache.set(cacheKey, data);
        return data;
      } catch {
        // Don't cache errors, just return null
        return null;
      } finally {
        // Remove from pending requests
        pendingRequests.delete(cacheKey);
      }
    })();

    pendingRequests.set(cacheKey, requestPromise);
    return requestPromise;
  };

  // Main fetch for current line with loading state
  const fetchLineTokens = async (songId: string, time: number) => {
    if (!songId) {
      lineTokens.value = null;
      return;
    }

    // Cancel any pending request
    if (fetchAbortController) {
      fetchAbortController.abort();
    }
    fetchAbortController = new AbortController();

    const cacheKey = getCacheKey(songId, time);

    // Check cache first - instant display
    const cached = tokensCache.get(cacheKey);
    if (cached) {
      lineTokens.value = cached;
      isLoadingTokens.value = false;
      tokensError.value = '';
      return;
    }

    // Need to fetch - show loading
    isLoadingTokens.value = true;
    tokensError.value = '';

    try {
      const data = await fetchLineTokensInternal(songId, time);
      // Check if this request was aborted
      if (fetchAbortController?.signal.aborted) {
        return;
      }
      lineTokens.value = data;
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        return;
      }
      tokensError.value = error instanceof Error ? error.message : '获取分词失败';
      lineTokens.value = null;
    } finally {
      isLoadingTokens.value = false;
    }
  };

  // Preload upcoming lines
  const preloadLines = (songId: string, currentIndex: number) => {
    if (!songId) return;

    const lines = options.displayedSongLines.value;
    const endIndex = Math.min(currentIndex + PRELOAD_AHEAD + 1, lines.length);

    for (let i = currentIndex + 1; i < endIndex; i++) {
      const line = lines[i];
      if (line) {
        // Fire and forget - don't await
        void fetchLineTokensInternal(songId, line.time, true);
      }
    }
  };

  // Clear cache when song changes
  const clearCache = () => {
    tokensCache.clear();
    pendingRequests.clear();
  };

  const fetchWordDetail = async (query: { surface?: string; base?: string; reading?: string }) => {
    const params = new URLSearchParams();
    if (query.surface) {
      params.set('surface', query.surface);
    }
    if (query.base) {
      params.set('base', query.base);
    }
    if (query.reading) {
      params.set('reading', query.reading);
    }

    if ([...params.keys()].length === 0) {
      wordDetail.value = null;
      return;
    }

    isLoadingWordDetail.value = true;

    try {
      const response = await fetch(`http://localhost:3001/api/word-detail?${params.toString()}`);

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const data = (await response.json()) as WordDetailResponse;
      wordDetail.value = data;
    } catch {
      wordDetail.value = null;
    } finally {
      isLoadingWordDetail.value = false;
    }
  };

  const openWordPopup = async (token: TokenDetail, event: MouseEvent) => {
    // Call the callback (e.g., pause audio)
    options.onOpenWordPopup?.();

    selectedToken.value = token;
    isWordPopupVisible.value = true;

    // Position popup below the clicked element
    const target = event.currentTarget as HTMLElement;
    const rect = target.getBoundingClientRect();
    wordPopupPosition.value = {
      x: rect.left,
      y: rect.bottom + 8
    };

    // Fetch detailed word info by surface / base form / reading
    await fetchWordDetail({
      surface: token.surface,
      base: token.base,
      reading: token.reading
    });
  };

  const closeWordPopup = () => {
    isWordPopupVisible.value = false;
    selectedToken.value = null;
    wordDetail.value = null;
  };

  // Watch for changes to active lyric index - only fetch when panel is visible
  watch(
    [
      () => options.activeLyricIndex.value,
      () => options.playingSongId.value,
      () => options.isTokenizationPanelVisible.value,
      () => options.forcedLineTime?.value ?? null
    ],
    ([newIndex, songId, isVisible, forcedLineTime]) => {
      if (!isVisible || !songId) {
        return;
      }

      if (forcedLineTime !== null) {
        void fetchLineTokens(songId, forcedLineTime);
        return;
      }

      if (newIndex < 0) {
        return;
      }

      const line = options.displayedSongLines.value[newIndex];
      if (line) {
        void fetchLineTokens(songId, line.time);
        // Preload next few lines
        preloadLines(songId, newIndex);
      }
    },
    { immediate: true }
  );

  // Clear cache and close popup when song changes
  watch(
    () => options.playingSongId.value,
    () => {
      clearCache();
      closeWordPopup();
    }
  );

  // Close popup when panel becomes invisible
  watch(
    () => options.isTokenizationPanelVisible.value,
    (isVisible) => {
      if (!isVisible) {
        closeWordPopup();
      }
    }
  );

  return {
    // Line tokens state
    lineTokens,
    isLoadingTokens,
    tokensError,

    // Word popup state
    selectedToken,
    wordDetail,
    isLoadingWordDetail,
    isWordPopupVisible,
    wordPopupPosition,

    // Actions
    fetchLineTokens,
    openWordPopup,
    closeWordPopup
  };
}
