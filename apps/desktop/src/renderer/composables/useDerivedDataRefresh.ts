import { onBeforeUnmount, onMounted, watch, type Ref } from 'vue';
import type { PlaybackQueueEntry } from '@shared/types/playbackQueue.js';
import type { WordStatsLanguage, WordStatsPosFilter, WordStatsScope, WordStatsSort } from '@shared/types/wordStats.js';
import type { ViewId } from '../types/ui.js';
import { applyLibraryUpdatedPayload, syncCorpusRevision } from './useLibraryRevision.js';

// ── 曲库派生数据的刷新（ADR-0018）────────────────────────────────────────────
// 词频统计等派生数据都来自当前曲库。音乐库路径由 D:\Music\jp 改为 F:\music\jp
// 后，查询参数（scope=library 时 songIds 恒为空）一字未变，此前缓存签名认为「同参、
// 可复用」，于是旧库数据被无限期沿用——曲库版本（useLibraryRevision）就是补上的那一维。
//
// 本模块只负责「界面层什么时候去重取」：缓存签名/版本归属在 useWordStats 自己的缓存里，
// 版本推进的广播在 useLibraryRevision 里。

interface UseDerivedDataRefreshOptions {
  currentView: Ref<ViewId>;
  isRebuilding: Ref<boolean>;
  /** 当前播放队列（scope=playlist 时的取词范围）。 */
  playbackQueue: Readonly<Ref<PlaybackQueueEntry[]>>;
  wordStatsScope: Ref<WordStatsScope>;
  /** 词频统计语言；测试 / 旧调用可缺省（useWordStats 会保留当前语言）。 */
  wordStatsLanguage?: Ref<WordStatsLanguage>;
  wordStatsPosFilter: Ref<WordStatsPosFilter>;
  wordStatsSort: Ref<WordStatsSort>;
  currentMediaSongId: Ref<string>;
  loadWordStats: (
    scope: WordStatsScope,
    posFilter: WordStatsPosFilter,
    songIds: string[],
    sort: WordStatsSort,
    mediaSongId: string,
    language?: WordStatsLanguage
  ) => void | Promise<void>;
  loadMoreWordStats: () => void | Promise<void>;
  invalidatePlaylistWordStatsCache: () => void;
  invalidateMediaWordStatsCache: () => void;
  refreshSongs: () => void | Promise<void>;
  /**
   * 在线歌单或 WebDAV 连接删除完成后重跑当前搜索（ADR-0042 / ADR-0067）。
   * 事件订阅仍然只有本模块一份；useSearch 不另开 IPC 监听。
   */
  refreshSearchAfterRemoteDelete?: () => void | Promise<void>;
}

export function useDerivedDataRefresh(options: UseDerivedDataRefreshOptions) {
  const collectQueueSongIds = () => [...new Set(options.playbackQueue.value.map((item) => item.songId))];
  const queueSignature = () => collectQueueSongIds().join(',');
  const isWordStatsViewActive = () => options.currentView.value === 'word-stats';
  const currentWordStatsLanguage = (): WordStatsLanguage | undefined => options.wordStatsLanguage?.value;

  const loadCurrentWordStats = () =>
    options.loadWordStats(
      options.wordStatsScope.value,
      options.wordStatsPosFilter.value,
      collectQueueSongIds(),
      options.wordStatsSort.value,
      options.currentMediaSongId.value,
      currentWordStatsLanguage()
    );

  const reloadWordStats = () => {
    return loadCurrentWordStats();
  };

  const onUpdateWordStatsScope = (value: string) => {
    if (value !== 'library' && value !== 'playlist' && value !== 'media') {
      return;
    }
    const nextSort = value === 'media' ? 'tokenCount' : 'songCount';
    options.wordStatsSort.value = nextSort;
    void options.loadWordStats(
      value,
      options.wordStatsPosFilter.value,
      collectQueueSongIds(),
      nextSort,
      options.currentMediaSongId.value,
      currentWordStatsLanguage()
    );
  };

  const onUpdateWordStatsPosFilter = (value: string) => {
    if (
      value !== 'content' &&
      value !== 'noun' &&
      value !== 'verb' &&
      value !== 'adjective' &&
      value !== 'adverb' &&
      value !== 'all'
    ) {
      return;
    }
    options.wordStatsPosFilter.value = value;
    void options.loadWordStats(
      options.wordStatsScope.value,
      value,
      collectQueueSongIds(),
      options.wordStatsSort.value,
      options.currentMediaSongId.value,
      currentWordStatsLanguage()
    );
  };

  const onUpdateWordStatsLanguage = (value: string) => {
    if (value !== 'ja' && value !== 'en') {
      return;
    }
    if (options.wordStatsLanguage) {
      options.wordStatsLanguage.value = value;
    }
    void options.loadWordStats(
      options.wordStatsScope.value,
      options.wordStatsPosFilter.value,
      collectQueueSongIds(),
      options.wordStatsSort.value,
      options.currentMediaSongId.value,
      value
    );
  };

  const onUpdateWordStatsSort = (value: string) => {
    if (value !== 'songCount' && value !== 'tokenCount') {
      return;
    }
    options.wordStatsSort.value = value;
    void loadCurrentWordStats();
  };

  // 进入歌词统计页：先对一次曲库版本（事件可能丢失，探测是兜底），再决定是否取数。
  // 重建进行中不取——重建会先清空再分批写回 lyric_tokens，此刻取到的是半量数据；
  // 重建结束由 isRebuilding 落回 false 触发补取。
  const enterWordStatsView = async () => {
    await syncCorpusRevision();
    if (options.isRebuilding.value) {
      return;
    }
    reloadWordStats();
  };

  // 曲库变更时，正在看的派生数据页需要重新取数。
  const reloadVisibleDerivedData = () => {
    if (options.currentView.value === 'word-stats') {
      if (!options.isRebuilding.value) {
        reloadWordStats();
      }
    }
  };

  // 重建结束时补一次：重建期间被跳过的加载（以及重建完成事件早于轮询落回时）在此收口。
  watch(options.isRebuilding, (next) => {
    if (!next) {
      reloadVisibleDerivedData();
    }
  });

  // 播放队列变化只影响 playlist 缓存与「当前正在看 playlist」的显示。
  // 比较去重 songIds 签名，避免同一队列的内部状态变化造成无意义重取。
  let lastQueueSignature = queueSignature();
  watch(
    () => options.playbackQueue.value.map((item) => item.songId),
    () => {
      const nextSignature = queueSignature();
      if (nextSignature === lastQueueSignature) {
        return;
      }
      lastQueueSignature = nextSignature;
      options.invalidatePlaylistWordStatsCache();
      if (isWordStatsViewActive() && options.wordStatsScope.value === 'playlist') {
        reloadWordStats();
      }
    }
  );

  // 当前媒体切换只影响 media 范围：先作废该范围缓存；若正在看 media，立即清空并按
  // 新媒体重取（useWordStats 在请求前清空显示，避免旧歌词表短暂冒充新歌）。
  watch(options.currentMediaSongId, (nextSongId) => {
    options.invalidateMediaWordStatsCache();
    if (!isWordStatsViewActive() || options.wordStatsScope.value !== 'media') {
      return;
    }
    if (!nextSongId.trim()) {
      void options.loadWordStats(
        'media',
        options.wordStatsPosFilter.value,
        [],
        options.wordStatsSort.value,
        '',
        currentWordStatsLanguage()
      );
      return;
    }
    reloadWordStats();
  });

  // 曲库变更（增量索引 / 重建 / 扫描根保存 / 时长回填 / metadata 补全完成）自动刷新歌曲列表。
  let unsubscribeLibraryUpdated: (() => void) | null = null;

  onMounted(() => {
    unsubscribeLibraryUpdated =
      window.okashi?.onLibraryUpdated?.((payload) => {
        // ADR-0018：曲库版本前进 → 各 composable 订阅的派生缓存就地作废；
        // 界面层再刷新歌曲列表与「正在看的」派生数据页。
        //
        // 0.56.1：歌曲列表**所有**事件都刷新（标题/时长是 view 事件），但派生数据页
        // 只在 catalog/tokens 时重取 —— view 事件与词频统计无关，重取只会造成闪加载。
        applyLibraryUpdatedPayload(payload);
        void options.refreshSongs();
        if (payload.impact !== 'view') {
          reloadVisibleDerivedData();
        }
        if (payload.reason === 'remote-delete' || payload.reason === 'webdav-delete') {
          void options.refreshSearchAfterRemoteDelete?.();
        }
      }) ?? null;
  });

  onBeforeUnmount(() => {
    unsubscribeLibraryUpdated?.();
    unsubscribeLibraryUpdated = null;
  });

  return {
    reloadWordStats,
    loadMoreWordStats: options.loadMoreWordStats,
    onUpdateWordStatsScope,
    onUpdateWordStatsPosFilter,
    onUpdateWordStatsSort,
    onUpdateWordStatsLanguage,
    enterWordStatsView
  };
}
