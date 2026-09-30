import { ref, watch, type Ref } from 'vue';
import { ApiError, apiGet } from '../utils/apiClient.js';

export interface LyricsMetadataTag {
  key: string;
  label: string;
  value: string;
  rawText: string;
}

export interface LyricsMetadataEntry {
  time: number;
  timestampLabel: string;
  rawText: string;
  translationText?: string;
}

export interface LyricsFileMetadata {
  sourcePath: string;
  tags: LyricsMetadataTag[];
  entries: LyricsMetadataEntry[];
}

interface UseLyricsMetadataOptions {
  /**
   * 播放上下文的目标：自动跟随当前播放歌曲加载。
   *
   * 搜索上下文（命中歌曲）不走这个 ref —— 它按需调 `ensureLyricsMetadata`，
   * 两个上下文读同一份 songId 键缓存（ADR-0023）。
   */
  primarySongId: Ref<string>;
}

/**
 * 按 songId 归属的歌词文件元信息缓存（`/api/lyrics-metadata`）。
 *
 * 与 `useSongLyrics` 同一模式：一个缓存、多个读者。读者各自用 computed 投影自己那个 songId，
 * 因此"正在播放的歌"与"搜索命中的歌"不会互相顶掉对方的元信息。
 */
export function useLyricsMetadata(options: UseLyricsMetadataOptions) {
  const metadataBySongId = ref<Record<string, LyricsFileMetadata>>({});
  const loadingSongIds = ref<Record<string, true>>({});
  const errorBySongId = ref<Record<string, string>>({});
  /** 同一 songId 的在途请求：两个上下文可能同时需要同一首歌。 */
  const pendingRequests = new Map<string, Promise<LyricsFileMetadata | null>>();

  const ensureLyricsMetadata = async (songId: string): Promise<LyricsFileMetadata | null> => {
    const normalizedSongId = songId.trim();
    if (!normalizedSongId) {
      return null;
    }

    const cached = metadataBySongId.value[normalizedSongId];
    if (cached) {
      return cached;
    }

    const pending = pendingRequests.get(normalizedSongId);
    if (pending) {
      return pending;
    }

    loadingSongIds.value = { ...loadingSongIds.value, [normalizedSongId]: true };
    errorBySongId.value = { ...errorBySongId.value, [normalizedSongId]: '' };

    const request = (async (): Promise<LyricsFileMetadata | null> => {
      try {
        const payload = await apiGet<LyricsFileMetadata>(
          `/api/lyrics-metadata?songId=${encodeURIComponent(normalizedSongId)}`,
          '加载歌词元信息'
        );
        metadataBySongId.value = { ...metadataBySongId.value, [normalizedSongId]: payload };
        return payload;
      } catch (error) {
        // 收敛前非 2xx 走 `throw new Error('加载歌词元信息失败')`，即**不展示服务端文案**。
        // 这条错误语义按 Q15 原样保留：ApiError 一律映射回固定文案，其余错误仍取 message。
        errorBySongId.value = {
          ...errorBySongId.value,
          [normalizedSongId]:
            error instanceof ApiError || !(error instanceof Error) ? '加载歌词元信息失败' : error.message
        };
        return null;
      } finally {
        const nextLoading = { ...loadingSongIds.value };
        delete nextLoading[normalizedSongId];
        loadingSongIds.value = nextLoading;
      }
    })();

    pendingRequests.set(normalizedSongId, request);
    try {
      return await request;
    } finally {
      pendingRequests.delete(normalizedSongId);
    }
  };

  const getLyricsMetadata = (songId: string): LyricsFileMetadata | null => metadataBySongId.value[songId] ?? null;

  const isLoadingLyricsMetadata = (songId: string): boolean => loadingSongIds.value[songId] === true;

  const getLyricsMetadataError = (songId: string): string => errorBySongId.value[songId] ?? '';

  // 播放上下文保持改造前的自动跟随行为：切歌即确保元信息已加载。
  watch(
    options.primarySongId,
    (songId) => {
      if (songId) {
        void ensureLyricsMetadata(songId);
      }
    },
    { immediate: true }
  );

  return {
    ensureLyricsMetadata,
    getLyricsMetadata,
    isLoadingLyricsMetadata,
    getLyricsMetadataError
  };
}
