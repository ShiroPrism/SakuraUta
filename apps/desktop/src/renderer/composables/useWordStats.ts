import { computed, getCurrentScope, onScopeDispose, ref } from 'vue';
import type { WordStat } from '../types/ui.js';
import type {
  WordStatsApiResponse,
  WordStatsLanguage,
  WordStatsPosFilter,
  WordStatsScope,
  WordStatsSort
} from '@shared/types/wordStats.js';
import { getTokenRevision, onCorpusChanged } from './useLibraryRevision.js';
import { t } from '../i18n/index.js';
import { apiClient, apiErrorMessage } from '../utils/apiClient.js';
import { useWordDetailPopup } from './useWordDetailPopup.js';

export const WORD_STATS_PAGE_SIZE = 500;

export interface LoadWordStatsOptions {
  scope: WordStatsScope;
  language: WordStatsLanguage;
  pos: WordStatsPosFilter;
  sort: WordStatsSort;
  initial: string | null;
  singleOnly: boolean;
  songIds?: string[];
  songId?: string;
}

interface NormalizedWordStatsQuery {
  scope: WordStatsScope;
  language: WordStatsLanguage;
  pos: WordStatsPosFilter;
  sort: WordStatsSort;
  initial: string | null;
  singleOnly: boolean;
  queueSongIds: string[];
  mediaSongId: string;
}

interface CachedWordStats {
  payload: WordStatsApiResponse;
  loadedCount: number;
  revision: number;
  scope: WordStatsScope;
  queueSignature: string;
  mediaSongId: string;
  query: NormalizedWordStatsQuery;
}

export function useWordStats() {
  const scope = ref<WordStatsScope>('library');
  const language = ref<WordStatsLanguage>('ja');
  const posFilter = ref<WordStatsPosFilter>('content');
  const sort = ref<WordStatsSort>('songCount');
  const initial = ref<string | null>(null);
  const singleOnly = ref(false);
  const mediaSongId = ref('');
  const stats = ref<WordStat[]>([]);
  const hasMore = ref(false);
  const totalSongs = ref(0);
  const totalCount = ref(0);
  const totalWords = ref(0);
  const matchedWords = ref(0);
  const isLoading = ref(false);
  const isLoadingMore = ref(false);
  const loadError = ref('');
  const loadMoreError = ref('');

  const popup = useWordDetailPopup();

  const statsCache = new Map<string, CachedWordStats>();
  let loadedSignature = '';
  let requestSeq = 0;
  let tokenEpoch = 0;
  const scopeEpochs: Record<WordStatsScope, number> = {
    library: 0,
    playlist: 0,
    media: 0
  };
  let activeLoadMore: { seq: number; signature: string } | null = null;

  const stopCorpusSubscription = onCorpusChanged(({ tokensChanged }) => {
    if (!tokensChanged) {
      return;
    }
    statsCache.clear();
    loadedSignature = '';
    tokenEpoch += 1;
  });
  if (getCurrentScope()) {
    onScopeDispose(() => {
      stopCorpusSubscription();
    });
  }

  const visibleStats = computed(() => stats.value);

  const normalizeSongIds = (songIds?: string[]): string[] => [
    ...new Set((songIds ?? []).map((id) => id.trim()).filter((id) => id.length > 0))
  ];

  const normalizeOptions = (options: LoadWordStatsOptions): NormalizedWordStatsQuery => ({
    scope: options.scope,
    language: options.language,
    pos: options.pos,
    sort: options.sort,
    initial: options.initial,
    singleOnly: Boolean(options.singleOnly),
    queueSongIds: options.scope === 'playlist' ? normalizeSongIds(options.songIds) : [],
    mediaSongId: options.scope === 'media' ? (options.songId?.trim() ?? '') : ''
  });

  const buildCacheKey = (query: NormalizedWordStatsQuery, revision: number): string =>
    [
      query.scope,
      query.language,
      query.pos,
      query.sort,
      query.initial ?? '',
      query.singleOnly ? '1' : '0',
      JSON.stringify(query.queueSongIds),
      query.mediaSongId,
      `r${revision}`
    ].join('|');

  const applyPayload = (payload: WordStatsApiResponse): void => {
    stats.value = Array.isArray(payload.entries) ? payload.entries : [];
    hasMore.value = Boolean(payload.hasMore);
    totalSongs.value = payload.totalSongs ?? 0;
    totalCount.value = payload.totalCount ?? 0;
    totalWords.value = payload.totalWords ?? 0;
    matchedWords.value = payload.matchedWords ?? payload.totalWords ?? 0;
  };

  const clearDisplayedStats = (): void => {
    stats.value = [];
    hasMore.value = false;
    totalSongs.value = 0;
    totalCount.value = 0;
    totalWords.value = 0;
    matchedWords.value = 0;
  };

  const captureEpochs = (scopeValue: WordStatsScope) => ({
    token: tokenEpoch,
    scope: scopeEpochs[scopeValue]
  });

  const isEpochCurrent = (scopeValue: WordStatsScope, captured: { token: number; scope: number }): boolean =>
    captured.token === tokenEpoch && captured.scope === scopeEpochs[scopeValue];

  const loadStats = async (options: LoadWordStatsOptions): Promise<void> => {
    const query = normalizeOptions(options);
    scope.value = query.scope;
    language.value = query.language;
    posFilter.value = query.pos;
    sort.value = query.sort;
    initial.value = query.initial;
    singleOnly.value = query.singleOnly;
    mediaSongId.value = query.mediaSongId;

    // 参数切换后，任何仍在途的请求都不得再写回状态。
    const seq = ++requestSeq;
    activeLoadMore = null;
    isLoadingMore.value = false;

    if (query.scope === 'playlist' && query.queueSongIds.length === 0) {
      loadedSignature = '';
      clearDisplayedStats();
      loadError.value = '';
      loadMoreError.value = '';
      isLoading.value = false;
      isLoadingMore.value = false;
      return;
    }

    if (query.scope === 'media' && !query.mediaSongId) {
      loadedSignature = '';
      clearDisplayedStats();
      loadError.value = '';
      loadMoreError.value = '';
      isLoading.value = false;
      isLoadingMore.value = false;
      return;
    }

    const revision = getTokenRevision();
    const signature = buildCacheKey(query, revision);
    const cached = statsCache.get(signature);
    if (cached && cached.revision === revision) {
      loadedSignature = signature;
      applyPayload(cached.payload);
      loadError.value = '';
      loadMoreError.value = '';
      isLoading.value = false;
      return;
    }

    clearDisplayedStats();
    isLoading.value = true;
    isLoadingMore.value = false;
    loadError.value = '';
    loadMoreError.value = '';
    const capturedEpochs = captureEpochs(query.scope);

    try {
      const payload = await apiClient.wordStats({
        lang: query.language,
        scope: query.scope,
        pos: query.pos,
        sort: query.sort,
        initial: query.initial ?? undefined,
        singleOnly: query.singleOnly,
        songIds: query.scope === 'playlist' ? query.queueSongIds : undefined,
        songId: query.scope === 'media' ? query.mediaSongId : undefined,
        limit: WORD_STATS_PAGE_SIZE,
        offset: 0
      });

      if (seq !== requestSeq) {
        return;
      }
      if (getTokenRevision() !== revision || !isEpochCurrent(query.scope, capturedEpochs)) {
        return;
      }
      if (query.scope === 'media' && mediaSongId.value !== query.mediaSongId) {
        return;
      }

      statsCache.set(signature, {
        payload,
        loadedCount: payload.entries.length,
        revision,
        scope: query.scope,
        queueSignature: JSON.stringify(query.queueSongIds),
        mediaSongId: query.mediaSongId,
        query
      });
      loadedSignature = signature;
      applyPayload(payload);
    } catch (error) {
      if (seq !== requestSeq) {
        return;
      }
      loadedSignature = '';
      clearDisplayedStats();
      loadError.value = apiErrorMessage(error, t('wordStats.errors.loadFailed'));
    } finally {
      if (seq === requestSeq) {
        isLoading.value = false;
      }
    }
  };

  /** 追加下一页：offset 取当前已显示行数，旧页响应由序号/版本/查询键三重守卫丢弃。 */
  const loadMore = async (): Promise<void> => {
    if (!hasMore.value || isLoading.value || isLoadingMore.value) {
      return;
    }

    const signature = loadedSignature;
    const cached = statsCache.get(signature);
    if (!cached) {
      return;
    }

    const seq = requestSeq;
    const revision = cached.revision;
    const capturedEpochs = captureEpochs(cached.scope);
    const offset = stats.value.length;
    activeLoadMore = { seq, signature };
    isLoadingMore.value = true;
    loadMoreError.value = '';

    try {
      const payload = await apiClient.wordStats({
        lang: cached.query.language,
        scope: cached.query.scope,
        pos: cached.query.pos,
        sort: cached.query.sort,
        initial: cached.query.initial ?? undefined,
        singleOnly: cached.query.singleOnly,
        songIds: cached.query.scope === 'playlist' ? cached.query.queueSongIds : undefined,
        songId: cached.query.scope === 'media' ? cached.query.mediaSongId : undefined,
        limit: WORD_STATS_PAGE_SIZE,
        offset
      });

      if (seq !== requestSeq || loadedSignature !== signature) {
        return;
      }
      if (
        getTokenRevision() !== revision ||
        !isEpochCurrent(cached.scope, capturedEpochs) ||
        cached.loadedCount !== offset
      ) {
        return;
      }

      const seen = new Set(stats.value.map((entry) => entry.word));
      const appended = (Array.isArray(payload.entries) ? payload.entries : []).filter((entry) => {
        if (seen.has(entry.word)) {
          return false;
        }
        seen.add(entry.word);
        return true;
      });
      const merged = [...stats.value, ...appended];
      stats.value = merged;
      hasMore.value = Boolean(payload.hasMore);
      totalSongs.value = payload.totalSongs ?? cached.payload.totalSongs;
      totalCount.value = payload.totalCount ?? cached.payload.totalCount;
      totalWords.value = payload.totalWords ?? cached.payload.totalWords;
      matchedWords.value = payload.matchedWords ?? payload.totalWords ?? cached.payload.matchedWords ?? merged.length;

      cached.payload = { ...payload, entries: merged };
      cached.loadedCount = merged.length;
    } catch (error) {
      if (seq === requestSeq) {
        loadMoreError.value = apiErrorMessage(error, t('wordStats.errors.loadMoreFailed'));
      }
    } finally {
      if (activeLoadMore?.seq === seq && activeLoadMore.signature === signature) {
        activeLoadMore = null;
        isLoadingMore.value = false;
      }
    }
  };

  /** 播放队列变化只作废 playlist 条目与在途 playlist 请求。 */
  const invalidatePlaylistCache = (): void => {
    scopeEpochs.playlist += 1;
    for (const [key, cached] of [...statsCache]) {
      if (cached.scope === 'playlist') {
        statsCache.delete(key);
        if (loadedSignature === key) {
          loadedSignature = '';
        }
      }
    }
  };

  /** 当前媒体变化只作废 media 条目与在途 media 请求。 */
  const invalidateMediaCache = (): void => {
    scopeEpochs.media += 1;
    for (const [key, cached] of [...statsCache]) {
      if (cached.scope === 'media') {
        statsCache.delete(key);
        if (loadedSignature === key) {
          loadedSignature = '';
        }
      }
    }
  };

  const openWordDetail = async (stat: WordStat, event: MouseEvent): Promise<void> => {
    popup.clearWordDetail();
    await popup.openWordPopup(
      {
        surface: stat.word,
        base: stat.word,
        reading: stat.reading,
        pos: stat.pos,
        romaji: stat.romaji,
        lang: stat.lang
      },
      event
    );
  };

  return {
    scope,
    language,
    posFilter,
    sort,
    initial,
    singleOnly,
    mediaSongId,
    stats: visibleStats,
    totalSongs,
    totalCount,
    totalWords,
    matchedWords,
    hasMore,
    isLoadingMore,
    loadMoreError,
    isLoading,
    loadError,
    loadStats,
    loadMore,
    invalidatePlaylistCache,
    invalidateMediaCache,
    detailToken: popup.selectedToken,
    wordDetail: popup.wordDetail,
    isLoadingWordDetail: popup.isLoadingWordDetail,
    isWordDetailVisible: popup.isWordPopupVisible,
    wordDetailPosition: popup.wordPopupPosition,
    openWordDetail,
    closeWordDetail: popup.closeWordPopup
  };
}
