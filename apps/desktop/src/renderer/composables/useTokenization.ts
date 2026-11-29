import { getCurrentScope, onScopeDispose, ref, watch, type Ref } from 'vue';
import type { LineTokensResponse } from '@shared/types/tokenization.js';
import type { AnkiModalTarget } from '@shared/types/anki.js';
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
  /** 词卡里的「制卡」：把词元与当前歌词行交给组合根打开 Anki 弹窗。 */
  onCreateCard?: (target: AnkiModalTarget) => void;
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
    onAfterDismiss: () => options.onDismissWordPopup?.(),
    onCreateCard: (target) => options.onCreateCard?.(target)
  });

  // Cache for tokens data - cleared on song change
  const tokensCache = new Map<string, LineTokensResponse>();
  // Track in-flight requests to avoid duplicate fetches
  const pendingRequests = new Map<string, Promise<LineTokensResponse | null>>();
  /** 曲库/token 版本变化时推进；旧 epoch 的响应不得写缓存或覆盖当前行。 */
  let cacheEpoch = 0;
  /** 最近一次展示的行；版本变化后就地静默重取（不清屏、不进加载态）。 */
  let currentLine: { songId: string; time: number } | null = null;

  /**
   * 当前面板实际可见的那一行。
   *
   * 版本事件到来时**重新按面板状态求值**，不复用上一次 fetch 捕获的时间戳：
   * catalog 变化后歌词行可能整体换了，用旧时间戳去取只会拿到另一句的分词。
   * `allowFallback` 只在 tokens 事件（行结构未变）时为真 —— catalog 下宁可等新的
   * 歌词投影到位再由 index watch 取，也不拿旧时间戳去猜。
   */
  const resolveVisibleLine = (allowFallback: boolean): { songId: string; time: number } | null => {
    const songId = options.playingSongId.value;
    if (!songId || !options.isTokenizationPanelVisible.value) {
      return null;
    }
    const forcedLineTime = options.forcedLineTime?.value ?? null;
    if (forcedLineTime !== null) {
      return { songId, time: forcedLineTime };
    }
    const index = options.activeLyricIndex.value;
    const line = index >= 0 ? options.displayedSongLines.value[index] : undefined;
    if (line) {
      return { songId, time: line.time };
    }
    // 行列表暂时为空（例如还没有投影）时，tokens 事件可沿用同一首歌的上次位置。
    return allowFallback && currentLine?.songId === songId ? currentLine : null;
  };

  // 曲库变更（ADR-0018）：songId 是「相对扫描根」的路径（scanner.normalizeSongId），
  // 换库后同一个 songId 可能指向另一首歌——不清则会把旧库的分词行串到新库上。
  //
  // 0.56.1：失效范围按域过滤 —— catalog 与 tokens 都要清（分词确实变了），
  // 但**不得清空 `lineTokens`**：可见内容在重取返回后被就地替换，面板不会闪空。
  const stopCorpusSubscription = onCorpusChanged(({ catalogChanged, tokensChanged }) => {
    if (!catalogChanged && !tokensChanged) {
      return;
    }
    cacheEpoch += 1;
    tokensCache.clear();
    pendingRequests.clear();

    // catalog 是硬失效：歌词原文/时间轴可能已经换成另一份内容，继续显示旧 token
    // 等于把上一份歌词的分词贴在当前面板上。tokens 事件只换 token，保留可见内容。
    if (catalogChanged) {
      lineTokens.value = null;
      tokensError.value = '';
      currentLine = null;
    }

    const line = resolveVisibleLine(!catalogChanged);
    if (!line) {
      return;
    }
    currentLine = line;
    const epoch = cacheEpoch;
    void fetchLineTokensInternal(line.songId, line.time).then((data) => {
      // 静默刷新：同一行、同一 epoch 才替换可见内容。
      const visible = resolveVisibleLine(true);
      if (epoch === cacheEpoch && data && visible?.songId === line.songId && visible?.time === line.time) {
        lineTokens.value = data;
      }
    });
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

  /**
   * 当前面板没有可归属的歌词行时（切歌后前奏、歌词尚未到位、seek 回首句之前），
   * 可见分词必须立即失效。否则上一首 / 上一句的词元会继续贴在“当前句学习面”上。
   */
  const clearVisibleLineTokens = () => {
    fetchAbortController?.abort();
    lineTokens.value = null;
    isLoadingTokens.value = false;
    tokensError.value = '';
    currentLine = null;
  };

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
    const requestEpoch = cacheEpoch;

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
    let requestPromise: Promise<LineTokensResponse | null> | null = null;
    requestPromise = (async (): Promise<LineTokensResponse | null> => {
      try {
        const data = await apiGet<LineTokensResponse>(
          `/api/line-tokens?songId=${encodeURIComponent(songId)}&time=${time}`,
          '获取分词'
        );
        // 版本已前进：这份响应属于旧库/旧 token，不得进缓存。
        if (requestEpoch !== cacheEpoch) {
          return null;
        }
        // Store in cache
        tokensCache.set(cacheKey, data);
        return data;
      } catch {
        // 收敛前 404 显式 return null、其余非 2xx 抛出的 Error 也被这同一个 catch 吞成 null，
        // 所以「任何失败都不缓存、一律 null」是既有语义，原样保留（Q15：不借机统一失败契约）。
        return null;
      } finally {
        // 版本变化会 clear 后立刻重取同一行；旧请求收尾不得删掉新请求的登记。
        if (requestPromise && pendingRequests.get(cacheKey) === requestPromise) {
          pendingRequests.delete(cacheKey);
        }
      }
    })();

    pendingRequests.set(cacheKey, requestPromise);
    return requestPromise;
  };

  // Main fetch for current line with loading state
  const fetchLineTokens = async (songId: string, time: number) => {
    if (!songId) {
      clearVisibleLineTokens();
      return;
    }
    if (currentLine?.songId !== songId) {
      clearVisibleLineTokens();
    }
    currentLine = { songId, time };

    // Cancel any pending request
    if (fetchAbortController) {
      fetchAbortController.abort();
    }
    const requestController = new AbortController();
    fetchAbortController = requestController;

    const cacheKey = getCacheKey(songId, time);
    const requestEpoch = cacheEpoch;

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
      // 必须检查**本请求自己的** controller：用共享的 `fetchAbortController` 时，
      // 后发请求会替换它，旧请求即将 `aborted === false` 的误判写入新行。
      if (requestController.signal.aborted) {
        return;
      }
      if (requestEpoch !== cacheEpoch) {
        return; // 版本已变：交给本轮的静默重取，别让旧响应上屏
      }
      if (options.playingSongId.value !== songId) {
        return; // 切歌后旧歌的迟到响应不得回到当前面板
      }
      lineTokens.value = data;
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        return;
      }
      tokensError.value = error instanceof Error ? error.message : '获取分词失败';
      lineTokens.value = null;
    } finally {
      if (!requestController.signal.aborted && fetchAbortController === requestController) {
        isLoadingTokens.value = false;
      }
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
      if (!songId) {
        clearVisibleLineTokens();
        return;
      }

      if (forcedLineTime !== null) {
        if (!isVisible) {
          return;
        }
        if (currentLine?.songId !== songId) {
          clearVisibleLineTokens();
        }
        void fetchLineTokens(songId, forcedLineTime);
        return;
      }

      if (newIndex < 0) {
        clearVisibleLineTokens();
        return;
      }

      if (!isVisible) {
        return;
      }

      const line = options.displayedSongLines.value[newIndex];
      if (line) {
        if (currentLine?.songId !== songId) {
          clearVisibleLineTokens();
        }
        void fetchLineTokens(songId, line.time);
        // Preload next few lines
        preloadLines(songId, newIndex);
      } else {
        clearVisibleLineTokens();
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
    canCreateCard: popup.canCreateCard,

    // Actions
    fetchLineTokens,
    openWordPopup: popup.openWordPopup,
    closeWordPopup,
    dismissWordPopup,
    createCard: popup.createCard
  };
}
