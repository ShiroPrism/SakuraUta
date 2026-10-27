import { getCurrentScope, onScopeDispose, ref, type Ref } from 'vue';
import type { SongLine } from '../types/media.js';
import { ApiError, apiClient } from '../utils/apiClient.js';
import { getCorpusRevision, onCorpusChanged } from './useLibraryRevision.js';

interface CachedSongLines {
  lines: SongLine[];
  revision: number;
}

interface UseSongLyricsOptions {
  /**
   * 播放上下文的目标：曲库变更后自动重取当前播放歌曲的歌词行。
   *
   * 搜索上下文（命中歌曲）不走这个 ref —— 它按需调 `ensureSongLines`，
   * 两个上下文读同一份 songId 键缓存（ADR-0023）。
   */
  primarySongId: Ref<string>;
}

/**
 * 按 songId 归属的歌词行缓存（`/api/song-lines`）。
 *
 * 两个读者、一份数据（ADR-0023）：
 * - **播放上下文**取当前播放歌曲的行（`App.vue` 用 computed 投影），供时间轴与分词同步消费；
 * - **搜索上下文**取选中命中所在歌曲的行，供命中上下文窗口消费。
 *
 * 命中常属于另一首并未播放的歌，所以它不能再像以前那样是一个"当前歌曲"的 ref ——
 * 那会让播放链路读到命中歌曲的歌词。谁都不"拥有"这些行，谁都要按 songId 去读。
 */
export function useSongLyrics(options: UseSongLyricsOptions) {
  const linesBySongId = ref<Record<string, CachedSongLines>>({});
  /** 同一 songId 的在途请求：命中行与其音频会并发触发同一首的加载，必须合并。 */
  const pendingRequests = new Map<string, Promise<SongLine[]>>();
  /** 曲库变更时推进；旧 epoch 的响应不得再写缓存。 */
  let cacheEpoch = 0;

  const ensureSongLines = async (songId: string): Promise<SongLine[]> => {
    const normalizedSongId = songId.trim();
    if (!normalizedSongId) {
      return [];
    }

    const cached = linesBySongId.value[normalizedSongId];
    if (cached && cached.revision === getCorpusRevision()) {
      return cached.lines;
    }
    if (cached) {
      const nextLines = { ...linesBySongId.value };
      delete nextLines[normalizedSongId];
      linesBySongId.value = nextLines;
    }

    const pending = pendingRequests.get(normalizedSongId);
    if (pending) {
      return pending;
    }

    const requestRevision = getCorpusRevision();
    const requestEpoch = cacheEpoch;

    const request = (async (): Promise<SongLine[]> => {
      let lines: SongLine[];
      try {
        lines = await apiClient.songLines(normalizedSongId);
      } catch (error) {
        if (requestEpoch !== cacheEpoch || requestRevision !== getCorpusRevision()) {
          return [];
        }
        // 收敛前非 2xx 抛的是固定文案（**不**展示服务端 `{error}`），而 `useSearchHitContext:91`
        // 会把 message 拼进「加载歌词失败: …」给用户看 —— 这条错误语义按 Q15 原样保留。
        throw error instanceof ApiError ? new Error('加载歌词时间轴失败') : error;
      }
      if (requestEpoch !== cacheEpoch || requestRevision !== getCorpusRevision()) {
        return [];
      }
      linesBySongId.value = {
        ...linesBySongId.value,
        [normalizedSongId]: { lines, revision: requestRevision }
      };
      return lines;
    })();

    pendingRequests.set(normalizedSongId, request);
    try {
      return await request;
    } finally {
      // 曲库变更会 clear 后立刻为同一首歌发起新请求；旧请求收尾时不得删掉新请求的登记。
      if (pendingRequests.get(normalizedSongId) === request) {
        pendingRequests.delete(normalizedSongId);
      }
    }
  };

  /** 只读缓存；未加载过或版本不符返回空数组（加载走 `ensureSongLines`）。 */
  const getSongLines = (songId: string): SongLine[] => {
    const cached = linesBySongId.value[songId];
    return cached && cached.revision === getCorpusRevision() ? cached.lines : [];
  };

  // 只有 catalog 变化才作废歌词行：时长/metadata（view）与 enrich（tokens）都不改歌词原文，
  // 让它们清空本缓存只会在播放面板上闪一次空。
  const stopCorpusSubscription = onCorpusChanged(({ catalogChanged }) => {
    if (!catalogChanged) {
      return;
    }
    cacheEpoch += 1;
    linesBySongId.value = {};
    pendingRequests.clear();

    const primarySongId = options.primarySongId.value.trim();
    if (primarySongId) {
      // 后台自动重取没有调用方可展示错误：静默失败，下一次切歌 / 进入派生面会再取。
      // 不接 catch 会让失败变成未处理的 Promise rejection。
      void ensureSongLines(primarySongId).catch(() => undefined);
    }
  });
  if (getCurrentScope()) {
    onScopeDispose(() => {
      stopCorpusSubscription();
    });
  }

  return {
    ensureSongLines,
    getSongLines
  };
}
