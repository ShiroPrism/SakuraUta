import { computed, ref } from 'vue';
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
      songTitle: parseSongIdFallback(song.songId).title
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

  return {
    playbackQueue,
    currentQueueIndex,
    findQueueIndex,
    canPlayPrevious,
    canPlayNext,
    hasCurrentQueueItem,
    replaceFromResults,
    playQueueItem,
    removeQueueItem
  };
}
