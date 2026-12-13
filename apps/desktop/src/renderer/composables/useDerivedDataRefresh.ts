import { onBeforeUnmount, onMounted, watch, type Ref } from 'vue';
import {
  WORD_STATS_EN_INITIALS,
  WORD_STATS_JA_INITIALS,
  WORD_STATS_KO_INITIALS,
  WORD_STATS_OTHER_INITIAL,
  isWordStatsLanguage
} from '@okashi/core';
import type { PlaybackQueueEntry } from '@shared/types/playbackQueue.js';
import type { WordStatsLanguage, WordStatsPosFilter, WordStatsScope, WordStatsSort } from '@shared/types/wordStats.js';
import type { ViewId } from '../types/ui.js';
import { applyLibraryUpdatedPayload, syncCorpusRevision } from './useLibraryRevision.js';
import type { LoadWordStatsOptions } from './useWordStats.js';

// ── 曲库派生数据的刷新（ADR-0018）────────────────────────────────────────────
// 本模块只负责「界面层什么时候去重取」：缓存签名/版本归属在 useWordStats 自己的缓存里，
// 版本推进的广播在 useLibraryRevision 里。

interface UseDerivedDataRefreshOptions {
  currentView: Ref<ViewId>;
  isRebuilding: Ref<boolean>;
  /** 当前播放队列（scope=playlist 时的取词范围）。 */
  playbackQueue: Readonly<Ref<PlaybackQueueEntry[]>>;
  wordStatsScope: Ref<WordStatsScope>;
  wordStatsLanguage: Ref<WordStatsLanguage>;
  wordStatsPosFilter: Ref<WordStatsPosFilter>;
  wordStatsSort: Ref<WordStatsSort>;
  wordStatsInitial: Ref<string | null>;
  wordStatsSingleOnly: Ref<boolean>;
  currentMediaSongId: Ref<string>;
  loadWordStats: (options: LoadWordStatsOptions) => void | Promise<void>;
  loadMoreWordStats: () => void | Promise<void>;
  invalidatePlaylistWordStatsCache: () => void;
  invalidateMediaWordStatsCache: () => void;
  refreshSongs: () => void | Promise<void>;
  invalidateNowPlayingMetadata?: () => void;
  /**
   * 在线歌单或 WebDAV 连接删除完成后重跑当前搜索（ADR-0042 / ADR-0067）。
   * 事件订阅仍然只有本模块一份；useSearch 不另开 IPC 监听。
   */
  refreshSearchAfterRemoteDelete?: () => void | Promise<void>;
}

const JA_INITIALS: ReadonlySet<string> = new Set(WORD_STATS_JA_INITIALS);
const EN_INITIALS: ReadonlySet<string> = new Set(WORD_STATS_EN_INITIALS);
const KO_INITIALS: ReadonlySet<string> = new Set(WORD_STATS_KO_INITIALS);

export function useDerivedDataRefresh(options: UseDerivedDataRefreshOptions) {
  const collectQueueSongIds = () => [...new Set(options.playbackQueue.value.map((item) => item.songId))];
  const queueSignature = () => collectQueueSongIds().join('\u001f');
  const isWordStatsViewActive = () => options.currentView.value === 'word-stats';

  const currentLoadOptions = (overrides: Partial<LoadWordStatsOptions> = {}): LoadWordStatsOptions => ({
    scope: options.wordStatsScope.value,
    language: options.wordStatsLanguage.value,
    pos: options.wordStatsPosFilter.value,
    sort: options.wordStatsSort.value,
    initial: options.wordStatsInitial.value,
    singleOnly: options.wordStatsSingleOnly.value,
    songIds: collectQueueSongIds(),
    songId: options.currentMediaSongId.value,
    ...overrides
  });

  const loadCurrentWordStats = () => options.loadWordStats(currentLoadOptions());

  const reloadWordStats = () => loadCurrentWordStats();

  const onUpdateWordStatsScope = (value: string) => {
    if (value !== 'library' && value !== 'playlist' && value !== 'media') {
      return;
    }
    const nextSort = value === 'media' ? 'tokenCount' : 'songCount';
    options.wordStatsSort.value = nextSort;
    void options.loadWordStats(currentLoadOptions({ scope: value, sort: nextSort }));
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
    void options.loadWordStats(currentLoadOptions({ pos: value }));
  };

  const onUpdateWordStatsLanguage = (value: string) => {
    if (!isWordStatsLanguage(value)) {
      return;
    }
    options.wordStatsLanguage.value = value;
    options.wordStatsInitial.value = null;
    void options.loadWordStats(currentLoadOptions({ language: value, initial: null }));
  };

  const onUpdateWordStatsSort = (value: string) => {
    if (value !== 'songCount' && value !== 'tokenCount') {
      return;
    }
    options.wordStatsSort.value = value;
    void options.loadWordStats(currentLoadOptions({ sort: value }));
  };

  const onUpdateWordStatsInitial = (value: string | null) => {
    let next = value === null || value === '' ? null : value;
    if (next !== null) {
      const lang = options.wordStatsLanguage.value;
      if (lang === 'en' || (lang === 'zh' && next !== WORD_STATS_OTHER_INITIAL)) {
        next = next.toUpperCase();
      }
      const allowed =
        lang === 'ja'
          ? JA_INITIALS.has(next) || next === WORD_STATS_OTHER_INITIAL
          : lang === 'ko'
            ? KO_INITIALS.has(next) || next === WORD_STATS_OTHER_INITIAL
            : lang === 'zh'
              ? EN_INITIALS.has(next) || next === WORD_STATS_OTHER_INITIAL
              : EN_INITIALS.has(next);
      if (!allowed) {
        return;
      }
    }
    options.wordStatsInitial.value = next;
    void options.loadWordStats(currentLoadOptions({ initial: next }));
  };

  const onUpdateWordStatsSingleOnly = (value: boolean) => {
    if (typeof value !== 'boolean') {
      return;
    }
    options.wordStatsSingleOnly.value = value;
    void options.loadWordStats(currentLoadOptions({ singleOnly: value }));
  };

  // 进入词频统计页：先对一次曲库版本（事件可能丢失，探测是兜底），再决定是否取数。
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

  // 当前媒体切换只影响 media 范围：先作废该范围缓存；若正在看 media，立即按
  // 新媒体重取（useWordStats 在请求前清空显示，避免旧歌词表短暂冒充新歌）。
  watch(options.currentMediaSongId, () => {
    options.invalidateMediaWordStatsCache();
    if (!isWordStatsViewActive() || options.wordStatsScope.value !== 'media') {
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
        if (payload.reason === 'index' || payload.reason === 'rebuild' || payload.reason === 'metadata') {
          options.invalidateNowPlayingMetadata?.();
        }
        if (payload.impact !== 'view') {
          reloadVisibleDerivedData();
        }
        if (
          payload.reason === 'remote-delete' ||
          payload.reason === 'webdav-delete' ||
          payload.reason === 'online-visibility'
        ) {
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
    onUpdateWordStatsInitial,
    onUpdateWordStatsSingleOnly,
    enterWordStatsView
  };
}
