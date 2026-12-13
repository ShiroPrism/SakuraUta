import { getCurrentInstance, onBeforeUnmount, watch, type ComputedRef, type Ref } from 'vue';
import type { MediaKind, SongAudioSourceKind } from '@okashi/core';
import type {
  HitQueueEntry,
  HitQueuePager,
  PlaybackQueue,
  PlaybackQueueSource,
  PlaybackQueueSourceKind,
  TrackQueueEntry
} from '@shared/types/playbackQueue.js';
import type { SearchHitItem, SearchMediaFilter, SearchMode, SearchTokenHit } from '@shared/types/search.js';

export const PLAYBACK_STATE_STORAGE_KEY = 'okashi:playback-state';

const PLAYBACK_STATE_VERSION = 1 as const;
const DEFAULT_QUOTA_WINDOW_ENTRIES = 200;
const PROGRESS_SAVE_THROTTLE_MS = 2000;

const VALID_QUEUE_SOURCE_KINDS = new Set<PlaybackQueueSourceKind>(['search', 'library', 'folder', 'online-playlist']);
const VALID_SEARCH_MODES = new Set<SearchMode>(['vocabulary', 'raw']);
const VALID_MEDIA_FILTERS = new Set<SearchMediaFilter>(['all', 'audio', 'video']);
const VALID_AUDIO_SOURCES = new Set<SongAudioSourceKind>(['local', 'youtube', 'netease', 'external']);

export interface PersistedCurrentMedia {
  mediaKind: MediaKind;
  songId: string;
  hitTime: number;
  currentTime: number;
  duration: number;
}

export interface PersistedPlaybackState {
  version: typeof PLAYBACK_STATE_VERSION;
  volume: number;
  playbackRate: number;
  currentMedia: PersistedCurrentMedia | null;
  queue: PlaybackQueue | null;
  currentQueueIndex: number;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clampVolume(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 0.2;
  }
  return Math.min(1, Math.max(0, value));
}

function clampPlaybackRate(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 1;
  }
  return Math.min(2.0, Math.max(0.5, Math.round(value * 10) / 10));
}

function normalizeNonNegativeNumber(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return 0;
  }
  return value;
}

function normalizeAudioSource(value: unknown): SongAudioSourceKind | undefined {
  return typeof value === 'string' && VALID_AUDIO_SOURCES.has(value as SongAudioSourceKind)
    ? (value as SongAudioSourceKind)
    : undefined;
}

function normalizeTokenHits(raw: unknown): SearchTokenHit[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const tokens: SearchTokenHit[] = [];
  for (const item of raw) {
    if (!isPlainObject(item) || typeof item.surface !== 'string' || typeof item.base !== 'string') {
      continue;
    }
    tokens.push({
      surface: item.surface,
      base: item.base,
      ...(typeof item.reading === 'string' ? { reading: item.reading } : {}),
      ...(typeof item.pos === 'string' ? { pos: item.pos } : {}),
      lang: item.lang === 'ja' || item.lang === 'en' || item.lang === 'zh' || item.lang === 'ko' ? item.lang : 'ja',
      matched: Boolean(item.matched)
    });
  }
  return tokens;
}

function normalizeQueueSource(raw: unknown): PlaybackQueueSource | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  if (typeof raw.kind !== 'string' || !VALID_QUEUE_SOURCE_KINDS.has(raw.kind as PlaybackQueueSourceKind)) {
    return null;
  }
  return {
    kind: raw.kind as PlaybackQueueSourceKind,
    label: typeof raw.label === 'string' ? raw.label : ''
  };
}

function normalizeHitQueuePager(raw: unknown): HitQueuePager | null {
  if (!isPlainObject(raw) || typeof raw.word !== 'string') {
    return null;
  }
  const mode =
    typeof raw.mode === 'string' && VALID_SEARCH_MODES.has(raw.mode as SearchMode)
      ? (raw.mode as SearchMode)
      : 'vocabulary';
  const mediaFilter =
    typeof raw.mediaFilter === 'string' && VALID_MEDIA_FILTERS.has(raw.mediaFilter as SearchMediaFilter)
      ? (raw.mediaFilter as SearchMediaFilter)
      : 'all';
  return {
    word: raw.word,
    mode,
    mediaFilter,
    nextCursor: typeof raw.nextCursor === 'string' ? raw.nextCursor : null,
    hasMore: Boolean(raw.hasMore),
    totalHits: normalizeNonNegativeNumber(raw.totalHits),
    revision: typeof raw.revision === 'number' && Number.isFinite(raw.revision) ? raw.revision : null
  };
}

function normalizeHitQueueEntry(raw: unknown): HitQueueEntry | null {
  if (!isPlainObject(raw) || typeof raw.songId !== 'string' || !raw.songId.trim()) {
    return null;
  }
  if (typeof raw.time !== 'number' || !Number.isFinite(raw.time)) {
    return null;
  }
  const audioSource = normalizeAudioSource(raw.audioSource);
  return {
    mode: 'hits',
    songId: raw.songId,
    time: Math.max(0, raw.time),
    rawText: typeof raw.rawText === 'string' ? raw.rawText : '',
    mediaKind: raw.mediaKind === 'video' ? 'video' : 'audio',
    tokens: normalizeTokenHits(raw.tokens),
    ...(Array.isArray(raw.matches)
      ? {
          matches: raw.matches.filter(
            (m): m is { start: number; end: number } =>
              isPlainObject(m) &&
              typeof m.start === 'number' &&
              Number.isFinite(m.start) &&
              typeof m.end === 'number' &&
              Number.isFinite(m.end)
          )
        }
      : {}),
    songTitle: typeof raw.songTitle === 'string' ? raw.songTitle : '',
    ...(audioSource ? { audioSource } : {}),
    ...(typeof raw.displayTitle === 'string' ? { displayTitle: raw.displayTitle } : {}),
    ...(typeof raw.displayArtist === 'string' ? { displayArtist: raw.displayArtist } : {})
  };
}

function normalizeTrackQueueEntry(raw: unknown): TrackQueueEntry | null {
  if (!isPlainObject(raw) || typeof raw.songId !== 'string' || !raw.songId.trim()) {
    return null;
  }
  const audioSource = normalizeAudioSource(raw.audioSource);
  const modifiedAt = normalizeNonNegativeNumber(raw.modifiedAt);
  const fileSize = normalizeNonNegativeNumber(raw.fileSize);
  return {
    mode: 'tracks',
    songId: raw.songId,
    title: typeof raw.title === 'string' ? raw.title : '',
    artist: typeof raw.artist === 'string' ? raw.artist : '',
    album: typeof raw.album === 'string' ? raw.album : '',
    durationSec: normalizeNonNegativeNumber(raw.durationSec),
    ...(modifiedAt > 0 ? { modifiedAt } : {}),
    ...(fileSize > 0 ? { fileSize } : {}),
    mediaKind: 'audio',
    ...(audioSource ? { audioSource } : {}),
    playable: raw.playable !== false
  };
}

function normalizePlaybackQueue(raw: unknown): PlaybackQueue | null {
  if (!isPlainObject(raw) || !Array.isArray(raw.entries)) {
    return null;
  }
  const source = normalizeQueueSource(raw.source);
  if (!source) {
    return null;
  }

  if (raw.mode === 'hits') {
    const entries = raw.entries.map(normalizeHitQueueEntry).filter((entry): entry is HitQueueEntry => entry !== null);
    if (entries.length === 0) {
      return null;
    }
    return {
      mode: 'hits',
      source,
      entries,
      pager: normalizeHitQueuePager(raw.pager)
    };
  }

  if (raw.mode === 'tracks') {
    const entries = raw.entries
      .map(normalizeTrackQueueEntry)
      .filter((entry): entry is TrackQueueEntry => entry !== null);
    if (entries.length === 0) {
      return null;
    }
    return {
      mode: 'tracks',
      source,
      entries
    };
  }

  return null;
}

function normalizeCurrentMedia(raw: unknown): PersistedCurrentMedia | null {
  if (!isPlainObject(raw) || typeof raw.songId !== 'string' || !raw.songId.trim()) {
    return null;
  }
  const mediaKind: MediaKind = raw.mediaKind === 'video' ? 'video' : 'audio';
  return {
    mediaKind,
    songId: raw.songId,
    hitTime: normalizeNonNegativeNumber(raw.hitTime),
    currentTime: normalizeNonNegativeNumber(raw.currentTime),
    duration: normalizeNonNegativeNumber(raw.duration)
  };
}

export function parsePlaybackState(raw: string | null): PersistedPlaybackState | null {
  if (!raw) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isPlainObject(parsed) || parsed.version !== PLAYBACK_STATE_VERSION) {
    return null;
  }

  const queue = normalizePlaybackQueue(parsed.queue);
  const rawIndex = parsed.currentQueueIndex;
  const currentQueueIndex =
    queue &&
    typeof rawIndex === 'number' &&
    Number.isInteger(rawIndex) &&
    rawIndex >= 0 &&
    rawIndex < queue.entries.length
      ? rawIndex
      : -1;

  return {
    version: PLAYBACK_STATE_VERSION,
    volume: clampVolume(parsed.volume),
    playbackRate: clampPlaybackRate(parsed.playbackRate),
    currentMedia: normalizeCurrentMedia(parsed.currentMedia),
    queue,
    currentQueueIndex
  };
}

/**
 * 超大搜词命中队列或曲目队列触及 localStorage 配额时，保留以 `currentIndex` 为中心的窗口切片，
 * 同时保持游标与命中队列 `pager` 不丢失。
 */
export function sliceQueueForQuota(
  queue: PlaybackQueue,
  currentIndex: number,
  maxEntries = DEFAULT_QUOTA_WINDOW_ENTRIES
): { queue: PlaybackQueue; currentQueueIndex: number } {
  const limit = Math.max(1, maxEntries);
  const total = queue.entries.length;
  if (total <= limit) {
    return { queue, currentQueueIndex: currentIndex };
  }

  const safeIndex = currentIndex >= 0 && currentIndex < total ? currentIndex : 0;
  const half = Math.floor(limit / 2);
  let start = Math.max(0, safeIndex - half);
  if (start + limit > total) {
    start = Math.max(0, total - limit);
  }
  const end = start + limit;
  const nextIndex = currentIndex >= 0 && currentIndex < total ? safeIndex - start : -1;

  if (queue.mode === 'hits') {
    return {
      queue: {
        ...queue,
        entries: queue.entries.slice(start, end)
      },
      currentQueueIndex: nextIndex
    };
  }

  return {
    queue: {
      ...queue,
      entries: queue.entries.slice(start, end)
    },
    currentQueueIndex: nextIndex
  };
}

export function writePlaybackStateToStorage(
  storage: Pick<Storage, 'setItem'>,
  state: PersistedPlaybackState,
  maxQuotaEntries = DEFAULT_QUOTA_WINDOW_ENTRIES
): boolean {
  try {
    storage.setItem(PLAYBACK_STATE_STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    if (state.queue && state.queue.entries.length > maxQuotaEntries) {
      const sliced = sliceQueueForQuota(state.queue, state.currentQueueIndex, maxQuotaEntries);
      try {
        storage.setItem(
          PLAYBACK_STATE_STORAGE_KEY,
          JSON.stringify({
            ...state,
            queue: sliced.queue,
            currentQueueIndex: sliced.currentQueueIndex
          })
        );
        return true;
      } catch {
        // Fall through to minimal snapshot without queue entries.
      }
    }

    if (state.queue !== null) {
      try {
        storage.setItem(
          PLAYBACK_STATE_STORAGE_KEY,
          JSON.stringify({
            ...state,
            queue: null,
            currentQueueIndex: -1
          })
        );
        return true;
      } catch {
        return false;
      }
    }

    return false;
  }
}

export interface UsePlaybackStatePersistenceOptions {
  audio: {
    playingSongId: Ref<string>;
    currentPlayingHit: Ref<SearchHitItem | null>;
    currentPlayTime: Ref<number>;
    duration: Ref<number>;
    isPlaying: Ref<boolean>;
    volume: Ref<number>;
    playbackRate: Ref<number>;
    setVolume: (value: number) => void;
    setPlaybackRate: (value: number) => void;
    restorePausedAudio: (state: { songId: string; hit: SearchHitItem; currentTime: number; duration: number }) => void;
  };
  video: {
    currentVideoHit: Readonly<Ref<{ songId: string; time: number } | null>>;
    videoCurrentTime: Ref<number>;
    videoDuration: Ref<number>;
    isVideoPlaying: Ref<boolean>;
    restorePausedVideo: (state: { songId: string; hitTime: number; currentTime: number; duration: number }) => void;
  };
  queue: {
    activeQueue: Ref<PlaybackQueue>;
    currentQueueIndex: Ref<number>;
    currentEntry: ComputedRef<{ mode: 'hits' | 'tracks'; songId: string } | null>;
    restoreQueue: (queue: PlaybackQueue, index: number) => void;
  };
  currentMediaIsVideo: ComputedRef<boolean>;
}

export function usePlaybackStatePersistence(options: UsePlaybackStatePersistenceOptions) {
  let isRestoring = false;
  let progressSaveTimer: ReturnType<typeof setTimeout> | null = null;

  const clearProgressSaveTimer = () => {
    if (progressSaveTimer !== null) {
      clearTimeout(progressSaveTimer);
      progressSaveTimer = null;
    }
  };

  const buildSnapshot = (): PersistedPlaybackState => {
    let currentMedia: PersistedCurrentMedia | null = null;
    if (options.currentMediaIsVideo.value && options.video.currentVideoHit.value) {
      currentMedia = {
        mediaKind: 'video',
        songId: options.video.currentVideoHit.value.songId,
        hitTime: normalizeNonNegativeNumber(options.video.currentVideoHit.value.time),
        currentTime: normalizeNonNegativeNumber(options.video.videoCurrentTime.value),
        duration: normalizeNonNegativeNumber(options.video.videoDuration.value)
      };
    } else if (options.audio.playingSongId.value) {
      currentMedia = {
        mediaKind: 'audio',
        songId: options.audio.playingSongId.value,
        hitTime: normalizeNonNegativeNumber(options.audio.currentPlayingHit.value?.time),
        currentTime: normalizeNonNegativeNumber(options.audio.currentPlayTime.value),
        duration: normalizeNonNegativeNumber(options.audio.duration.value)
      };
    }

    const activeQueue = options.queue.activeQueue.value;
    const hasQueue = activeQueue.entries.length > 0;
    const currentQueueIndex =
      hasQueue &&
      options.queue.currentQueueIndex.value >= 0 &&
      options.queue.currentQueueIndex.value < activeQueue.entries.length
        ? options.queue.currentQueueIndex.value
        : -1;

    return {
      version: PLAYBACK_STATE_VERSION,
      volume: clampVolume(options.audio.volume.value),
      playbackRate: clampPlaybackRate(options.audio.playbackRate.value),
      currentMedia,
      queue: hasQueue ? activeQueue : null,
      currentQueueIndex
    };
  };

  const flushPlaybackState = (): void => {
    clearProgressSaveTimer();
    if (isRestoring || typeof localStorage === 'undefined') {
      return;
    }
    writePlaybackStateToStorage(localStorage, buildSnapshot());
  };

  const scheduleProgressSave = (): void => {
    if (isRestoring || progressSaveTimer !== null) {
      return;
    }
    progressSaveTimer = setTimeout(() => {
      progressSaveTimer = null;
      flushPlaybackState();
    }, PROGRESS_SAVE_THROTTLE_MS);
  };

  const restorePlaybackState = (): boolean => {
    if (typeof localStorage === 'undefined') {
      return false;
    }
    let raw: string | null;
    try {
      raw = localStorage.getItem(PLAYBACK_STATE_STORAGE_KEY);
    } catch {
      return false;
    }
    const parsed = parsePlaybackState(raw);
    if (!parsed) {
      return false;
    }

    isRestoring = true;
    try {
      options.audio.setVolume(parsed.volume);
      options.audio.setPlaybackRate(parsed.playbackRate);

      if (parsed.queue) {
        options.queue.restoreQueue(parsed.queue, parsed.currentQueueIndex);
      }

      if (parsed.currentMedia) {
        if (parsed.currentMedia.mediaKind === 'video') {
          options.video.restorePausedVideo({
            songId: parsed.currentMedia.songId,
            hitTime: parsed.currentMedia.hitTime,
            currentTime: parsed.currentMedia.currentTime,
            duration: parsed.currentMedia.duration
          });
        } else {
          const entry = options.queue.currentEntry.value;
          const matchingHit =
            entry && entry.mode === 'hits' && entry.songId === parsed.currentMedia.songId
              ? (entry as HitQueueEntry)
              : null;
          const hit: SearchHitItem = matchingHit
            ? {
                songId: matchingHit.songId,
                time: matchingHit.time,
                rawText: matchingHit.rawText ?? '',
                mediaKind: matchingHit.mediaKind,
                tokens: matchingHit.tokens,
                ...(matchingHit.matches ? { matches: matchingHit.matches } : {})
              }
            : {
                songId: parsed.currentMedia.songId,
                time: parsed.currentMedia.hitTime,
                rawText: '',
                mediaKind: 'audio',
                tokens: []
              };
          options.audio.restorePausedAudio({
            songId: parsed.currentMedia.songId,
            hit,
            currentTime: parsed.currentMedia.currentTime,
            duration: parsed.currentMedia.duration
          });
        }
      }
      return true;
    } finally {
      isRestoring = false;
    }
  };

  // 结构性变化与暂停瞬间立即落盘
  watch(
    [
      () => options.queue.activeQueue.value,
      () => options.queue.currentQueueIndex.value,
      () => options.audio.playingSongId.value,
      () => options.audio.currentPlayingHit.value,
      () => options.video.currentVideoHit.value,
      () => options.audio.volume.value,
      () => options.audio.playbackRate.value,
      () => options.audio.duration.value,
      () => options.video.videoDuration.value
    ],
    () => {
      flushPlaybackState();
    }
  );

  watch(
    [() => options.audio.isPlaying.value, () => options.video.isVideoPlaying.value],
    ([audioPlaying, videoPlaying]) => {
      if (!audioPlaying && !videoPlaying) {
        flushPlaybackState();
      }
    }
  );

  // 播放进度按节流周期落盘；暂停拖动时无延迟同步落盘（避免刚拖完进度条立刻关闭应用丢进度）
  watch([() => options.audio.currentPlayTime.value, () => options.video.videoCurrentTime.value], () => {
    if (options.audio.isPlaying.value || options.video.isVideoPlaying.value) {
      scheduleProgressSave();
      return;
    }
    flushPlaybackState();
  });

  if (getCurrentInstance()) {
    onBeforeUnmount(() => {
      clearProgressSaveTimer();
    });
  }

  return {
    buildSnapshot,
    restorePlaybackState,
    flushPlaybackState
  };
}
