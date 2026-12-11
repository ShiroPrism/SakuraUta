import { computed, type ComputedRef, type Ref } from 'vue';
import type { AnkiModalTarget } from '@shared/types/anki.js';
import type { MediaKind } from '@okashi/core';
import type { SearchHitItem } from '@shared/types/search.js';
import type { PlayTrackQueuePayload } from '@shared/types/playbackQueue.js';
import { t } from '../i18n/index.js';
import type { NowPlayingOpenAnimation, ThemeMode } from './useAppearance.js';
import {
  folderQueueSource,
  buildTrackQueuePayload,
  libraryQueueSource,
  onlinePlaylistQueueSource,
  type SongListPlayPayload
} from '../utils/playbackQueue.js';
import type { VideoPanelBinding } from '../types/ui.js';
import type { useAppNavigation } from './useAppNavigation.js';
import type { useAppearance } from './useAppearance.js';
import type { useAudioPlayer } from './useAudioPlayer.js';
import type { useDerivedDataRefresh } from './useDerivedDataRefresh.js';
import type { useImport } from './useImport.js';
import type { useOnlinePlaylistEntry } from './useOnlinePlaylistEntry.js';
import type { useNeteaseAccount } from './useNeteaseAccount.js';
import type { useLibraryFolders } from './useLibraryFolders.js';
import type { useLyricsDisplay } from './useLyricsDisplay.js';
import type { useRemotePlaylists } from './useRemotePlaylists.js';
import type { useSearch } from './useSearch.js';
import type { useSearchHitContext } from './useSearchHitContext.js';
import type { useAnkiProfileSettings } from './useAnkiProfileSettings.js';
import type { useSettings } from './useSettings.js';
import type { useSongList } from './useSongList.js';
import type { useTokenizer } from './useTokenizer.js';
import type { useVideoPlayer } from './useVideoPlayer.js';
import type { useVolumeTrim } from './useVolumeTrim.js';
import type { useWordStats } from './useWordStats.js';

// ── RouterView 绑定表（ADR-0021）──────────────────────────────────────────────
// 等价于原先每个 View 的 v-if 分支模板绑定：数据仍由 App.vue 的 composables 统一持有，
// 这里按路由 name 组装 props / 事件（onXxx 键，kebab 事件经 Vue camelize 匹配）下发给当前 View。
//
// 本模块只做投影：读 refs、拼 props/事件对象，不改状态、不发请求。
// 各 View 的输入面（哪些字段必填）由 View 自身的 defineProps 定义。

/** App.vue 交给绑定表的全部依赖，按子系统分组（分组即所有权）。 */
export interface ViewBindingContext {
  nav: ReturnType<typeof useAppNavigation>;
  appearance: ReturnType<typeof useAppearance>;
  search: ReturnType<typeof useSearch>;
  songLibrary: ReturnType<typeof useSongList>;
  /**
   * 曲库目录树（文件夹视图）。派生自 `songLibrary.songs/roots` 与路由 query 里的选中目录；
   * 展开态只留内存（ADR-0018 的曲库变更会经 `refreshSongs` 自动重建本树，无需新订阅）。
   */
  folders: ReturnType<typeof useLibraryFolders>;
  /** 外部歌单导入（在线歌单页弹窗的取数与进度状态；轮询生命周期见 useImport）。 */
  importer: ReturnType<typeof useImport>;
  /** 在线歌单目录（歌单视图的列表/详情取数；ADR-0042）。 */
  playlists: ReturnType<typeof useRemotePlaylists>;
  /** 在线歌单页入口编排：弹窗、账号三态与完成后的选中导航。 */
  onlinePlaylistEntry: ReturnType<typeof useOnlinePlaylistEntry>;
  /** 网易云账号的单一 owner（页头与弹窗共用）。 */
  account: ReturnType<typeof useNeteaseAccount>;
  wordStats: ReturnType<typeof useWordStats>;
  tokenizer: ReturnType<typeof useTokenizer>;
  settings: ReturnType<typeof useSettings>;
  /** Anki profile 状态控制器：设置页与制卡 payload 共用同一份全局生效映射。 */
  ankiProfileSettings: ReturnType<typeof useAnkiProfileSettings>;
  lyrics: ReturnType<typeof useLyricsDisplay>;
  /**
   * 搜索上下文（ADR-0023）：只被搜索视图消费，与播放上下文（`lyricsTimeline`）互不驱动。
   * 播放上下文的时间轴派生刻意**不**进这张表 —— 它只投影到全屏播放面板。
   */
  hitContext: ReturnType<typeof useSearchHitContext>;
  /**
   * 视频播放器状态（搜索页右栏的视频面板消费）。**只读**投影：
   * 组件内不持播放器状态，舞台注册与动作也原样从组合根注入。
   */
  video: ReturnType<typeof useVideoPlayer>;
  /**
   * 单句播放（影子播放）的活动状态。一个实例同时服务歌词面板的「播放此句」与搜索命中面板的
   * 「试听这句」—— 两处是同一能力的两个入口，不是两套状态。
   */
  linePlayback: {
    activeKey: Ref<string>;
    isPlaying: Ref<boolean>;
    isLooping: Ref<boolean>;
  };
  audio: ReturnType<typeof useAudioPlayer>;
  /**
   * 音量补偿（ADR-0040）：歌曲 / 视频 / 朗读三路的持久化校准系数（dB，0 = 恒等）。
   * 设置页读写这三个 ref；composed 电平（主控 × 10^(dB/20)）由 App.vue 直接注入播放器，不经这张表。
   * 单句播放的影子没有独立旋钮 —— 它共享 owner 导出的同一个 `audio.songVolume`。
   */
  volumeTrim: ReturnType<typeof useVolumeTrim>;
  /** 三路补偿是否被 1.0 上限**实际截掉**（设置页「已到上限」提示）。派生归组合根，本表只做投影。 */
  trimTruncated: { song: ComputedRef<boolean>; video: ComputedRef<boolean>; tts: ComputedRef<boolean> };
  derived: ReturnType<typeof useDerivedDataRefresh>;
  /** 组合根自持的界面状态与跨子系统动作。 */
  shell: {
    error: Ref<string>;
    isSearchLocked: Ref<boolean>;
    currentMediaTitle: ComputedRef<string>;
    formatTime: (seconds: number) => string;
    persistUiSettings: () => void;
    playResult: (hit: SearchHitItem) => Promise<void>;
    playSongById: (songId: string) => Promise<void>;
    /** 从「音乐库 / 文件夹 / 在线歌单」点击歌曲：整体替换为可见列表快照并起播。 */
    playTrackQueue: (payload: PlayTrackQueuePayload) => Promise<void>;
    /** 搜索卡片上的歌级播放按钮（▶）：装队列 + 从 0 秒播放整曲，不选中命中、不打开面板（ADR-0025）。 */
    playSongFromSearchResults: (songId: string) => Promise<void>;
    /** 播放队列卡片上的歌级播放按钮（▶）：队列已在位，从 0 秒播放整曲。 */
    playQueueSong: (songId: string) => Promise<void>;
    /** 点搜索命中：选中命中 + 单句播放（只发生在搜索上下文里）。 */
    selectSearchHit: (hit: SearchHitItem & { songId: string }) => Promise<void>;
    /** 命中条目上的「入队播放」：装队列 + 定位播放 + 打开全屏学习面板。 */
    playSearchHitGlobally: (hit: SearchHitItem & { songId: string }) => Promise<void>;
    /** 搜索页内嵌面板的单句播放包装：目标恒为选中命中所在的歌曲。 */
    playHitLineSingle: (startSec: number, endSec: number | null, key: string) => void;
    loopHitLineSingle: (startSec: number, endSec: number | null, key: string) => void;
    playHitLines: (segments: { start: number; end: number | null }[], key: string) => void;
    loopHitLines: (segments: { start: number; end: number | null }[], key: string) => void;
    /** 停止当前单句播放（两处入口共用同一个影子播放实例）。 */
    stopShadowReading: () => void;
    seekToLyricTime: (time: number) => void;
    onSelectStatWord: (word: string) => void;
    onUpdateSearchHistoryLimit: (value: number) => void;
    openAnkiModal: (target: AnkiModalTarget) => void;
    /** 释义弹窗的插曲回调（ADR-0034）：搜索页与播放面板的词卡共用同一条释义暂停。 */
    onWordPopupOpen: () => void;
    onWordPopupClose: () => void;
    onWordPopupDismiss: () => void;
  };
}

export function useViewBindings(context: ViewBindingContext): ComputedRef<Record<string, unknown>> {
  const {
    nav,
    appearance,
    search,
    songLibrary,
    folders,
    importer,
    playlists,
    onlinePlaylistEntry,
    account,
    wordStats,
    tokenizer
  } = context;
  const { settings, ankiProfileSettings, lyrics, hitContext, linePlayback } = context;
  const { audio, derived, shell, video, volumeTrim, trimTruncated } = context;

  // 搜索结果里用于展示的查询词信息（词汇：首选 token / 展示形 / 原文；原文：仅查询词）。
  const queryInfo = computed(() => {
    const meta = search.queryMeta.value;
    if (!meta) {
      return null;
    }

    if (meta.mode === 'raw') {
      return {
        mode: 'raw' as const,
        primaryToken: null,
        displayBase: meta.originalWord,
        displayWord: meta.word,
        originalWord: meta.originalWord,
        normalizedByWanakana: false
      };
    }

    const primaryToken = meta.tokens[0] ?? null;
    return {
      mode: 'vocabulary' as const,
      primaryToken,
      displayBase: primaryToken?.base ?? meta.word,
      displayWord: meta.word,
      originalWord: meta.originalWord,
      normalizedByWanakana: meta.normalizedByWanakana
    };
  });

  /**
   * 选中命中所属的结果组（媒体类型从**命中数据**读，不在绑定表里按 songId 前缀二次判断）。
   * 选中的命中一定来自这批结果；结果集被替换时 `useSearchHitContext` 会清空选中，
   * 所以取不到组 = 选中已失效，右栏回落空态。
   */
  const selectedHitGroup = computed(() => {
    const songId = hitContext.selectedHit.value?.songId;
    if (!songId) {
      return null;
    }
    return search.results.value.find((result) => result.songId === songId) ?? null;
  });

  /**
   * 搜索页右栏的视频输入面。
   *
   * - 只在「选中的是视频条目」时有值（音频条目走原样的 `LyricsMetadataPanel`，零变化）；
   * - `activeTime`：试听这条视频时跟试听时间；它是当前全局视频时跟全局时间；
   *   否则用命中句时间（静态定位）；
   * - `follow: false` 是刻意的（design §2）：搜索页是**命中上下文**的呈现面，静态；
   *   全屏面板那份是播放上下文，跟随；
   * - 舞台优先级 1：全屏面板（2）打开时同一枚 `<video>` 被搬过去，关闭再搬回来，不重载。
   */
  const buildHitVideoPanelBinding = (): VideoPanelBinding | null => {
    const selected = hitContext.selectedHit.value;
    const group = selectedHitGroup.value;
    if (!selected || group?.mediaKind !== 'video') {
      return null;
    }

    const previewingThisHit = video.previewSongId.value === selected.songId;
    const playingThisHit = video.currentVideoSongId.value === selected.songId;

    return {
      songId: selected.songId,
      entries: hitContext.lyricsMetadata.value?.entries ?? [],
      isLoading: hitContext.isLoadingMetadata.value,
      error: hitContext.metadataError.value,
      activeTime: previewingThisHit
        ? video.previewCurrentTime.value
        : playingThisHit
          ? video.videoCurrentTime.value
          : selected.time,
      follow: false,
      isPlaying: previewingThisHit ? video.previewIsPlaying.value : video.isVideoPlaying.value,
      videoError: video.videoError.value,
      videoDecodeFailed: video.videoDecodeFailed.value,
      registerVideoStage: video.registerVideoStage,
      stagePriority: 1,
      aspectRatio: video.videoAspectRatioFor(selected.songId),
      // 搜索页的行点击只动**试听**时间轴；全局视频的位置由底栏/全屏面板操作。
      seekVideo: video.seekPreview,
      formatTime: shell.formatTime,
      getLyricLineStyle: lyrics.getLyricLineStyle,
      // ⚠️ 视频面板的第二份投影（第一份 = App.vue 的 nowPlayingVideoPanel）：两处必须同时补，
      // 漏这里就是「搜索页右栏没有这枚开关」或「两处状态不一致」（AC4）。
      showTranslation: lyrics.showSubtitleTranslation.value,
      toggleTranslation: lyrics.toggleSubtitleTranslation
    };
  };

  return computed<Record<string, unknown>>(() => {
    switch (nav.currentView.value) {
      case 'search':
        return {
          searchQuery: search.searchQuery.value,
          searchMode: search.searchMode.value,
          setSearchMode: search.setSearchMode,
          mediaFilter: search.mediaFilter.value,
          setMediaFilter: search.setMediaFilter,
          isSearching: search.isSearching.value,
          isSearchLocked: shell.isSearchLocked.value,
          searchHistory: search.searchHistory.value,
          queryInfo: queryInfo.value,
          error: shell.error.value,
          hasSearched: search.hasSearched.value,
          results: search.results.value,
          totalHits: search.totalHits.value,
          hasMore: search.hasMore.value,
          isLoadingMore: search.isLoadingMore.value,
          loadMoreError: search.loadMoreError.value,
          loadMore: search.loadMore,
          formatTime: shell.formatTime,
          playHit: shell.selectSearchHit,
          onPlaySong: shell.playSongFromSearchResults,
          openAnkiModal: shell.openAnkiModal,
          // 元信息面板里的词卡与播放面板的词卡同属一条释义暂停（owner 固定为 'popup'）。
          onWordPopupOpen: shell.onWordPopupOpen,
          onWordPopupClose: shell.onWordPopupClose,
          onWordPopupDismiss: shell.onWordPopupDismiss,
          onSearchInput: search.onSearchInput,
          clearSearchQuery: search.clearSearchQuery,
          handleSearch: search.handleSearch,
          clearSearchHistory: search.clearSearchHistory,
          runSearchFromHistory: search.runSearchFromHistory,
          removeSearchHistoryItem: search.removeSearchHistoryItem,
          // ── 搜索上下文（ADR-0023）────────────────────────────────────────────
          // 这里**只**投影命中驱动的状态。播放上下文的 displayedSongLines /
          // activeLyricIndex / 滚动同步一律不再进搜索页 —— 那是搜索页曾跟随播放滚动的根因。
          // 命中身份：只保留"是否已选中"（右栏空态判据；身份信息由左栏结果条目承载）
          hitSelected: !!hitContext.selectedHit.value,
          // 右栏按**媒体类型**切换（音频 → 歌词元信息，原样；视频 → 视频播放面板）
          hitMediaKind: (selectedHitGroup.value?.mediaKind ?? null) as MediaKind | null,
          hitVideo: buildHitVideoPanelBinding(),
          // 命中歌曲的歌词元信息（与全屏面板同一个共享缓存、同一份展示口径）
          hitMetadata: hitContext.lyricsMetadata.value,
          isHitMetadataLoading: hitContext.isLoadingMetadata.value,
          hitMetadataError: hitContext.metadataError.value,
          // 定位与高亮：由选中命中（歌曲 + 时间）驱动，与 currentTime 无关
          hitEntry: hitContext.selectedHit.value
            ? { songId: hitContext.selectedHit.value.songId, time: hitContext.selectedHit.value.time }
            : null,
          // 面板内的显示开关（界面偏好，不是播放状态）
          showMetadataTranslation: lyrics.showMetadataTranslation.value,
          showMetadataRomaji: lyrics.showMetadataRomaji.value,
          showMetadataTimeline: lyrics.showMetadataTimeline.value,
          showMetadataTokens: lyrics.showMetadataTokens.value,
          toggleMetadataTranslation: lyrics.toggleMetadataTranslation,
          toggleMetadataRomaji: lyrics.toggleMetadataRomaji,
          toggleMetadataTimeline: lyrics.toggleMetadataTimeline,
          toggleMetadataTokens: lyrics.toggleMetadataTokens,
          // 单句播放（试听）：活动键与播放态来自唯一的影子播放实例
          isShadowPlaying: linePlayback.isPlaying.value,
          shadowActiveKey: linePlayback.activeKey.value,
          shadowIsLooping: linePlayback.isLooping.value,
          playHitGlobally: shell.playSearchHitGlobally,
          playSingleLine: shell.playHitLineSingle,
          loopSingleLine: shell.loopHitLineSingle,
          playMultipleSegments: shell.playHitLines,
          loopMultipleSegments: shell.loopHitLines,
          stopShadowReading: shell.stopShadowReading
        };
      case 'library':
        return {
          songs: songLibrary.songs.value,
          totalFileSize: songLibrary.totalFileSize.value,
          isLoading: songLibrary.isLoading.value,
          error: songLibrary.error.value,
          playingSongId: audio.playingSongId.value,
          onPlay: (payload: SongListPlayPayload) =>
            shell.playTrackQueue(buildTrackQueuePayload(payload, libraryQueueSource())),
          onRefresh: songLibrary.refreshSongs
        };
      case 'folders':
        // 切目录只改路由 query（`nav.navigateToFolder` → replace），右栏数据是同一份全量
        // `songLibrary.songs` 的派生 —— 所以**不产生新的网络请求**（AC4）。
        // 播放与「音乐库」页同形：装载当前可见列表的曲目队列并起播，不开全屏面板。
        return {
          rows: folders.rows.value,
          selectedId: folders.selectedNode.value?.id ?? null,
          selectedNode: folders.selectedNode.value,
          selectedSongs: folders.selectedSongs.value,
          selectedTotalSize: folders.selectedTotalSize.value,
          emptyHint: folders.emptyHint.value,
          directoryCount: folders.directoryCount.value,
          librarySongCount: songLibrary.songCount.value,
          isLoading: songLibrary.isLoading.value,
          error: songLibrary.error.value,
          playingSongId: audio.playingSongId.value,
          onSelect: nav.navigateToFolder,
          onToggle: folders.toggleExpand,
          onExpandAll: folders.expandAll,
          onCollapseAll: folders.collapseAll,
          onPlay: (payload: SongListPlayPayload) => {
            const node = folders.selectedNode.value;
            const label = node ? node.relativePath || node.name : t('library.folders.noSelection');
            return shell.playTrackQueue(buildTrackQueuePayload(payload, folderQueueSource(label)));
          },
          onRefresh: songLibrary.refreshSongs
        };
      case 'playlists':
        // 在线歌单目录（ADR-0042）：只投影 useRemotePlaylists 的状态与动作；
        // 切换选中走路由 query（`nav.navigateToPlaylist`，replace 不堆历史）。
        // ⚠️ 下发的 `selectedId` 是 composable 解析出的 **effectiveSelectedId**（query → 记忆 → 第一个），
        // **不是** `nav.currentPlaylistId` —— 裸 `#/playlists` 进时 query 为空，但右侧仍需有落点；
        // 兜底只在 composable 内解析、不写回 query（详见 useRemotePlaylists 注释）。
        return {
          playlists: playlists.playlists.value,
          detail: playlists.detail.value,
          selectedId: playlists.effectiveSelectedId.value,
          isLoadingList: playlists.isLoadingList.value,
          isLoadingDetail: playlists.isLoadingDetail.value,
          error: playlists.error.value,
          isSyncing: playlists.isSyncing.value,
          isDeleting: playlists.isDeleting.value,
          deleteError: playlists.deleteError.value,
          playingSongId: audio.playingSongId.value,
          onSelect: nav.navigateToPlaylist,
          onRefresh: playlists.refresh,
          onSync: playlists.syncPlaylist,
          onDeletePlaylist: playlists.deletePlaylist,
          onClearDeleteError: playlists.clearDeleteError,
          // 行内播放：与「音乐库」「文件夹」同一条边（当前可见列表快照 + 从 0 秒整曲）。
          onPlaySong: (payload: SongListPlayPayload) => {
            const playlistName = playlists.detail.value?.playlist.name ?? t('library.queueSource.unnamedPlaylist');
            return shell.playTrackQueue(buildTrackQueuePayload(payload, onlinePlaylistQueueSource(playlistName)));
          },
          account,
          accountState: onlinePlaylistEntry.selectedAccountState.value,
          avatarSrc: account.avatarSrc.value,
          loginDialogOpen: onlinePlaylistEntry.isLoginDialogOpen.value,
          importDialogOpen: onlinePlaylistEntry.isImportDialogOpen.value,
          deleteDialogOpen: onlinePlaylistEntry.isDeleteDialogOpen.value,
          importUrl: importer.url.value,
          importPreview: importer.preview.value,
          dialogProgress: onlinePlaylistEntry.dialogProgress.value,
          onlineProgress: onlinePlaylistEntry.statusForView.value,
          importError: onlinePlaylistEntry.importErrorForView.value,
          linkError: onlinePlaylistEntry.requestError.value,
          isLoadingPreview: importer.isLoadingPreview.value,
          isStarting: importer.isStarting.value,
          isImportRunning: importer.isRunning.value,
          requestStarted: onlinePlaylistEntry.requestHandled.value || onlinePlaylistEntry.requestBusy.value,
          onOpenLoginDialog: () => {
            onlinePlaylistEntry.openLoginDialog();
          },
          onOpenImportDialog: () => {
            onlinePlaylistEntry.openImportDialog();
          },
          onOpenDeleteDialog: () => {
            playlists.clearDeleteError();
            onlinePlaylistEntry.openDeleteDialog();
          },
          onSubmitLink: onlinePlaylistEntry.requestStart,
          onAccountImportStarted: onlinePlaylistEntry.markTaskStarted,
          onCancelImport: importer.cancel,
          onDismissTask: () => {
            onlinePlaylistEntry.dismissTask();
            if (!importer.isRunning.value) {
              importer.reset();
            }
          },
          onLoginDialogOpenChange: (value: boolean) => {
            if (value) {
              onlinePlaylistEntry.openLoginDialog();
            } else {
              onlinePlaylistEntry.closeLoginDialog();
            }
          },
          onImportDialogOpenChange: (value: boolean) => {
            if (value) {
              onlinePlaylistEntry.openImportDialog();
            } else {
              onlinePlaylistEntry.closeImportDialog();
            }
          },
          onDeleteDialogOpenChange: (value: boolean) => {
            if (value) {
              playlists.clearDeleteError();
              onlinePlaylistEntry.openDeleteDialog();
            } else {
              onlinePlaylistEntry.closeDeleteDialog();
            }
          },
          onSwitchToLoginDialog: onlinePlaylistEntry.switchToLoginDialog,
          onImportUrlChange: (value: string) => {
            importer.url.value = value;
            onlinePlaylistEntry.clearRequestState();
          }
        };
      case 'word-stats':
        return {
          stats: wordStats.stats.value,
          scope: wordStats.scope.value,
          language: wordStats.language.value,
          posFilter: wordStats.posFilter.value,
          sort: wordStats.sort.value,
          initial: wordStats.initial.value,
          singleOnly: wordStats.singleOnly.value,
          totalSongs: wordStats.totalSongs.value,
          totalCount: wordStats.totalCount.value,
          totalWords: wordStats.totalWords.value,
          matchedWords: wordStats.matchedWords.value,
          hasMore: wordStats.hasMore.value,
          isLoading: wordStats.isLoading.value,
          isLoadingMore: wordStats.isLoadingMore.value,
          loadMoreError: wordStats.loadMoreError.value,
          loadError: wordStats.loadError.value,
          isRebuilding: settings.isRebuilding.value,
          currentMediaTitle: shell.currentMediaTitle.value,
          detailToken: wordStats.detailToken.value,
          wordDetail: wordStats.wordDetail.value,
          isLoadingWordDetail: wordStats.isLoadingWordDetail.value,
          isWordDetailVisible: wordStats.isWordDetailVisible.value,
          wordDetailPosition: wordStats.wordDetailPosition.value,
          'onUpdate:scope': derived.onUpdateWordStatsScope,
          'onUpdate:language': derived.onUpdateWordStatsLanguage,
          'onUpdate:posFilter': derived.onUpdateWordStatsPosFilter,
          'onUpdate:sort': derived.onUpdateWordStatsSort,
          onUpdateInitial: derived.onUpdateWordStatsInitial,
          onUpdateSingleOnly: derived.onUpdateWordStatsSingleOnly,
          onLoadMore: derived.loadMoreWordStats,
          onRetry: derived.reloadWordStats,
          onSelectWord: shell.onSelectStatWord,
          onOpenDetail: wordStats.openWordDetail,
          onCloseDetail: wordStats.closeWordDetail
        };
      case 'tokenize':
        return {
          inputText: tokenizer.inputText.value,
          result: tokenizer.result.value,
          isAnalyzing: tokenizer.isLoading.value,
          error: tokenizer.error.value,
          hideSymbols: tokenizer.hideSymbols.value,
          copyState: tokenizer.copyState.value,
          charCount: tokenizer.charCount.value,
          inputLineCount: tokenizer.inputLineCount.value,
          canSubmit: tokenizer.canSubmit.value,
          displayLines: tokenizer.displayLines.value,
          tableRows: tokenizer.tableRows.value,
          dictionaryMayBeMissing: tokenizer.dictionaryMayBeMissing.value,
          previewDictionary: tokenizer.previewDictionary.value,
          previewOptions: tokenizer.previewOptions.value,
          effectiveDictionary: tokenizer.effectiveDictionary.value,
          isPreviewing: tokenizer.isPreviewing.value,
          previewLabel: tokenizer.previewLabel.value,
          selectedToken: tokenizer.selectedToken.value,
          wordDetail: tokenizer.wordDetail.value,
          isLoadingWordDetail: tokenizer.isLoadingWordDetail.value,
          isWordPopupVisible: tokenizer.isWordPopupVisible.value,
          wordPopupPosition: tokenizer.wordPopupPosition.value,
          'onUpdate:inputText': (value: string) => {
            tokenizer.inputText.value = value;
          },
          'onUpdate:hideSymbols': (value: boolean) => {
            tokenizer.hideSymbols.value = value;
          },
          'onUpdate:previewDictionary': (value: string) => {
            tokenizer.previewDictionary.value = value;
          },
          onSubmit: tokenizer.analyze,
          onClear: tokenizer.clearInput,
          onFillSample: tokenizer.fillSample,
          onCopyJson: tokenizer.copyResultJson,
          onSelectToken: tokenizer.openWordPopup,
          onClosePopup: tokenizer.closeWordPopup
        };
      case 'settings':
        return {
          audioDirs: settings.settingsAudioDirs.value,
          lyricsDirs: settings.settingsLyricsDirs.value,
          // 视频目录（媒体库分区的输入面）
          videoDirs: settings.settingsVideoDirs.value,
          subtitleDirs: settings.settingsSubtitleDirs.value,
          webdavConnections: settings.settingsWebDavConnections.value,
          persistedWebdavConnections: settings.persistedWebDavConnections.value,
          libraryDirty: settings.libraryDraftDirty.value,
          isRebuilding: settings.isRebuilding.value,
          isIndexing: settings.isIndexing.value,
          isEnriching: settings.isEnriching.value,
          indexPending: settings.indexPending.value,
          indexDeferredReason: settings.indexDeferredReason.value,
          lastIndexError: settings.lastIndexError.value,
          isApplyingLibrary: settings.isApplyingLibrary.value,
          isAutoApplyPending: settings.isAutoApplyPending.value,
          libraryNotice: settings.libraryNotice.value,
          searchHistoryLimit: search.searchHistoryLimit.value,
          recordNoResultSearchHistory: search.recordNoResultSearchHistory.value,
          uiLocale: settings.uiLocale.value,
          convertSimplifiedContentToTraditional: settings.convertSimplifiedContentToTraditional.value,
          themeMode: appearance.themeMode.value,
          nowPlayingOpenAnimation: appearance.nowPlayingOpenAnimation.value,
          ankiConnectUrl: settings.ankiConnectUrl.value,
          ankiProfileSettings,
          // TTS 设置本体（连接端口 / 声音 / 语速）；引擎与声音的运行时状态
          // 由语音分区内的 TtsSettingsPanel 自取自持，不走这张表。
          ttsSettings: settings.ttsSettings.value,
          externalAudioPreference: settings.externalAudioPreference.value,
          showOnlinePlaylists: settings.showOnlinePlaylists.value,
          isSavingOnlineServices: settings.isSavingOnlineServices.value,
          neteaseAccount: account,
          // 音量补偿（ADR-0040）：三路校准系数，单位 dB（0 = 恒等），持久化归 useUiPreferences。
          songVolumeTrimDb: volumeTrim.songVolumeTrimDb.value,
          videoVolumeTrimDb: volumeTrim.videoVolumeTrimDb.value,
          ttsVolumeTrimDb: volumeTrim.ttsVolumeTrimDb.value,
          // 「已到上限」：补偿被 1.0 实际截掉才真（判据 isTrimTruncated 在组合根，理由见那儿）。
          songTrimTruncated: trimTruncated.song.value,
          videoTrimTruncated: trimTruncated.video.value,
          ttsTrimTruncated: trimTruncated.tts.value,
          onSaveTtsSettings: settings.saveTtsSettings,
          onSaveOnlineServicesSettings: settings.saveOnlineServicesSettings,
          onUpdateUiLocale: settings.saveUiLocale,
          onUpdateConvertSimplifiedContentToTraditional: settings.saveConvertSimplifiedContentToTraditional,
          onBrowseAudioDir: settings.browseAudioDir,
          onApplyLibraryPath: settings.applyLibraryPath,
          onRebuildLibraryIndex: settings.rebuildLibraryIndex,
          onBrowseLyricsDir: settings.browseLyricsDir,
          onRemoveAudioDir: settings.removeAudioDir,
          onRemoveLyricsDir: settings.removeLyricsDir,
          onBrowseVideoDir: settings.browseVideoDir,
          onRemoveVideoDir: settings.removeVideoDir,
          onBrowseSubtitleDir: settings.browseSubtitleDir,
          onRemoveSubtitleDir: settings.removeSubtitleDir,
          onUpdateWebdavConnectionRoots: settings.updateWebDavConnectionRoots,
          onSaveWebdavConnection: settings.saveWebDavConnection,
          onRemoveWebdavConnection: settings.removeWebDavConnection,
          onApplySearchHistoryLimit: search.applySearchHistoryLimit,
          onPersist: shell.persistUiSettings,
          'onUpdate:searchHistoryLimit': shell.onUpdateSearchHistoryLimit,
          'onUpdate:recordNoResultSearchHistory': (value: boolean) => {
            search.recordNoResultSearchHistory.value = value;
          },
          'onUpdate:themeMode': (value: ThemeMode) => {
            appearance.themeMode.value = value;
          },
          'onUpdate:nowPlayingOpenAnimation': (value: NowPlayingOpenAnimation) => {
            appearance.nowPlayingOpenAnimation.value = value;
          },
          // 写回经 setter（写入侧归一）：`±12 dB` 由 normalizeVolumeTrimDb 在写入侧与恢复侧两处保证（ADR-0040）。
          'onUpdate:songVolumeTrimDb': (value: number) => {
            volumeTrim.setSongVolumeTrimDb(value);
          },
          'onUpdate:videoVolumeTrimDb': (value: number) => {
            volumeTrim.setVideoVolumeTrimDb(value);
          },
          'onUpdate:ttsVolumeTrimDb': (value: number) => {
            volumeTrim.setTtsVolumeTrimDb(value);
          },
          'onUpdate:ankiConnectUrl': (value: string) => {
            settings.ankiConnectUrl.value = value;
          }
        };
      default:
        return {};
    }
  });
}
