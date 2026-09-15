import { onBeforeUnmount, onMounted, watch, type Ref } from 'vue';
import type { QueueEntry } from '@shared/types/search.js';
import type { WordStatsPosFilter, WordStatsScope } from '@shared/types/wordStats.js';
import type { ViewId } from '../types/ui.js';
import { applyLibraryUpdatedPayload, syncCorpusRevision } from './useLibraryRevision.js';

// ── 曲库派生数据的刷新（ADR-0018）────────────────────────────────────────────
// 词频统计与五十音单词全集都来自当前曲库。音乐库路径由 D:\Music\jp 改为 F:\music\jp
// 后，查询参数（scope=library 时 songIds 恒为空）一字未变，此前缓存签名认为「同参、
// 可复用」，于是旧库数据被无限期沿用——曲库版本（useLibraryRevision）就是补上的那一维。
//
// 本模块只负责「界面层什么时候去重取」：缓存签名/版本归属在 useWordStats、useGojuuon
// 各自的缓存里，版本推进的广播在 useLibraryRevision 里。

interface UseDerivedDataRefreshOptions {
  currentView: Ref<ViewId>;
  isRebuilding: Ref<boolean>;
  /** 当前播放队列（scope=playlist 时的取词范围）。 */
  playbackQueue: Ref<QueueEntry[]>;
  wordStatsScope: Ref<WordStatsScope>;
  wordStatsPosFilter: Ref<WordStatsPosFilter>;
  loadWordStats: (scope: WordStatsScope, posFilter: WordStatsPosFilter, songIds: string[]) => void | Promise<void>;
  loadGojuuonEntries: () => void | Promise<void>;
  refreshSongs: () => void | Promise<void>;
}

export function useDerivedDataRefresh(options: UseDerivedDataRefreshOptions) {
  const collectQueueSongIds = () => [...new Set(options.playbackQueue.value.map((item) => item.songId))];

  const reloadWordStats = () => {
    void options.loadWordStats(options.wordStatsScope.value, options.wordStatsPosFilter.value, collectQueueSongIds());
  };

  const onUpdateWordStatsScope = (value: string) => {
    if (value !== 'library' && value !== 'playlist') {
      return;
    }
    void options.loadWordStats(value, options.wordStatsPosFilter.value, collectQueueSongIds());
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
    void options.loadWordStats(options.wordStatsScope.value, value, collectQueueSongIds());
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
      return;
    }
    if (options.currentView.value === 'gojuuon') {
      void options.loadGojuuonEntries();
    }
  };

  // 重建结束时补一次：重建期间被跳过的加载（以及重建完成事件早于轮询落回时）在此收口。
  watch(options.isRebuilding, (next) => {
    if (!next) {
      reloadVisibleDerivedData();
    }
  });

  // 曲库变更（增量索引 / 重建 / 时长回填 / metadata 补全完成）自动刷新歌曲列表。
  let unsubscribeLibraryUpdated: (() => void) | null = null;

  onMounted(() => {
    unsubscribeLibraryUpdated =
      window.okashi?.onLibraryUpdated?.((payload) => {
        // ADR-0018：曲库版本前进 → 各 composable 订阅的派生缓存就地作废；
        // 界面层再刷新歌曲列表与「正在看的」派生数据页。
        applyLibraryUpdatedPayload(payload);
        void options.refreshSongs();
        reloadVisibleDerivedData();
      }) ?? null;
  });

  onBeforeUnmount(() => {
    unsubscribeLibraryUpdated?.();
    unsubscribeLibraryUpdated = null;
  });

  return {
    reloadWordStats,
    onUpdateWordStatsScope,
    onUpdateWordStatsPosFilter,
    enterWordStatsView
  };
}
