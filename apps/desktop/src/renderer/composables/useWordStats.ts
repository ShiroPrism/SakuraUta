import { computed, ref } from 'vue';
import type { WordStat } from '../types/ui.js';
import type { WordStatsApiResponse, WordStatsPosFilter, WordStatsScope } from '@shared/types/wordStats.js';
import type { TokenDetail, WordDetailResponse } from '@shared/types/tokenization.js';

// 前端分页步长：默认渲染前 200 条，「加载更多」每次 +200
const PAGE_SIZE = 200;

interface CachedWordStats {
  payload: WordStatsApiResponse;
  visibleCount: number;
}

export function useWordStats() {
  const scope = ref<WordStatsScope>('library');
  const posFilter = ref<WordStatsPosFilter>('content');
  const stats = ref<WordStat[]>([]);
  const totalCount = ref(0);
  const totalWords = ref(0);
  const visibleCount = ref(PAGE_SIZE);
  const isLoading = ref(false);
  const loadError = ref('');

  // 词典弹窗状态（行点击打开，复用 WordDetailPopup）
  const detailToken = ref<TokenDetail | null>(null);
  const wordDetail = ref<WordDetailResponse | null>(null);
  const isLoadingWordDetail = ref(false);
  const isWordDetailVisible = ref(false);
  const wordDetailPosition = ref({ x: 0, y: 0 });

  // 按 (scope, posFilter, songIds 签名) 缓存已加载数据，同参不重复请求
  const statsCache = new Map<string, CachedWordStats>();
  let loadedSignature = '';
  let requestSeq = 0;

  const visibleStats = computed(() => stats.value.slice(0, visibleCount.value));
  const remainingCount = computed(() => Math.max(0, stats.value.length - visibleCount.value));

  const normalizeSongIds = (songIds?: string[]): string[] => [
    ...new Set((songIds ?? []).map((id) => id.trim()).filter((id) => id.length > 0))
  ];

  const buildSignature = (scopeValue: WordStatsScope, posValue: WordStatsPosFilter, songIds: string[]): string =>
    `${scopeValue}|${posValue}|${songIds.join(',')}`;

  const fetchStats = async (query: {
    scope: WordStatsScope;
    pos: WordStatsPosFilter;
    songIds?: string[];
  }): Promise<WordStatsApiResponse> => {
    if (window.okashi?.wordStats) {
      return await window.okashi.wordStats({ ...query, limit: 0 });
    }

    const params = new URLSearchParams();
    params.set('scope', query.scope);
    params.set('pos', query.pos);
    params.set('limit', '0');
    if (query.songIds && query.songIds.length > 0) {
      params.set('songIds', query.songIds.join(','));
    }
    const response = await fetch(`http://localhost:3001/api/word-stats?${params.toString()}`);
    if (!response.ok) {
      throw new Error('词频统计请求失败');
    }
    return (await response.json()) as WordStatsApiResponse;
  };

  const applyPayload = (payload: WordStatsApiResponse): void => {
    stats.value = Array.isArray(payload.entries) ? payload.entries : [];
    totalCount.value = payload.totalCount ?? 0;
    totalWords.value = payload.totalWords ?? 0;
  };

  const loadStats = async (
    nextScope: WordStatsScope,
    nextPosFilter: WordStatsPosFilter,
    queueSongIds?: string[]
  ): Promise<void> => {
    scope.value = nextScope;
    posFilter.value = nextPosFilter;

    // 使在途旧请求作废（例如加载中又切换了范围/词性，即使本次走缓存/空态分支）
    const seq = ++requestSeq;

    const songIds = nextScope === 'playlist' ? normalizeSongIds(queueSongIds) : [];

    // 播放列表范围且播放队列为空：不发请求，直接进入空态
    if (nextScope === 'playlist' && songIds.length === 0) {
      loadedSignature = buildSignature(nextScope, nextPosFilter, songIds);
      stats.value = [];
      totalCount.value = 0;
      totalWords.value = 0;
      visibleCount.value = PAGE_SIZE;
      loadError.value = '';
      isLoading.value = false;
      return;
    }

    const signature = buildSignature(nextScope, nextPosFilter, songIds);
    const cached = statsCache.get(signature);
    if (cached) {
      loadedSignature = signature;
      applyPayload(cached.payload);
      visibleCount.value = cached.visibleCount;
      loadError.value = '';
      isLoading.value = false;
      return;
    }

    isLoading.value = true;
    loadError.value = '';

    try {
      // 全量拉取（limit=0）：14k 行量级约 1.5MB，前端切片展示，避免反复请求
      const payload = await fetchStats({
        scope: nextScope,
        pos: nextPosFilter,
        songIds: songIds.length > 0 ? songIds : undefined
      });
      if (seq !== requestSeq) {
        return; // 参数已再次切换，丢弃过期响应
      }

      if (nextScope === 'playlist') {
        // 播放队列实时变化：只保留最新一次播放列表缓存
        for (const key of [...statsCache.keys()]) {
          if (key.startsWith('playlist|')) {
            statsCache.delete(key);
          }
        }
      }
      statsCache.set(signature, { payload, visibleCount: PAGE_SIZE });
      loadedSignature = signature;
      applyPayload(payload);
      visibleCount.value = PAGE_SIZE;
    } catch (error) {
      if (seq !== requestSeq) {
        return;
      }
      loadedSignature = '';
      stats.value = [];
      totalCount.value = 0;
      totalWords.value = 0;
      loadError.value = `词频统计加载失败: ${error instanceof Error ? error.message : '未知错误'}`;
    } finally {
      if (seq === requestSeq) {
        isLoading.value = false;
      }
    }
  };

  const loadMore = (): void => {
    visibleCount.value = Math.min(stats.value.length, visibleCount.value + PAGE_SIZE);
    const cached = statsCache.get(loadedSignature);
    if (cached) {
      cached.visibleCount = visibleCount.value;
    }
  };

  // 词典弹窗：行点击打开，直连 /api/word-detail（与 useTokenization.fetchWordDetail 一致）
  let wordDetailSeq = 0;

  const openWordDetail = async (stat: WordStat, event: MouseEvent): Promise<void> => {
    const target = event.currentTarget as HTMLElement;
    const rect = target.getBoundingClientRect();
    wordDetailPosition.value = {
      x: rect.left,
      y: rect.bottom + 8
    };

    detailToken.value = {
      surface: stat.word,
      base: stat.word,
      reading: stat.reading,
      pos: stat.pos,
      romaji: stat.romaji
    };
    wordDetail.value = null;
    isLoadingWordDetail.value = true;
    isWordDetailVisible.value = true;

    const seq = ++wordDetailSeq;
    try {
      const params = new URLSearchParams();
      params.set('surface', stat.word);
      params.set('base', stat.word);
      if (stat.reading) {
        params.set('reading', stat.reading);
      }
      const response = await fetch(`http://localhost:3001/api/word-detail?${params.toString()}`);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const data = (await response.json()) as WordDetailResponse;
      if (seq === wordDetailSeq) {
        wordDetail.value = data;
      }
    } catch {
      if (seq === wordDetailSeq) {
        wordDetail.value = null;
      }
    } finally {
      if (seq === wordDetailSeq) {
        isLoadingWordDetail.value = false;
      }
    }
  };

  const closeWordDetail = (): void => {
    wordDetailSeq += 1; // 作废在途请求
    isWordDetailVisible.value = false;
    detailToken.value = null;
    wordDetail.value = null;
    isLoadingWordDetail.value = false;
  };

  return {
    scope,
    posFilter,
    stats: visibleStats,
    totalCount,
    totalWords,
    visibleCount,
    remainingCount,
    isLoading,
    loadError,
    loadStats,
    loadMore,
    detailToken,
    wordDetail,
    isLoadingWordDetail,
    isWordDetailVisible,
    wordDetailPosition,
    openWordDetail,
    closeWordDetail
  };
}
