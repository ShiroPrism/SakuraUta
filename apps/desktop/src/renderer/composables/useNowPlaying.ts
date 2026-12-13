import { computed, ref, watch, type Ref } from 'vue';
import { t } from '../i18n/index.js';
import { parseSongIdFallback } from '../utils/songId.js';
import { buildSongCoverVersion, getSongCoverUrl } from '../utils/coverUrl.js';
import { apiGet } from '../utils/apiClient.js';
import type { SongMetadata } from '../types/media.js';

interface UseNowPlayingOptions {
  playingSongId: Ref<string>;
  getSongCoverVersion?: (songId: string) => string | undefined;
}

/**
 * 正在播放歌曲的展示信息：元数据、标题/歌手标签与封面 URL。
 *
 * 元数据按 songId 缓存，同一首歌重复播放不重复请求；曲库/元数据更新时经
 * `invalidateMetadata()` 失效缓存并重拉当前曲目。接口失败时回落到 songId 解析，
 * 播放器不会因此中断。数据的事实来源是 `/api/song-metadata` 与 `/api/cover-file`。
 */
export function useNowPlaying(options: UseNowPlayingOptions) {
  const currentSongMetadata = ref<SongMetadata | null>(null);
  const songMetadataCache = ref<Record<string, SongMetadata>>({});
  let cacheEpoch = 0;
  let loadSeq = 0;

  const loadSongMetadata = async (songId: string, loadOptions?: { force?: boolean; preserveCurrent?: boolean }) => {
    const normalizedSongId = songId.trim();
    if (!normalizedSongId) {
      currentSongMetadata.value = null;
      return;
    }

    const cached = songMetadataCache.value[normalizedSongId];
    if (!loadOptions?.force && cached) {
      currentSongMetadata.value = cached;
      return;
    }

    const requestEpoch = cacheEpoch;
    const requestSeq = ++loadSeq;

    try {
      const metadata = await apiGet<SongMetadata>(
        `/api/song-metadata?songId=${encodeURIComponent(normalizedSongId)}`,
        t('player.playback.loadMetadataRequest')
      );
      if (requestEpoch === cacheEpoch) {
        songMetadataCache.value = {
          ...songMetadataCache.value,
          [normalizedSongId]: metadata
        };
      }

      if (requestSeq === loadSeq && options.playingSongId.value === normalizedSongId) {
        currentSongMetadata.value = metadata;
      }
    } catch {
      if (!loadOptions?.preserveCurrent && requestSeq === loadSeq && options.playingSongId.value === normalizedSongId) {
        currentSongMetadata.value = null;
      }
    }
  };

  const invalidateMetadata = () => {
    cacheEpoch += 1;
    songMetadataCache.value = {};
    const activeSongId = options.playingSongId.value.trim();
    if (activeSongId) {
      void loadSongMetadata(activeSongId, { force: true, preserveCurrent: true });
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
    const songId = options.playingSongId.value;
    if (!songId) return undefined;
    const cached = songMetadataCache.value[songId];
    const cachedVersion = cached ? buildSongCoverVersion(cached.modifiedAt, cached.fileSize) : undefined;
    const currentMeta = currentSongMetadata.value?.songId === songId ? currentSongMetadata.value : null;
    const currentVersion = currentMeta
      ? buildSongCoverVersion(currentMeta.modifiedAt, currentMeta.fileSize)
      : undefined;
    const version = cachedVersion ?? options.getSongCoverVersion?.(songId) ?? currentVersion;
    return getSongCoverUrl(songId, version);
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
        loadSeq += 1;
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
    currentAudioSource,
    invalidateMetadata
  };
}
