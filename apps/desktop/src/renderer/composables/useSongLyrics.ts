import { getCurrentScope, onScopeDispose, ref, type Ref } from 'vue';
import type { SongLine } from '../types/media.js';
import { t } from '../i18n/index.js';
import { ApiError, apiClient } from '../utils/apiClient.js';
import { withRequestTimeout, RequestTimeoutError } from '../utils/requestTimeout.js';
import { getCorpusRevision, onCorpusChanged } from './useLibraryRevision.js';

/** 单次歌词行请求的超时；超时后自动重发一次（第二次仍超时才算失败）。 */
export const LYRICS_REQUEST_TIMEOUT_MS = 10_000;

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
  /** 测试注入用：覆盖单次请求超时，默认 `LYRICS_REQUEST_TIMEOUT_MS`。 */
  timeoutMs?: number;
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
  const loadingSongIds = ref<Record<string, true>>({});
  const errorBySongId = ref<Record<string, string>>({});
  /** 同一 songId 的在途请求：命中行与其音频会并发触发同一首的加载，必须合并。 */
  const pendingRequests = new Map<string, Promise<SongLine[]>>();
  /** 曲库变更时推进；旧 epoch 的响应不得再写缓存。 */
  let cacheEpoch = 0;

  const timeoutMs = options.timeoutMs ?? LYRICS_REQUEST_TIMEOUT_MS;

  const ensureSongLinesInternal = async (songId: string, alreadyRetried: boolean): Promise<SongLine[]> => {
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

    loadingSongIds.value = { ...loadingSongIds.value, [normalizedSongId]: true };
    errorBySongId.value = { ...errorBySongId.value, [normalizedSongId]: '' };
    const requestRevision = getCorpusRevision();
    const requestEpoch = cacheEpoch;
    const isCurrentRequest = () => requestEpoch === cacheEpoch && requestRevision === getCorpusRevision();

    const request = (async (): Promise<SongLine[]> => {
      let lines: SongLine[];
      try {
        lines = await withRequestTimeout(
          apiClient.songLines(normalizedSongId),
          timeoutMs,
          t('lyrics.errors.loadSongLinesTimeout')
        );
      } catch (error) {
        if (!isCurrentRequest()) {
          return [];
        }
        if (error instanceof RequestTimeoutError) {
          // 超时：底层 fetch 可能永久挂起（坏 HTTP 缓存条目）。先摘掉死登记，再重发一次；
          // 重发走 `apiClient` 的 no-store，不会命中坏条目。
          pendingRequests.delete(normalizedSongId);
          if (!alreadyRetried) {
            return ensureSongLinesInternal(normalizedSongId, true);
          }
          errorBySongId.value = { ...errorBySongId.value, [normalizedSongId]: error.message };
          throw error;
        }
        // 收敛前非 2xx 抛的是固定文案（**不**展示服务端 `{error}`），而 `useSearchHitContext:91`
        // 会把 message 拼进「加载歌词失败: …」给用户看 —— 这条错误语义按 Q15 原样保留。
        const message =
          error instanceof ApiError || !(error instanceof Error)
            ? t('lyrics.errors.loadSongLinesFailed')
            : error.message;
        errorBySongId.value = { ...errorBySongId.value, [normalizedSongId]: message };
        throw error instanceof ApiError ? new Error(t('lyrics.errors.loadSongLinesFailed')) : error;
      }
      if (!isCurrentRequest()) {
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
      // 重发会再次登记 loading；只有最后一轮（登记仍是自己）才清加载态。
      if (isCurrentRequest()) {
        const nextLoading = { ...loadingSongIds.value };
        delete nextLoading[normalizedSongId];
        loadingSongIds.value = nextLoading;
      }
    }
  };

  const ensureSongLines = (songId: string): Promise<SongLine[]> => ensureSongLinesInternal(songId, false);

  /** 只读缓存；未加载过或版本不符返回空数组（加载走 `ensureSongLines`）。 */
  const getSongLines = (songId: string): SongLine[] => {
    const cached = linesBySongId.value[songId];
    return cached && cached.revision === getCorpusRevision() ? cached.lines : [];
  };

  const isLoadingSongLines = (songId: string): boolean => loadingSongIds.value[songId] === true;

  const getSongLinesError = (songId: string): string => errorBySongId.value[songId] ?? '';

  /**
   * 临时时间偏移写回源文件后，就地按同增量平移当前缓存歌词行时间，
   * 使滚动歌词与进度预览在后台增量索引完成前无闪烁过渡。
   */
  const shiftCachedSongLines = (songId: string, deltaSec: number): void => {
    const normalizedSongId = songId.trim();
    if (!normalizedSongId || !Number.isFinite(deltaSec) || deltaSec === 0) {
      return;
    }
    const cached = linesBySongId.value[normalizedSongId];
    if (!cached) {
      return;
    }
    const shiftedLines = cached.lines.map((line) => {
      const nextTime = Math.max(0, line.time + deltaSec);
      if (typeof line.endTime !== 'number') {
        return { ...line, time: nextTime };
      }
      return {
        ...line,
        time: nextTime,
        endTime: Math.max(nextTime, line.endTime + deltaSec)
      };
    });
    linesBySongId.value = {
      ...linesBySongId.value,
      [normalizedSongId]: {
        lines: shiftedLines,
        revision: cached.revision
      }
    };
  };

  // 只有 catalog 变化才作废歌词行：时长/metadata（view）与 enrich（tokens）都不改歌词原文，
  // 让它们清空本缓存只会在播放面板上闪一次空。
  const stopCorpusSubscription = onCorpusChanged(({ catalogChanged }) => {
    if (!catalogChanged) {
      return;
    }
    cacheEpoch += 1;
    linesBySongId.value = {};
    loadingSongIds.value = {};
    errorBySongId.value = {};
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
    getSongLines,
    isLoadingSongLines,
    getSongLinesError,
    shiftCachedSongLines
  };
}
