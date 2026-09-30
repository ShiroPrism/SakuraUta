import { getCurrentScope, onScopeDispose, ref, watch, type Ref } from 'vue';
import type { LineTokensResponse } from '@shared/types/tokenization.js';
import { onCorpusChanged } from './useLibraryRevision.js';
import { useWordDetailPopup } from './useWordDetailPopup.js';
import { apiGet } from '../utils/apiClient.js';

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
  /** **用户主动关闭**弹窗时的回调（用于恢复被本次暂停的播放，ADR-0034） */
  onCloseWordPopup?: () => void;
  /** 弹窗被**上下文收走**（切歌 / 面板关闭）时的回调（放弃恢复，只清记录，ADR-0034） */
  onDismissWordPopup?: () => void;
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

  // 打开弹窗前暂停播放 / 关闭后恢复播放，由 onBeforeOpen / onAfterClose 承担（ADR-0034）。
  const popup = useWordDetailPopup({
    onBeforeOpen: () => options.onOpenWordPopup?.(),
    onAfterClose: () => options.onCloseWordPopup?.(),
    onAfterDismiss: () => options.onDismissWordPopup?.()
  });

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

  /**
   * ⚠️ 这个 controller 的 signal **没有**接进 fetch，所以它不做网络取消 ——
   * 它的唯一作用是 `fetchLineTokens` 里那次「本次请求是否已被更晚的一次顶掉」的陈旧守卫。
   * 别当成死代码删掉：删了旧响应就会覆盖新行的分词。
   */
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
        const data = await apiGet<LineTokensResponse>(
          `/api/line-tokens?songId=${encodeURIComponent(songId)}&time=${time}`,
          '获取分词'
        );
        // Store in cache
        tokensCache.set(cacheKey, data);
        return data;
      } catch {
        // 收敛前 404 显式 return null、其余非 2xx 抛出的 Error 也被这同一个 catch 吞成 null，
        // 所以「任何失败都不缓存、一律 null」是既有语义，原样保留（Q15：不借机统一失败契约）。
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

  /** 用户主动关闭（模板 `@close`）：会通知组合根恢复播放（ADR-0034）。 */
  const closeWordPopup = popup.closeWordPopup;
  /**
   * 被上下文收走（切歌 / 面板不可见）：只关弹窗，**不**恢复播放，并让组合根清掉
   * 待恢复记录 —— 播放上下文已经变了，恢复的会是错的对象（ADR-0034）。
   */
  const dismissWordPopup = popup.dismissWordPopup;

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

  // Clear cache and dismiss popup when song changes
  watch(
    () => options.playingSongId.value,
    () => {
      clearCache();
      dismissWordPopup();
    }
  );

  // Dismiss popup when panel becomes invisible
  watch(
    () => options.isTokenizationPanelVisible.value,
    (isVisible) => {
      if (!isVisible) {
        dismissWordPopup();
      }
    }
  );

  return {
    // Line tokens state
    lineTokens,
    isLoadingTokens,
    tokensError,

    // Word popup state（字段名与抽取前一致，调用方无需改动）
    selectedToken: popup.selectedToken,
    wordDetail: popup.wordDetail,
    isLoadingWordDetail: popup.isLoadingWordDetail,
    isWordPopupVisible: popup.isWordPopupVisible,
    wordPopupPosition: popup.wordPopupPosition,

    // Actions
    fetchLineTokens,
    openWordPopup: popup.openWordPopup,
    closeWordPopup,
    dismissWordPopup
  };
}
