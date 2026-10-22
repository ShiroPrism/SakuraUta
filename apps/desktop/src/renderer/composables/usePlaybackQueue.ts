import { computed, ref } from 'vue';
import { stripMediaPrefix } from '@okashi/core';
import type { GroupedSearchResult, SearchHitItem } from '@shared/types/search.js';
import type {
  HitQueueEntry,
  PlaybackQueue,
  PlaybackQueueEntry,
  PlaybackQueueSource,
  TrackQueueEntry
} from '@shared/types/playbackQueue.js';
import { parseSongIdFallback } from '../utils/songId.js';

interface UsePlaybackQueueOptions {
  /** 运行时读取当前播放命中（播放器状态在本模块之后创建）。 */
  getPlayingHit: () => SearchHitItem | null;
  /** 运行时播放某个队列条目（播放器动作在本模块之后创建）。 */
  playEntry: (hit: SearchHitItem) => Promise<void>;
  /** 曲目队列条目的播放回调；游标落点仍由本模块持有。 */
  playTrackEntry: (entry: TrackQueueEntry, index: number) => Promise<void>;
}

/**
 * 自持播放队列 + 队列游标。
 *
 * 任意时刻只有一条活动队列，用判别联合区分「搜索命中句」与「列表曲目快照」。
 * 整体替换、会话内存在、不持久化；两个呈现面、上/下一条与词频 songIds 投影
 * 全部消费这同一个 owner。
 */

const buildQueueFromResults = (searchResults: GroupedSearchResult[]): HitQueueEntry[] =>
  searchResults.flatMap((song) =>
    song.hits.map((hit) => ({
      ...hit,
      mode: 'hits' as const,
      songId: song.songId,
      // 远程条目（ADR-0042）优先用主进程解析的展示标题；本地条目沿用既有
      // 「剥 `video:` 前缀 → `artist - title` 兜底解析」路径（行为逐字不变）。
      songTitle: song.displayTitle ?? parseSongIdFallback(stripMediaPrefix(song.songId)).title,
      displayTitle: song.displayTitle,
      displayArtist: song.displayArtist
    }))
  );

export function usePlaybackQueue(options: UsePlaybackQueueOptions) {
  const activeQueue = ref<PlaybackQueue>({
    mode: 'hits',
    source: { kind: 'search', label: '' },
    entries: []
  });
  const currentQueueIndex = ref(-1);
  /**
   * 曲目播放的目标下标。只供 `findQueueIndex` 在 `playResult` 的乐观写入里识别
   * 「这次请求指向快照中的哪一项」；它不是第二份游标 —— 真正的落点仍写 `currentQueueIndex`。
   *
   * 这样 `playResult` 在失败回滚时仍能回到起播前的游标（而不是把失败目标当成旧值）。
   */
  const pendingTrackIndex = ref<number | null>(null);

  /** 兼容投影：消费者仍按条目数组读取，但模式与来源只在 `activeQueue` 上有一份。 */
  const playbackQueue = computed<PlaybackQueueEntry[]>(() => activeQueue.value.entries);
  const queueMode = computed(() => activeQueue.value.mode);
  const queueSource = computed<PlaybackQueueSource>(() => activeQueue.value.source);
  const currentEntry = computed<PlaybackQueueEntry | null>(
    () => activeQueue.value.entries[currentQueueIndex.value] ?? null
  );

  /**
   * 命中队列按 `songId + time`；曲目队列按「下标优先 + songId」。
   *
   * `useAudioPlayer.playResult` 只拿得到播放目标（`songId` + `time=0`），拿不到曲目下标，
   * 所以曲目模式先认组合根在起播前登记的目标下标，再认当前游标所指的那一项，最后退到首个同 songId。
   * 这样同一首歌在快照里出现多次时，不会把游标误写到第一个重复项。
   */
  const findQueueIndex = (target: SearchHitItem, preferredIndex?: number) => {
    if (activeQueue.value.mode === 'hits') {
      return activeQueue.value.entries.findIndex((item) => item.songId === target.songId && item.time === target.time);
    }

    const requestedIndex = preferredIndex ?? pendingTrackIndex.value;
    if (
      requestedIndex !== null &&
      requestedIndex !== undefined &&
      requestedIndex >= 0 &&
      requestedIndex < activeQueue.value.entries.length &&
      activeQueue.value.entries[requestedIndex]?.songId === target.songId
    ) {
      return requestedIndex;
    }
    const current = activeQueue.value.entries[currentQueueIndex.value];
    if (current?.songId === target.songId) {
      return currentQueueIndex.value;
    }
    return activeQueue.value.entries.findIndex((item) => item.songId === target.songId);
  };

  const canPlayPrevious = computed(() => {
    const queueLength = playbackQueue.value.length;
    return queueLength > 0 && currentQueueIndex.value > 0 && currentQueueIndex.value < queueLength;
  });

  const canPlayNext = computed(() => {
    const queueLength = playbackQueue.value.length;
    return queueLength > 0 && currentQueueIndex.value >= 0 && currentQueueIndex.value < queueLength - 1;
  });

  // Whether a current queue entry exists. Bound to currentQueueIndex validity
  // instead of the audio play/pause state so highlight and remove protection
  // stay correct while paused.
  const hasCurrentQueueItem = computed(() => currentQueueIndex.value >= 0);

  /** 搜索入口整体替换为命中队列；正在播放的命中在新队列里的位置重新对齐。 */
  const replaceFromResults = (searchResults: GroupedSearchResult[], source: PlaybackQueueSource) => {
    activeQueue.value = {
      mode: 'hits',
      source,
      entries: buildQueueFromResults(searchResults)
    };
    currentQueueIndex.value = -1;
    pendingTrackIndex.value = null;

    const playingHit = options.getPlayingHit();
    if (playingHit) {
      currentQueueIndex.value = findQueueIndex(playingHit);
    }
  };

  /** 列表入口整体替换为曲目快照；真正的落点由显式播放动作在起播前写入。 */
  const replaceFromTracks = (entries: TrackQueueEntry[], source: PlaybackQueueSource) => {
    activeQueue.value = {
      mode: 'tracks',
      source,
      entries: entries.map((entry) => ({ ...entry, mode: 'tracks' }))
    };
    currentQueueIndex.value = -1;
    pendingTrackIndex.value = null;
  };

  const playQueueItem = async (index: number) => {
    const entry = activeQueue.value.entries[index];
    if (!entry) {
      return;
    }
    if (entry.mode === 'tracks') {
      await options.playTrackEntry(entry, index);
      return;
    }
    await options.playEntry(entry);
  };

  const removeQueueItem = (index: number) => {
    // 曲目队列是只读快照；移除只属于命中队列。
    if (activeQueue.value.mode !== 'hits') {
      return;
    }
    if (index < 0 || index >= activeQueue.value.entries.length) {
      return;
    }
    // The current entry cannot be removed (the panel also hides its remove button).
    if (index === currentQueueIndex.value) {
      return;
    }
    if (index < currentQueueIndex.value) {
      currentQueueIndex.value -= 1;
    }
    activeQueue.value.entries.splice(index, 1);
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
  const alignCursorToSongStart = (songId: string, preferredIndex?: number) => {
    let index: number;
    if (
      activeQueue.value.mode === 'tracks' &&
      preferredIndex !== undefined &&
      preferredIndex >= 0 &&
      preferredIndex < activeQueue.value.entries.length &&
      activeQueue.value.entries[preferredIndex]?.songId === songId
    ) {
      index = preferredIndex;
    } else {
      index = activeQueue.value.entries.findIndex((entry) => entry.songId === songId);
    }
    if (index >= 0) {
      currentQueueIndex.value = index;
    }
  };

  /**
   * 登记下一次曲目播放的目标下标（组合根在可播检查通过后、起播前调用）。
   * 不直接写游标：乐观写入、成功后的清空与失败回滚统一由 `useAudioPlayer.playResult` 负责。
   */
  const setPlaybackTargetTrackIndex = (index: number) => {
    if (activeQueue.value.mode !== 'tracks') {
      return;
    }
    if (index < 0 || index >= activeQueue.value.entries.length) {
      return;
    }
    pendingTrackIndex.value = index;
  };

  /**
   * 播放器拒绝请求时释放本次曲目目标下标。
   * 不释放的话，下一次同曲目的请求即使换了位置也会复用陈旧下标。
   */
  const clearPlaybackTargetTrackIndex = () => {
    pendingTrackIndex.value = null;
  };

  /** 曲目请求成功起播后释放目标下标，避免下一次同曲目请求复用旧位置。 */
  const consumePlaybackTargetTrackIndex = () => {
    pendingTrackIndex.value = null;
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
    if (activeQueue.value.mode !== 'hits') {
      return;
    }
    const index = findQueueIndex(hit);
    if (index >= 0) {
      currentQueueIndex.value = index;
    }
  };

  return {
    activeQueue,
    playbackQueue,
    currentQueueIndex,
    queueMode,
    queueSource,
    currentEntry,
    findQueueIndex,
    canPlayPrevious,
    canPlayNext,
    hasCurrentQueueItem,
    replaceFromResults,
    replaceFromTracks,
    playQueueItem,
    removeQueueItem,
    alignCursorToSongStart,
    setPlaybackTargetTrackIndex,
    clearPlaybackTargetTrackIndex,
    consumePlaybackTargetTrackIndex,
    setCursorToHit
  };
}
