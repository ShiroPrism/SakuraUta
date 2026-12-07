import { nextTick, type ComputedRef } from 'vue';
import type { MediaKind } from '@okashi/core';
import type { PlayTrackQueuePayload, TrackQueueEntry } from '@shared/types/playbackQueue.js';
import type { SearchHitItem } from '@shared/types/search.js';
import { getSongAudioUrl, isSameAudioUrl } from '../utils/audioUrl.js';
import { t } from '../i18n/index.js';
import {
  isCurrentPlaybackTarget,
  searchQueueSource,
  shouldAutoAdvanceTrackQueue,
  unplayableTrackMessage
} from '../utils/playbackQueue.js';
import { applyTemporaryOffsetToSegment } from '../utils/temporaryLyricOffset.js';
import type { useAudioPlayer } from './useAudioPlayer.js';
import type { usePlaybackPanels } from './usePlaybackPanels.js';
import type { usePlaybackQueue } from './usePlaybackQueue.js';
import type { useSearch } from './useSearch.js';
import type { useSearchHitContext } from './useSearchHitContext.js';
import type { useShadowReading } from './useShadowReading.js';
import { useTimelineEditGuard } from './useTimelineEditGuard.js';
import type { useVideoPlayer } from './useVideoPlayer.js';

export interface UsePlaybackOrchestratorOptions {
  audio: ReturnType<typeof useAudioPlayer>;
  video: ReturnType<typeof useVideoPlayer>;
  shadow: ReturnType<typeof useShadowReading>;
  queue: ReturnType<typeof usePlaybackQueue>;
  panels: ReturnType<typeof usePlaybackPanels>;
  search: ReturnType<typeof useSearch>;
  hitContext: ReturnType<typeof useSearchHitContext>;
  currentMediaIsVideo: ComputedRef<boolean>;
  currentMediaSongId: ComputedRef<string>;
  getTemporaryLyricOffset?: () => number;
  onBeforeSwitchToVideo?: () => void;
  setError: (message: string) => void;
}

/**
 * 跨子系统播放调度编排（音频 / 视频 / 影子播放 / 队列 / 搜索试听交叉边）。
 */
export function usePlaybackOrchestrator(options: UsePlaybackOrchestratorOptions) {
  const { audio, video, shadow, queue, panels, search, hitContext, currentMediaIsVideo, currentMediaSongId, setError } =
    options;
  const timelineEditGuard = useTimelineEditGuard();

  const playResult = async (hit: SearchHitItem, playOptions?: { isAutoAdvance?: boolean }) => {
    await audio.playResult(hit, playOptions);
  };

  const playSongById = async (songId: string, playOptions?: { isAutoAdvance?: boolean }) => {
    await playResult({ songId, time: 0, rawText: '', mediaKind: 'audio', tokens: [] }, playOptions);
  };

  const playTrackById = async (songId: string, index: number, playOptions?: { isAutoAdvance?: boolean }) => {
    queue.setPlaybackTargetTrackIndex(index);
    await playSongById(songId, playOptions);
  };

  /** 播放/暂停按钮与当前行点击共用的唯一出口（视频时调 `toggleVideo`）。 */
  function toggleCurrentMedia(): void {
    if (currentMediaIsVideo.value) {
      video.toggleVideo();
      return;
    }
    void audio.togglePlay();
  }

  /** 曲目队列条目（含不可取源条目）的唯一播放入口。 */
  const playTrackQueueEntry = async (
    entry: TrackQueueEntry,
    index: number,
    playOptions?: { isAutoAdvance?: boolean }
  ) => {
    if (!entry.playable) {
      setError(unplayableTrackMessage(entry));
      return;
    }
    if (
      isCurrentPlaybackTarget({
        targetSongId: entry.songId,
        currentSongId: currentMediaSongId.value,
        targetQueueIndex: index,
        currentQueueIndex: queue.currentQueueIndex.value
      })
    ) {
      toggleCurrentMedia();
      return;
    }
    await playTrackById(entry.songId, index, playOptions);
  };

  /**
   * 列表点击 → 装载曲目队列并立即播放目标曲。
   */
  const playTrackQueue = async (payload: PlayTrackQueuePayload) => {
    if (
      isCurrentPlaybackTarget({
        targetSongId: payload.targetSongId,
        currentSongId: currentMediaSongId.value
      })
    ) {
      toggleCurrentMedia();
      return;
    }
    queue.replaceFromTracks(payload.entries, payload.source);
    const index =
      payload.targetIndex !== undefined &&
      payload.targetIndex >= 0 &&
      payload.targetIndex < payload.entries.length &&
      payload.entries[payload.targetIndex]?.songId === payload.targetSongId
        ? payload.targetIndex
        : payload.entries.findIndex((entry) => entry.songId === payload.targetSongId);
    if (index < 0) {
      return;
    }
    const entry = payload.entries[index];
    if (!entry) {
      return;
    }
    if (!entry.playable) {
      setError(unplayableTrackMessage(entry));
      return;
    }
    await playTrackById(entry.songId, index);
  };

  /**
   * 入队播放某个队列条目的**唯一分派点**（design §3.2）。
   */
  const playQueueEntry = async (hit: SearchHitItem, playOptions?: { isAutoAdvance?: boolean }) => {
    if (hit.mediaKind !== 'video') {
      await playResult(hit, playOptions);
      return;
    }

    const leaveReason = playOptions?.isAutoAdvance ? 'auto-song-switch' : 'manual-song-switch';
    if (!(await timelineEditGuard.confirmLeave(leaveReason))) {
      return;
    }
    options.onBeforeSwitchToVideo?.();

    queue.setCursorToHit(hit);
    const openedHere = !panels.isNowPlayingOpen.value;
    if (openedHere) {
      panels.openNowPlaying();
    }
    await nextTick();
    await video.playVideoLine(hit.songId, hit.time);
    if (openedHere) {
      panels.openNowPlaying();
    }
  };

  const playNext = async (playOptions?: { isAutoAdvance?: boolean }) => {
    if (!queue.canPlayNext.value) {
      return;
    }
    const nextIndex = queue.currentQueueIndex.value + 1;
    let target = queue.playbackQueue.value[nextIndex];
    if (!target) {
      if (!queue.canLoadMoreHits.value) {
        return;
      }
      try {
        const newIndex = await queue.loadNextHitPage();
        if (newIndex === null) {
          return;
        }
        target = queue.playbackQueue.value[newIndex];
      } catch (loadError) {
        const message = loadError instanceof Error && loadError.message ? loadError.message : '';
        const fallback = t('player.playback.loadNextPageFailed');
        setError(
          message && message !== fallback
            ? t('player.playback.loadNextPageFailedWithReason', { reason: message })
            : fallback
        );
        return;
      }
    }
    if (!target) {
      return;
    }
    if (target.mode === 'tracks') {
      await playTrackQueueEntry(target, nextIndex, playOptions);
      return;
    }
    await playQueueEntry(target, playOptions);
  };

  const playPrevious = async () => {
    if (!queue.canPlayPrevious.value) {
      return;
    }
    const previousIndex = queue.currentQueueIndex.value - 1;
    const target = queue.playbackQueue.value[previousIndex];
    if (!target) {
      return;
    }
    if (target.mode === 'tracks') {
      await playTrackQueueEntry(target, previousIndex);
      return;
    }
    await playQueueEntry(target);
  };

  /**
   * 主 `<audio>` 自然结束的唯一自动推进收口。
   */
  const onAudioEnded = async () => {
    const audioElement = audio.audioPlayer.value;
    const currentEntry = queue.currentEntry.value;
    if (
      !audioElement ||
      !currentEntry ||
      !isSameAudioUrl(audioElement.currentSrc, getSongAudioUrl(currentEntry.songId))
    ) {
      return;
    }
    if (
      !shouldAutoAdvanceTrackQueue({
        mode: queue.queueMode.value,
        currentIndex: queue.currentQueueIndex.value,
        queueLength: queue.playbackQueue.value.length,
        currentEntrySongId: currentEntry.songId,
        endedSongId: audio.playingSongId.value
      })
    ) {
      return;
    }
    await playNext({ isAutoAdvance: true });
  };

  /** 搜索结果卡片上的 ▶：装载该次搜索的播放队列 → 游标落到该歌首条命中 → 从 0 秒播放整曲。 */
  const playSongFromSearchResults = async (songId: string, mediaKind: MediaKind = 'audio') => {
    if (mediaKind === 'video') {
      if (!(await timelineEditGuard.confirmLeave('manual-song-switch'))) {
        return;
      }
      options.onBeforeSwitchToVideo?.();
    }
    queue.replaceFromResults(
      search.results.value,
      searchQueueSource(search.queryMeta.value?.word ?? search.searchQuery.value, search.mediaFilter.value),
      search.pagerSnapshot()
    );
    queue.alignCursorToSongStart(songId);
    if (mediaKind === 'video') {
      await video.playVideoLine(songId, 0);
      return;
    }
    await playSongById(songId);
  };

  /** 播放队列卡片上的 ▶：队列已在位，游标落到该歌首条命中 → 从 0 秒播放整曲。 */
  const playQueueSong = async (songId: string) => {
    queue.alignCursorToSongStart(songId);
    const entry = queue.currentEntry.value;
    if (!entry) {
      return;
    }
    if (entry.mode === 'tracks') {
      await playTrackById(entry.songId, queue.currentQueueIndex.value);
      return;
    }
    if (entry.mediaKind === 'video') {
      if (!(await timelineEditGuard.confirmLeave('manual-song-switch'))) {
        return;
      }
      options.onBeforeSwitchToVideo?.();
      queue.setCursorToHit(entry);
      await video.playVideoLine(songId, 0);
      return;
    }
    await playSongById(songId);
  };

  /** 试听命中窗口里的某一行（含命中行自身）。**不触碰任何全局播放状态。** */
  const playHitLine = (time: number) => {
    const target = hitContext.buildPreviewTarget(time);
    if (!target) {
      return;
    }
    shadow.playSingleLine(target.start, target.end, target.key, target.songId);
  };

  const hitSongId = () => hitContext.selectedHit.value?.songId ?? '';

  const playHitLineSingle = (startSec: number, endSec: number | null, key: string) =>
    shadow.playSingleLine(startSec, endSec, key, hitSongId());

  const loopHitLineSingle = (startSec: number, endSec: number | null, key: string) =>
    shadow.loopSingleLine(startSec, endSec, key, hitSongId());

  const playHitLines = (segments: { start: number; end: number | null }[], key: string) =>
    shadow.playMultipleSegments(segments, key, hitSongId());

  const loopHitLines = (segments: { start: number; end: number | null }[], key: string) =>
    shadow.loopMultipleSegments(segments, key, hitSongId());

  let hitSelectionToken = 0;

  const selectSearchHit = async (hit: SearchHitItem & { songId: string }) => {
    const token = (hitSelectionToken += 1);
    await hitContext.selectHit(hit);

    if (token !== hitSelectionToken) {
      return;
    }

    if (hit.mediaKind === 'video') {
      const target = hitContext.buildPreviewTarget(hit.time);
      if (!target) {
        return;
      }
      await video.previewVideoLine(target.songId, target.start, target.end, target.key);
      return;
    }

    void video.endPreview();
    playHitLine(hit.time);
  };

  /**
   * 命中 → 全局播放（唯一显式入口；界面文案是「入队播放」，ADR-0032）。
   */
  const playSearchHitGlobally = async (hit: SearchHitItem & { songId: string }) => {
    void hitContext.selectHit(hit);
    queue.replaceFromResults(
      search.results.value,
      searchQueueSource(search.queryMeta.value?.word ?? search.searchQuery.value, search.mediaFilter.value),
      search.pagerSnapshot()
    );
    await playQueueEntry({ ...hit });
    panels.openNowPlaying();
  };

  const seekToLyricTime = (time: number) => {
    void audio.onLyricLineClick(time);
  };

  /** 进度条拖动：在音频/视频之间切换执行者。 */
  const onPlayerSeek = (event: Event) => {
    if (currentMediaIsVideo.value) {
      const target = event.target as HTMLInputElement;
      video.seekVideo(Number(target.value));
      return;
    }
    audio.onSeek(event);
  };

  // 歌词面板侧的单句播放目标恒为「当前播放歌曲」（ADR-0023），且按临时时间偏移对齐实际音频（ADR-0087）。
  const getCurrentOffset = () => options.getTemporaryLyricOffset?.() ?? 0;

  const playSingleLine = (startSec: number, endSec: number | null, key: string) => {
    const shifted = applyTemporaryOffsetToSegment(startSec, endSec, getCurrentOffset());
    shadow.playSingleLine(shifted.start, shifted.end, key, audio.playingSongId.value);
  };

  const loopSingleLine = (startSec: number, endSec: number | null, key: string) => {
    const shifted = applyTemporaryOffsetToSegment(startSec, endSec, getCurrentOffset());
    shadow.loopSingleLine(shifted.start, shifted.end, key, audio.playingSongId.value);
  };

  const playMultipleSegments = (segments: { start: number; end: number | null }[], key: string) => {
    const currentOffset = getCurrentOffset();
    const shiftedSegments = segments.map((segment) =>
      applyTemporaryOffsetToSegment(segment.start, segment.end, currentOffset)
    );
    shadow.playMultipleSegments(shiftedSegments, key, audio.playingSongId.value);
  };

  const loopMultipleSegments = (segments: { start: number; end: number | null }[], key: string) => {
    const currentOffset = getCurrentOffset();
    const shiftedSegments = segments.map((segment) =>
      applyTemporaryOffsetToSegment(segment.start, segment.end, currentOffset)
    );
    shadow.loopMultipleSegments(shiftedSegments, key, audio.playingSongId.value);
  };

  return {
    playResult,
    playSongById,
    playTrackQueueEntry,
    playTrackQueue,
    playQueueEntry,
    playNext,
    playPrevious,
    onAudioEnded,
    playSongFromSearchResults,
    playQueueSong,
    playHitLineSingle,
    loopHitLineSingle,
    playHitLines,
    loopHitLines,
    selectSearchHit,
    playSearchHitGlobally,
    seekToLyricTime,
    toggleCurrentMedia,
    onPlayerSeek,
    playSingleLine,
    loopSingleLine,
    playMultipleSegments,
    loopMultipleSegments
  };
}
