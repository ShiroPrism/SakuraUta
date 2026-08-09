import { ref, watch, type Ref } from 'vue';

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
  playingSongId: Ref<string>;
}

export function useLyricsMetadata(options: UseLyricsMetadataOptions) {
  const lyricsMetadata = ref<LyricsFileMetadata | null>(null);
  const isLyricsMetadataLoading = ref(false);
  const lyricsMetadataError = ref('');
  const metadataCache = ref<Record<string, LyricsFileMetadata>>({});

  const loadLyricsMetadata = async (songId: string) => {
    const normalizedSongId = songId.trim();
    if (!normalizedSongId) {
      lyricsMetadata.value = null;
      lyricsMetadataError.value = '';
      return;
    }

    const cached = metadataCache.value[normalizedSongId];
    if (cached) {
      lyricsMetadata.value = cached;
      lyricsMetadataError.value = '';
      return;
    }

    isLyricsMetadataLoading.value = true;
    lyricsMetadataError.value = '';

    try {
      const response = await fetch(
        `http://localhost:3001/api/lyrics-metadata?songId=${encodeURIComponent(normalizedSongId)}`
      );
      if (!response.ok) {
        throw new Error('加载歌词元信息失败');
      }

      const payload = (await response.json()) as LyricsFileMetadata;
      metadataCache.value = {
        ...metadataCache.value,
        [normalizedSongId]: payload
      };

      if (options.playingSongId.value === normalizedSongId) {
        lyricsMetadata.value = payload;
      }
    } catch (error) {
      if (options.playingSongId.value === normalizedSongId) {
        lyricsMetadata.value = null;
        lyricsMetadataError.value = error instanceof Error ? error.message : '加载歌词元信息失败';
      }
    } finally {
      if (options.playingSongId.value === normalizedSongId) {
        isLyricsMetadataLoading.value = false;
      }
    }
  };

  watch(
    options.playingSongId,
    (songId) => {
      if (!songId) {
        lyricsMetadata.value = null;
        lyricsMetadataError.value = '';
        isLyricsMetadataLoading.value = false;
        return;
      }

      lyricsMetadata.value = metadataCache.value[songId] ?? null;
      void loadLyricsMetadata(songId);
    },
    { immediate: true }
  );

  return {
    lyricsMetadata,
    isLyricsMetadataLoading,
    lyricsMetadataError,
    loadLyricsMetadata
  };
}
