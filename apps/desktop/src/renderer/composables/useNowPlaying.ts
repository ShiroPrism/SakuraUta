import { computed, ref, watch, type Ref } from 'vue';
import { t } from '../i18n/index.js';
import { parseSongIdFallback } from '../utils/songId.js';
import { getSongCoverUrl } from '../utils/coverUrl.js';
import { apiGet } from '../utils/apiClient.js';
import type { SongMetadata } from '../types/media.js';

interface UseNowPlayingOptions {
  playingSongId: Ref<string>;
}

/**
 * 正在播放歌曲的展示信息：元数据、标题/歌手标签与封面 URL。
 *
 * 元数据按 songId 缓存，同一首歌重复播放不重复请求；接口失败时回落到 songId 解析，
 * 播放器不会因此中断。数据的事实来源是 `/api/song-metadata` 与 `/api/cover-file`。
 */
export function useNowPlaying(options: UseNowPlayingOptions) {
  const currentSongMetadata = ref<SongMetadata | null>(null);
  const songMetadataCache = ref<Record<string, SongMetadata>>({});

  const loadSongMetadata = async (songId: string) => {
    const normalizedSongId = songId.trim();
    if (!normalizedSongId) {
      currentSongMetadata.value = null;
      return;
    }

    const cached = songMetadataCache.value[normalizedSongId];
    if (cached) {
      currentSongMetadata.value = cached;
      return;
    }

    try {
      const metadata = await apiGet<SongMetadata>(
        `/api/song-metadata?songId=${encodeURIComponent(normalizedSongId)}`,
        t('player.playback.loadMetadataRequest')
      );
      songMetadataCache.value = {
        ...songMetadataCache.value,
        [normalizedSongId]: metadata
      };

      if (options.playingSongId.value === normalizedSongId) {
        currentSongMetadata.value = metadata;
      }
    } catch {
      if (options.playingSongId.value === normalizedSongId) {
        currentSongMetadata.value = null;
      }
    }
  };

  const nowPlayingArtist = computed(() => {
    if (!options.playingSongId.value) {
      return '-';
    }

    const fallback = parseSongIdFallback(options.playingSongId.value);
    return `${currentSongMetadata.value?.artist || fallback.artist}`;
  });

  const nowPlayingTitle = computed(() => {
    if (!options.playingSongId.value) {
      return t('player.playback.idleTitle');
    }

    const fallback = parseSongIdFallback(options.playingSongId.value);
    return currentSongMetadata.value?.title || fallback.title;
  });

  const currentCoverUrl = computed(() => {
    if (!options.playingSongId.value) return undefined;
    return getSongCoverUrl(options.playingSongId.value);
  });

  const currentAudioSource = computed(() => {
    const songId = options.playingSongId.value;
    if (!songId) return undefined;
    if (currentSongMetadata.value?.songId === songId) {
      return currentSongMetadata.value.audioSource;
    }
    return songMetadataCache.value[songId]?.audioSource;
  });

  watch(
    options.playingSongId,
    (songId) => {
      if (!songId) {
        currentSongMetadata.value = null;
        return;
      }

      const cached = songMetadataCache.value[songId];
      currentSongMetadata.value = cached ?? null;
      void loadSongMetadata(songId);
    },
    { immediate: true }
  );

  return {
    nowPlayingTitle,
    nowPlayingArtist,
    currentCoverUrl,
    currentAudioSource
  };
}
