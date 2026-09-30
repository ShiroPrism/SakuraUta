import { ref } from 'vue';
import type { SongLine } from '../types/media.js';
import { ApiError, apiClient } from '../utils/apiClient.js';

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
export function useSongLyrics() {
  const linesBySongId = ref<Record<string, SongLine[]>>({});
  /** 同一 songId 的在途请求：命中行与其音频会并发触发同一首的加载，必须合并。 */
  const pendingRequests = new Map<string, Promise<SongLine[]>>();

  const ensureSongLines = async (songId: string): Promise<SongLine[]> => {
    const normalizedSongId = songId.trim();
    if (!normalizedSongId) {
      return [];
    }

    const cached = linesBySongId.value[normalizedSongId];
    if (cached) {
      return cached;
    }

    const pending = pendingRequests.get(normalizedSongId);
    if (pending) {
      return pending;
    }

    const request = (async () => {
      let lines: SongLine[];
      try {
        lines = await apiClient.songLines(normalizedSongId);
      } catch (error) {
        // 收敛前非 2xx 抛的是固定文案（**不**展示服务端 `{error}`），而 `useSearchHitContext:91`
        // 会把 message 拼进「加载歌词失败: …」给用户看 —— 这条错误语义按 Q15 原样保留。
        throw error instanceof ApiError ? new Error('加载歌词时间轴失败') : error;
      }
      linesBySongId.value = { ...linesBySongId.value, [normalizedSongId]: lines };
      return lines;
    })();

    pendingRequests.set(normalizedSongId, request);
    try {
      return await request;
    } finally {
      pendingRequests.delete(normalizedSongId);
    }
  };

  /** 只读缓存；未加载过返回空数组（加载走 `ensureSongLines`）。 */
  const getSongLines = (songId: string): SongLine[] => linesBySongId.value[songId] ?? [];

  return {
    ensureSongLines,
    getSongLines
  };
}
