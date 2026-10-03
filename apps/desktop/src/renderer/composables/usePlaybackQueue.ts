import { computed, ref } from 'vue';
import { stripMediaPrefix } from '@okashi/core';
import type { GroupedSearchResult, QueueEntry, SearchHitItem } from '@shared/types/search.js';
import { parseSongIdFallback } from '../utils/songId.js';

interface UsePlaybackQueueOptions {
  /** 运行时读取当前播放命中（播放器状态在本模块之后创建）。 */
  getPlayingHit: () => SearchHitItem | null;
  /** 运行时播放某个队列条目（播放器动作在本模块之后创建）。 */
  playEntry: (hit: SearchHitItem) => Promise<void>;
}

/**
 * 自持播放队列（subtask C）+ 队列游标。
 *
 * 队列曾经是搜索结果的 computed 摊平；现在是自持有 ref，每次搜索整体替换，
 * 因此队列面板可以删条目而不触碰搜索结果数据。游标随队列一起归本模块所有——
 * 删条目会引起游标平移（`currentQueueIndex -= 1`），播放器只读写传入的 ref。
 */

const buildQueueFromResults = (searchResults: GroupedSearchResult[]): QueueEntry[] =>
  searchResults.flatMap((song) =>
    song.hits.map((hit) => ({
      ...hit,
      songId: song.songId,
      // 远程条目（ADR-0042）优先用主进程解析的展示标题；本地条目沿用既有
      // 「剥 `video:` 前缀 → `artist - title` 兜底解析」路径（行为逐字不变）。
      songTitle: song.displayTitle ?? parseSongIdFallback(stripMediaPrefix(song.songId)).title,
      displayTitle: song.displayTitle,
      displayArtist: song.displayArtist
    }))
  );

export function usePlaybackQueue(options: UsePlaybackQueueOptions) {
  const playbackQueue = ref<QueueEntry[]>([]);
  const currentQueueIndex = ref(-1);

  const findQueueIndex = (target: SearchHitItem) =>
    playbackQueue.value.findIndex((item) => item.songId === target.songId && item.time === target.time);

  const canPlayPrevious = computed(() => currentQueueIndex.value > 0);

  const canPlayNext = computed(() => {
    const queueLength = playbackQueue.value.length;
    return queueLength > 0 && currentQueueIndex.value >= 0 && currentQueueIndex.value < queueLength - 1;
  });

  // Whether a current queue entry exists. Bound to currentQueueIndex validity
  // instead of the audio play/pause state so highlight and remove protection
  // stay correct while paused.
  const hasCurrentQueueItem = computed(() => currentQueueIndex.value >= 0);

  /** 每次搜索完成整体替换队列；正在播放的条目在新队列里的位置重新对齐。 */
  const replaceFromResults = (searchResults: GroupedSearchResult[]) => {
    playbackQueue.value = buildQueueFromResults(searchResults);

    const playingHit = options.getPlayingHit();
    if (playingHit) {
      currentQueueIndex.value = findQueueIndex(playingHit);
    }
  };

  const playQueueItem = async (index: number) => {
    const entry = playbackQueue.value[index];
    if (!entry) {
      return;
    }
    await options.playEntry(entry);
  };

  const removeQueueItem = (index: number) => {
    if (index < 0 || index >= playbackQueue.value.length) {
      return;
    }
    // The current entry cannot be removed (the panel also hides its remove button).
    if (index === currentQueueIndex.value) {
      return;
    }
    if (index < currentQueueIndex.value) {
      currentQueueIndex.value -= 1;
    }
    playbackQueue.value.splice(index, 1);
  };

  /**
   * 游标回落到某首歌在队列里的**第一条命中**。
   *
   * 专供"从 0 秒整曲播放"（搜索结果卡片与播放队列卡片上的歌级播放按钮）：这种播放没有命中句身份，
   * `findQueueIndex` 的 `songId + time` 双键必然失配（队列里通常没有 `time === 0` 的项），
   * 游标会被 `useAudioPlayer.playResult` 写成 -1 —— 于是当前项高亮消失、`canPlayNext`/`canPlayPrevious`
   * 双双为假（底部播放条的「上一条/下一条」直接变灰）。这里显式给"正在播的这首歌"一个落点。
   *
   * ⚠️ 命中句序列的语义没有改变：游标仍然指向某条命中（该歌的第一条），上/下一条仍沿命中句走。
   */
  const alignCursorToSongStart = (songId: string) => {
    const index = playbackQueue.value.findIndex((entry) => entry.songId === songId);
    if (index >= 0) {
      currentQueueIndex.value = index;
    }
  };

  /**
   * 把游标挪到某个命中（**视频分支专用**）。
   *
   * 音频侧不需要它：`useAudioPlayer.playResult` 在第一个 `await` 之前就把
   * `currentPlayingHit` 与游标一起乐观写好（ADR-0026 的「请求即落点」）。
   * 视频走 `useVideoPlayer.playVideoLine`，它只写自己的身份（`currentVideoHit`），
   * 而游标归本模块所有 —— 所以视频分支必须由调用方显式调一次本函数。
   *
   * ⚠️ 别把它变成"两处都写"：音频分支再写一次会与乐观写入重复，且失败回滚口径会分叉。
   */
  const setCursorToHit = (hit: SearchHitItem) => {
    const index = findQueueIndex(hit);
    if (index >= 0) {
      currentQueueIndex.value = index;
    }
  };

  return {
    playbackQueue,
    currentQueueIndex,
    findQueueIndex,
    canPlayPrevious,
    canPlayNext,
    hasCurrentQueueItem,
    replaceFromResults,
    playQueueItem,
    removeQueueItem,
    alignCursorToSongStart,
    setCursorToHit
  };
}
