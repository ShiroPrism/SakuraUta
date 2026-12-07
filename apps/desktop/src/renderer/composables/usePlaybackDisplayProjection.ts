import { computed, watch, type ComputedRef, type Ref } from 'vue';
import { isRemoteSongId, type SongAudioSourceKind } from '@okashi/core';
import type { AnkiModalTarget } from '@shared/types/anki.js';
import type { PlaybackQueueEntry } from '@shared/types/playbackQueue.js';
import type { MediaBadgeKind, VideoPanelBinding } from '../types/ui.js';
import { buildDisplayLyricLines } from '../utils/lyricLines.js';
import { t } from '../i18n/index.js';
import { parseVideoSongIdFallback } from '../utils/songId.js';
import type { useAudioPlayer } from './useAudioPlayer.js';
import type { useLyricsDisplay } from './useLyricsDisplay.js';
import type { useLyricsMetadata } from './useLyricsMetadata.js';
import type { useNowPlaying } from './useNowPlaying.js';
import type { useSongLyrics } from './useSongLyrics.js';
import type { useVideoPlayer } from './useVideoPlayer.js';

export interface UsePlaybackDisplayProjectionOptions {
  audio: ReturnType<typeof useAudioPlayer>;
  video: ReturnType<typeof useVideoPlayer>;
  nowPlaying: ReturnType<typeof useNowPlaying>;
  lyrics: ReturnType<typeof useLyricsDisplay>;
  lyricsMetadataStore: ReturnType<typeof useLyricsMetadata>;
  songLineStore: ReturnType<typeof useSongLyrics>;
  currentMediaIsVideo: ComputedRef<boolean>;
  currentMediaSongId: ComputedRef<string>;
  currentQueueEntry?: ComputedRef<PlaybackQueueEntry | null>;
  currentAnkiTarget: Ref<AnkiModalTarget | null>;
  formatTime: (seconds: number) => string;
}

/**
 * 只有外链音源或在线曲目才在加载/缓冲时显示「正在加载音频…」动画；
 * 本地磁盘音频在切歌与 seek 时不显示网络加载提示。
 */
export function shouldShowAudioLoadingIndicator(options: {
  isVideo: boolean;
  isAudioLoading: boolean;
  songId: string;
  audioSource?: SongAudioSourceKind;
}): boolean {
  if (options.isVideo || !options.isAudioLoading || !options.songId) {
    return false;
  }
  if (isRemoteSongId(options.songId)) {
    return true;
  }
  return options.audioSource === 'youtube' || options.audioSource === 'netease' || options.audioSource === 'external';
}

/**
 * 播放上下文的统一展示投影与视频字幕派生（ADR-0023 / ADR-0026 / ADR-0061）。
 */
export function usePlaybackDisplayProjection(options: UsePlaybackDisplayProjectionOptions) {
  const {
    audio,
    video,
    nowPlaying,
    lyrics,
    lyricsMetadataStore,
    songLineStore,
    currentMediaIsVideo,
    currentMediaSongId,
    currentAnkiTarget,
    formatTime
  } = options;

  // 视频条目的字幕数据（与音频同一套共享缓存，不新建数据源）。
  watch(
    () => video.currentVideoSongId.value,
    (songId) => {
      if (songId) {
        void lyricsMetadataStore.ensureLyricsMetadata(songId);
      }
    },
    { immediate: true }
  );

  // 视频条目的歌词行（`song_lyrics` 里就有，分词面板要用它）。
  watch(
    () => video.currentVideoSongId.value,
    (songId) => {
      if (songId) {
        void songLineStore.ensureSongLines(songId);
      }
    },
    { immediate: true }
  );

  const videoLyricsMetadata = computed(() => {
    const songId = video.currentVideoSongId.value;
    return songId ? lyricsMetadataStore.getLyricsMetadata(songId) : null;
  });
  const isVideoLyricsMetadataLoading = computed(() => {
    const songId = video.currentVideoSongId.value;
    return songId ? lyricsMetadataStore.isLoadingLyricsMetadata(songId) : false;
  });
  const videoLyricsMetadataError = computed(() => {
    const songId = video.currentVideoSongId.value;
    return songId ? lyricsMetadataStore.getLyricsMetadataError(songId) : '';
  });

  /** 视频条目的展示行（与音频同一构造口径），供分词面板同步与底栏进度预览用。 */
  const videoDisplayLines = computed(() =>
    buildDisplayLyricLines(songLineStore.getSongLines(video.currentVideoSongId.value ?? ''))
  );

  /** 视频条目的当前行下标：「最后一个 `time ≤ 当前播放时间`」——全应用同一规则。 */
  const videoActiveLineIndex = computed(() => {
    const lines = videoDisplayLines.value;
    if (lines.length === 0) {
      return -1;
    }
    let index = -1;
    for (let cursor = 0; cursor < lines.length; cursor += 1) {
      if (lines[cursor].time <= video.videoCurrentTime.value) {
        index = cursor;
      } else {
        break;
      }
    }
    return index >= 0 ? index : 0;
  });

  const videoDisplayIdentity = computed(() => {
    const songId = video.currentVideoSongId.value;
    return songId ? parseVideoSongIdFallback(songId) : null;
  });

  const playerTitle = computed(() =>
    currentMediaIsVideo.value
      ? videoDisplayIdentity.value?.title || t('player.playback.idleTitle')
      : nowPlaying.nowPlayingTitle.value
  );

  /** 制卡 `{source}` 只认当前播放媒体：词卡来自其它歌曲时留空，避免写入错误来源。 */
  const ankiSourceTitle = computed(() =>
    currentAnkiTarget.value && currentAnkiTarget.value.songId === currentMediaSongId.value ? playerTitle.value : ''
  );

  const playerArtist = computed(() =>
    currentMediaIsVideo.value ? (videoDisplayIdentity.value?.artist ?? '') : nowPlaying.nowPlayingArtist.value
  );

  // 视频本期不抽帧（父设计 Out），拿 `/api/cover-file` 只会得到 404 → 回落"无封面"占位。
  const playerCoverUrl = computed(() => (currentMediaIsVideo.value ? undefined : nowPlaying.currentCoverUrl.value));

  const playerCurrentTime = computed(() =>
    currentMediaIsVideo.value ? video.videoCurrentTime.value : audio.currentPlayTime.value
  );
  const playerDuration = computed(() => (currentMediaIsVideo.value ? video.videoDuration.value : audio.duration.value));
  const playerIsPlaying = computed(() =>
    currentMediaIsVideo.value ? video.isVideoPlaying.value : audio.isPlaying.value
  );
  const playerAudioSource = computed(() => {
    const songId = currentMediaSongId.value;
    if (!songId || currentMediaIsVideo.value) {
      return undefined;
    }
    const metadataSource = nowPlaying.currentAudioSource.value;
    if (metadataSource) {
      return metadataSource;
    }
    const queueEntry = options.currentQueueEntry?.value;
    if (queueEntry && queueEntry.songId === songId) {
      return queueEntry.audioSource;
    }
    return undefined;
  });

  const playerIsLoading = computed(() =>
    shouldShowAudioLoadingIndicator({
      isVideo: currentMediaIsVideo.value,
      isAudioLoading: audio.isLoading.value,
      songId: currentMediaSongId.value,
      audioSource: playerAudioSource.value
    })
  );

  /** 当前媒体的类型：底栏用于无封面图标与标题截断，全屏标题栏用于徽标；未播媒体时为 null。 */
  const playerMediaKind = computed<MediaBadgeKind>(() =>
    currentMediaSongId.value ? (currentMediaIsVideo.value ? 'video' : 'audio') : null
  );

  /** 全屏播放面板右栏的视频输入面（舞台 = 面板；跟随播放进度，走平滑滚动；优先级压过搜索页）。 */
  const nowPlayingVideoPanel = computed<VideoPanelBinding>(() => {
    const songId = video.currentVideoSongId.value ?? '';
    return {
      songId,
      entries: videoLyricsMetadata.value?.entries ?? [],
      isLoading: isVideoLyricsMetadataLoading.value,
      error: videoLyricsMetadataError.value,
      activeTime: video.videoCurrentTime.value,
      follow: true,
      isPlaying: video.isVideoPlaying.value,
      videoError: video.videoError.value,
      videoDecodeFailed: video.videoDecodeFailed.value,
      registerVideoStage: video.registerVideoStage,
      stagePriority: 2,
      aspectRatio: video.videoAspectRatioFor(songId),
      seekVideo: video.seekVideo,
      formatTime,
      getLyricLineStyle: lyrics.getLyricLineStyle,
      // 字幕译文开关：与音频侧 `showLyricTranslation` 刻意独立（ADR-0033）。
      showTranslation: lyrics.showSubtitleTranslation.value,
      toggleTranslation: lyrics.toggleSubtitleTranslation
    };
  });

  const playbackRateDisplay = computed(() => `${audio.playbackRate.value.toFixed(1)}x`);

  return {
    videoDisplayLines,
    videoActiveLineIndex,
    playerTitle,
    ankiSourceTitle,
    playerArtist,
    playerCoverUrl,
    playerCurrentTime,
    playerDuration,
    playerIsPlaying,
    playerIsLoading,
    playerMediaKind,
    playerAudioSource,
    nowPlayingVideoPanel,
    playbackRateDisplay
  };
}
