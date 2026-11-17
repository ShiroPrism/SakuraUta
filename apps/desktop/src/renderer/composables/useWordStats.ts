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
import { apiClient } from '../utils/apiClient.js';
import { useWordDetailPopup } from './useWordDetailPopup.js';

// 前端分页步长：默认渲染前 200 条，「加载更多」每次 +200
const PAGE_SIZE = 200;

interface CachedWordStats {
  payload: WordStatsApiResponse;
  /** 本缓存已追加的条目（首屏 200，加载更多后递增）。 */
  loadedCount: number;
  /** 取这份数据时的 **token** 版本（ADR-0018 / 0.56.1 双域）：不符即不可复用。 */
  revision: number;
  mediaSongId: string;
  queueSignature: string;
}

export function useWordStats() {
  const scope = ref<WordStatsScope>('library');
  const language = ref<WordStatsLanguage>('ja');
  const posFilter = ref<WordStatsPosFilter>('content');
  const sort = ref<WordStatsSort>('songCount');
  const mediaSongId = ref('');
  const stats = ref<WordStat[]>([]);
  const hasMore = ref(false);
  const totalSongs = ref(0);
  const totalCount = ref(0);
  const totalWords = ref(0);
  const isLoading = ref(false);
  const isLoadingMore = ref(false);
  const loadError = ref('');
  const loadMoreError = ref('');
  let activeLoadMore: { seq: number; signature: string } | null = null;

  // 词典弹窗状态（行点击打开，复用 WordDetailPopup）。共享 popup 自带在途请求世代守卫。
  const popup = useWordDetailPopup();

  // 按 (scope, language, posFilter, sort, songIds, mediaSongId) 缓存已加载数据，同参不重复请求。
  // 缓存条目额外记曲库版本：签名只描述「查询什么」，版本描述「查的是哪个曲库」——
  // 音乐库路径变更后签名可以完全不变（scope=library 时 songIds 恒为空），只靠签名
  // 会永久复用旧库数据（ADR-0018）。
  const statsCache = new Map<string, CachedWordStats>();
  let loadedSignature = '';
  let requestSeq = 0;

  // 曲库/token 变更（重建/增量索引/富化完成）→ 缓存整体作废，下次进入页面必然重新拉取。
  // view 事件（时长 / metadata）不动 token，也就不动统计缓存。
  const stopCorpusSubscription = onCorpusChanged(({ catalogChanged, tokensChanged }) => {
    if (!catalogChanged && !tokensChanged) {
      return;
    }
    statsCache.clear();
    loadedSignature = '';
  });
  if (getCurrentScope()) {
    onScopeDispose(() => {
      stopCorpusSubscription();
    });
  }

  const visibleStats = computed(() => stats.value);
  const remainingCount = computed(() => (hasMore.value ? 1 : 0));

  const normalizeSongIds = (songIds?: string[]): string[] => [
    ...new Set((songIds ?? []).map((id) => id.trim()).filter((id) => id.length > 0))
  ];

  const buildSignature = (
    scopeValue: WordStatsScope,
    posValue: WordStatsPosFilter,
    songIds: string[],
    languageValue: WordStatsLanguage
  ): string => `${scopeValue}|${languageValue}|${posValue}|${songIds.join(',')}`;

  const buildCacheSignature = (
    scopeValue: WordStatsScope,
    languageValue: WordStatsLanguage,
    posValue: WordStatsPosFilter,
    sortValue: WordStatsSort,
    queueSignature: string,
    mediaSongIdValue: string
  ): string => `${scopeValue}|${languageValue}|${posValue}|${sortValue}|${queueSignature}|${mediaSongIdValue}`;

  const fetchStats = async (query: {
    lang: WordStatsLanguage;
    scope: WordStatsScope;
    pos: WordStatsPosFilter;
    sort: WordStatsSort;
    songIds?: string[];
    songId?: string;
  }): Promise<WordStatsApiResponse> => {
    return apiClient.wordStats({ ...query, limit: PAGE_SIZE });
  };

  const applyPayload = (payload: WordStatsApiResponse): void => {
    stats.value = Array.isArray(payload.entries) ? payload.entries : [];
    hasMore.value = Boolean(payload.hasMore);
    totalSongs.value = payload.totalSongs ?? 0;
    totalCount.value = payload.totalCount ?? 0;
    totalWords.value = payload.totalWords ?? 0;
  };

  const clearDisplayedStats = (): void => {
    stats.value = [];
    hasMore.value = false;
    totalSongs.value = 0;
    totalCount.value = 0;
    totalWords.value = 0;
  };

  const loadStats = async (
    nextScope: WordStatsScope,
    nextPosFilter: WordStatsPosFilter,
    queueSongIds?: string[],
    nextSort?: WordStatsSort,
    nextMediaSongId?: string,
    nextLanguage?: WordStatsLanguage
  ): Promise<void> => {
    scope.value = nextScope;
    language.value = nextLanguage ?? language.value;
    posFilter.value = nextPosFilter;
    sort.value = nextSort ?? (nextScope === 'media' ? 'tokenCount' : 'songCount');
    mediaSongId.value = nextScope === 'media' ? (nextMediaSongId?.trim() ?? '') : '';

    // 使在途旧请求作废（例如加载中又切换了范围/词性，即使本次走缓存/空态分支）
    const seq = ++requestSeq;

    const songIds = nextScope === 'playlist' ? normalizeSongIds(queueSongIds) : [];
    const queueSignature = songIds.join(',');

    // 播放队列范围且播放队列为空：不发请求，直接进入空态
    if (nextScope === 'playlist' && songIds.length === 0) {
      loadedSignature = buildSignature(nextScope, nextPosFilter, songIds, language.value);
      clearDisplayedStats();
      loadError.value = '';
      isLoading.value = false;
      return;
    }

    // 当前歌曲范围没有当前媒体：同样不发请求，直接进入空态。
    if (nextScope === 'media' && !mediaSongId.value) {
      loadedSignature = '';
      clearDisplayedStats();
      loadError.value = '';
      isLoading.value = false;
      return;
    }

    const signature = buildCacheSignature(
      nextScope,
      language.value,
      nextPosFilter,
      sort.value,
      queueSignature,
      mediaSongId.value
    );
    const requestMediaSongId = mediaSongId.value;
    const cached = statsCache.get(signature);
    if (cached) {
      if (cached.revision === getTokenRevision()) {
        loadedSignature = signature;
        applyPayload(cached.payload);
        stats.value = cached.payload.entries;
        loadError.value = '';
        isLoading.value = false;
        return;
      }
      // 版本已前进：这份缓存属于上一个曲库，丢弃后按 miss 处理
      statsCache.delete(signature);
    }

    // 查询参数已变：旧词表不得在加载态期间短暂冒充新结果。
    clearDisplayedStats();
    isLoading.value = true;
    loadError.value = '';
    loadMoreError.value = '';
    const requestRevision = getTokenRevision();

    try {
      const payload = await fetchStats({
        lang: language.value,
        scope: nextScope,
        pos: nextPosFilter,
        sort: sort.value,
        songIds: songIds.length > 0 ? songIds : undefined,
        songId: nextScope === 'media' ? requestMediaSongId : undefined
      });
      if (seq !== requestSeq) {
        return; // 参数已再次切换，丢弃过期响应
      }
      if (getTokenRevision() !== requestRevision) {
        // 拉取期间曲库又变了（重建/索引落库）：这份响应属于上一个曲库，
        // 既不入缓存也不上屏；变更事件会触发重载。
        return;
      }
      if (nextScope === 'media' && mediaSongId.value !== requestMediaSongId) {
        return;
      }

      if (nextScope === 'playlist') {
        // 播放队列实时变化：只保留最新一次播放队列缓存
        for (const key of [...statsCache.keys()]) {
          if (key.startsWith('playlist|')) {
            statsCache.delete(key);
          }
        }
      }
      statsCache.set(signature, {
        payload,
        loadedCount: PAGE_SIZE,
        revision: requestRevision,
        mediaSongId: requestMediaSongId,
        queueSignature
      });
      loadedSignature = signature;
      applyPayload(payload);
    } catch (error) {
      if (seq !== requestSeq) {
        return;
      }
      loadedSignature = '';
      clearDisplayedStats();
      loadError.value = `词频统计加载失败: ${error instanceof Error ? error.message : '未知错误'}`;
    } finally {
      if (seq === requestSeq) {
        isLoading.value = false;
      }
    }
  };

  /**
   * 追加下一页。分页在 worker 内完成（聚合仍需全量，只把当前页送过线程边界）。
   * 用 `activeLoadMore` 保证同一页不会被重复追加；旧页响应由请求序号丢弃。
   */
  const loadMore = async (): Promise<void> => {
    if (!hasMore.value || isLoading.value || isLoadingMore.value) {
      return;
    }
    const cached = statsCache.get(loadedSignature);
    if (!cached) {
      return;
    }

    const seq = requestSeq;
    const signature = loadedSignature;
    activeLoadMore = { seq, signature };
    isLoadingMore.value = true;
    const offset = cached.loadedCount;

    try {
      const payload = await apiClient.wordStats({
        lang: language.value,
        scope: scope.value,
        pos: posFilter.value,
        sort: sort.value,
        songIds: songIdsForScope(),
        songId: scope.value === 'media' ? mediaSongId.value : undefined,
        limit: PAGE_SIZE,
        offset
      });
      if (seq !== requestSeq || loadedSignature !== signature) {
        return;
      }
      if (getTokenRevision() !== cached.revision) {
        return;
      }
      // 同一页重复响应（例如滚动抖动）不得重复追加。
      if (cached.loadedCount !== offset) {
        return;
      }
      const nextEntries = Array.isArray(payload.entries) ? payload.entries : [];
      stats.value = [...stats.value, ...nextEntries];
      hasMore.value = Boolean(payload.hasMore);
      cached.payload = { ...payload, entries: payload.entries };
      cached.loadedCount = stats.value.length;
    } catch (error) {
      if (seq === requestSeq) {
        loadMoreError.value = `加载更多失败: ${error instanceof Error ? error.message : '未知错误'}`;
      }
    } finally {
      if (activeLoadMore?.seq === seq) {
        activeLoadMore = null;
        isLoadingMore.value = false;
      }
    }
  };

  /** 当前范围的有效 songIds（playlist 需要，其余为空）。 */
  const songIdsForScope = (): string[] | undefined => {
    const signature =
      loadedSignature ||
      buildCacheSignature(scope.value, language.value, posFilter.value, sort.value, '', mediaSongId.value);
    if (scope.value !== 'playlist') {
      return undefined;
    }
    const parts = signature.split('|');
    const queuePart = parts[4] ?? '';
    return queuePart ? queuePart.split(',') : undefined;
  };

  /** 播放队列变化只清 playlist 缓存；其他范围的数据与当前显示不受影响。 */
  const invalidatePlaylistCache = (): void => {
    for (const key of [...statsCache.keys()]) {
      if (key.startsWith('playlist|')) {
        statsCache.delete(key);
      }
    }
  };

  /** 当前媒体切换只清 media 缓存（曲库版本仍由 revision 整体守护）。 */
  const invalidateMediaCache = (): void => {
    for (const key of [...statsCache.keys()]) {
      if (key.startsWith('media|')) {
        statsCache.delete(key);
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

  const closeWordDetail = popup.closeWordPopup;

  return {
    scope,
    language,
    posFilter,
    sort,
    mediaSongId,
    stats: visibleStats,
    totalSongs,
    totalCount,
    totalWords,
    hasMore,
    isLoadingMore,
    loadMoreError,
    remainingCount,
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
    closeWordDetail
  };
}
