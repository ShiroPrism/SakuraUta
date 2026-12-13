import { computed, ref } from 'vue';
import { stripMediaPrefix } from '@okashi/core';
import type { GroupedSearchResult, SearchHitItem, SearchPageMeta } from '@shared/types/search.js';
import type {
  HitQueueEntry,
  HitQueuePager,
  PlaybackQueue,
  PlaybackQueueEntry,
  PlaybackQueueSource,
  TrackQueueEntry
} from '@shared/types/playbackQueue.js';
import { parseSongIdFallback } from '../utils/songId.js';
import { t } from '../i18n/index.js';

interface UsePlaybackQueueOptions {
  /** 运行时读取当前播放命中（播放器状态在本模块之后创建）。 */
  getPlayingHit: () => Pick<SearchHitItem, 'songId' | 'time'> | null;
  /** 运行时播放某个队列条目（播放器动作在本模块之后创建）。 */
  playEntry: (hit: SearchHitItem) => Promise<void>;
  /** 曲目队列条目的播放回调；游标落点仍由本模块持有。 */
  playTrackEntry: (entry: TrackQueueEntry, index: number) => Promise<void>;
  /** 命中队列续页：只取数据，不写 search 状态。 */
  fetchHitPage: (pager: HitQueuePager) => Promise<{ results: GroupedSearchResult[]; page: SearchPageMeta }>;
}

/**
 * 自持播放队列 + 队列游标。
 *
 * 任意时刻只有一条活动队列，用判别联合区分「搜索命中句」与「列表曲目快照」。
 * 整体替换、会话内存在、不持久化；唯一的呈现面（全屏播放面板左栏）、上/下一条
 * 与词频 songIds 投影全部消费这同一个 owner。队列只读：两种模式都不提供移除。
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
      audioSource: song.audioSource,
      displayTitle: song.displayTitle,
      displayArtist: song.displayArtist
    }))
  );

export function usePlaybackQueue(options: UsePlaybackQueueOptions) {
  const activeQueue = ref<PlaybackQueue>({
    mode: 'hits',
    source: { kind: 'search', label: '' },
    entries: [],
    pager: null
  });
  const currentQueueIndex = ref(-1);
  const isLoadingNextPage = ref(false);
  const hitQueueLoadError = ref('');
  /** 队列整体替换的世代（UI 用）：滚动记忆按它区分新旧队列。 */
  const queueRevision = ref(0);
  /** 队列整体替换的世代：续页响应迟到时据此丢弃。 */
  let queueGeneration = 0;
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
  const findQueueIndex = (target: Pick<SearchHitItem, 'songId' | 'time'>, preferredIndex?: number) => {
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
    if (queueLength === 0 || currentQueueIndex.value < 0 || currentQueueIndex.value >= queueLength) {
      return false;
    }
    if (currentQueueIndex.value < queueLength - 1) {
      return true;
    }
    return (
      activeQueue.value.mode === 'hits' &&
      activeQueue.value.pager?.hasMore === true &&
      activeQueue.value.pager.nextCursor !== null
    );
  });

  const hitQueueHasMore = computed(
    () =>
      activeQueue.value.mode === 'hits' &&
      activeQueue.value.pager?.hasMore === true &&
      activeQueue.value.pager.nextCursor !== null
  );
  const hitQueueTotalHits = computed(() =>
    activeQueue.value.mode === 'hits' ? (activeQueue.value.pager?.totalHits ?? activeQueue.value.entries.length) : 0
  );
  const canLoadMoreHits = computed(() => hitQueueHasMore.value);

  /** 搜索入口整体替换为命中队列；正在播放的命中在新队列里的位置重新对齐。 */
  const replaceFromResults = (
    searchResults: GroupedSearchResult[],
    source: PlaybackQueueSource,
    pager: HitQueuePager | null = null
  ) => {
    queueGeneration += 1;
    queueRevision.value += 1;
    hitQueueLoadError.value = '';
    activeQueue.value = {
      mode: 'hits',
      source,
      entries: buildQueueFromResults(searchResults),
      pager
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
    queueGeneration += 1;
    queueRevision.value += 1;
    hitQueueLoadError.value = '';
    activeQueue.value = {
      mode: 'tracks',
      source,
      entries: entries.map((entry) => ({ ...entry, mode: 'tracks' as const }))
    };
    currentQueueIndex.value = -1;
    pendingTrackIndex.value = null;
  };

  /** 启动恢复持久化队列与游标（ADR-0088）。 */
  const restoreQueue = (queue: PlaybackQueue, index: number) => {
    queueGeneration += 1;
    queueRevision.value += 1;
    hitQueueLoadError.value = '';
    pendingTrackIndex.value = null;

    if (queue.mode === 'hits') {
      activeQueue.value = {
        mode: 'hits',
        source: { ...queue.source },
        entries: queue.entries.map((entry) => ({ ...entry, mode: 'hits' as const })),
        pager: queue.pager ? { ...queue.pager } : null
      };
    } else {
      activeQueue.value = {
        mode: 'tracks',
        source: { ...queue.source },
        entries: queue.entries.map((entry) => ({ ...entry, mode: 'tracks' as const }))
      };
    }

    currentQueueIndex.value =
      Number.isInteger(index) && index >= 0 && index < activeQueue.value.entries.length ? index : -1;
  };

  /**
   * 把完整歌组追加到命中队列；按 `songId + time` 去重。
   * 组粒度分页保证只追加新歌组，正常情况下不会命中已有 songId。
   */
  const appendHitGroups = (groups: GroupedSearchResult[]): number => {
    const current = activeQueue.value;
    if (current.mode !== 'hits') {
      return 0;
    }
    const incoming = buildQueueFromResults(groups);
    const seen = new Set(current.entries.map((entry) => `${entry.songId}\u0000${entry.time}`));
    const added: HitQueueEntry[] = [];
    for (const entry of incoming) {
      const key = `${entry.songId}\u0000${entry.time}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      added.push(entry);
    }
    if (added.length > 0) {
      activeQueue.value = { ...current, entries: [...current.entries, ...added] };
    }
    return added.length;
  };

  const updateHitPager = (page: SearchPageMeta) => {
    const current = activeQueue.value;
    if (current.mode !== 'hits' || !current.pager) {
      return;
    }
    activeQueue.value = {
      ...current,
      pager: {
        ...current.pager,
        nextCursor: page.nextCursor,
        hasMore: page.hasMore,
        totalHits: page.totalHits,
        revision: page.revision
      }
    };
  };

  /**
   * 命中队列续页：只追加队列，不写搜词页结果。
   * 返回第一条新条目的下标；没有新条目 / 世代已变时返回 null。
   */
  const loadNextHitPage = async (): Promise<number | null> => {
    const current = activeQueue.value;
    if (current.mode !== 'hits' || !current.pager?.hasMore || !current.pager.nextCursor || isLoadingNextPage.value) {
      return null;
    }

    const pager = current.pager;
    const generation = queueGeneration;
    isLoadingNextPage.value = true;
    hitQueueLoadError.value = '';
    try {
      const payload = await options.fetchHitPage(pager);
      if (generation !== queueGeneration) {
        return null;
      }
      const firstNewIndex = activeQueue.value.entries.length;
      const added = appendHitGroups(payload.results);
      updateHitPager(payload.page);
      return added > 0 ? firstNewIndex : null;
    } catch (error) {
      hitQueueLoadError.value = error instanceof Error ? error.message : t('player.playback.loadNextPageFailed');
      throw error;
    } finally {
      isLoadingNextPage.value = false;
    }
  };

  /** 播放队列「显示更多」的网络续页入口：错误落在 hitQueueLoadError，不向 UI 抛。 */
  const loadMoreHits = async (): Promise<number | null> => {
    try {
      return await loadNextHitPage();
    } catch {
      return null;
    }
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

  /**
   * 曲库列表刷新后就地同步活动曲目队列中对应曲目的展示元数据与封面版本，
   * 保持既有队列顺序、滚动世代（`queueRevision`）和当前游标不变。
   */
  const syncTrackMetadata = (
    songs: ReadonlyArray<{
      songId: string;
      title: string;
      artist: string;
      album: string;
      duration: number;
      modifiedAt?: number;
      fileSize?: number;
    }>
  ): boolean => {
    const current = activeQueue.value;
    if (current.mode !== 'tracks' || current.entries.length === 0 || songs.length === 0) {
      return false;
    }

    const bySongId = new Map(songs.map((song) => [song.songId, song]));
    let changed = false;
    const nextEntries = current.entries.map((entry) => {
      const latest = bySongId.get(entry.songId);
      if (!latest) {
        return entry;
      }

      const nextDurationSec = latest.duration > 0 ? latest.duration : entry.durationSec;
      const nextModifiedAt =
        typeof latest.modifiedAt === 'number' && latest.modifiedAt > 0 ? latest.modifiedAt : entry.modifiedAt;
      const nextFileSize =
        typeof latest.fileSize === 'number' && latest.fileSize > 0 ? latest.fileSize : entry.fileSize;

      if (
        entry.title === latest.title &&
        entry.artist === latest.artist &&
        entry.album === latest.album &&
        entry.durationSec === nextDurationSec &&
        entry.modifiedAt === nextModifiedAt &&
        entry.fileSize === nextFileSize
      ) {
        return entry;
      }

      changed = true;
      return {
        ...entry,
        title: latest.title,
        artist: latest.artist,
        album: latest.album,
        durationSec: nextDurationSec,
        ...(nextModifiedAt !== undefined ? { modifiedAt: nextModifiedAt } : {}),
        ...(nextFileSize !== undefined ? { fileSize: nextFileSize } : {})
      };
    });

    if (!changed) {
      return false;
    }

    activeQueue.value = {
      ...current,
      entries: nextEntries
    };
    return true;
  };

  return {
    activeQueue,
    playbackQueue,
    currentQueueIndex,
    queueMode,
    queueSource,
    queueRevision,
    currentEntry,
    findQueueIndex,
    canPlayPrevious,
    canPlayNext,
    hitQueueHasMore,
    hitQueueTotalHits,
    hitQueueLoadError,
    canLoadMoreHits,
    isLoadingNextPage,
    replaceFromResults,
    replaceFromTracks,
    restoreQueue,
    loadNextHitPage,
    loadMoreHits,
    playQueueItem,
    alignCursorToSongStart,
    setPlaybackTargetTrackIndex,
    clearPlaybackTargetTrackIndex,
    consumePlaybackTargetTrackIndex,
    setCursorToHit,
    syncTrackMetadata
  };
}
