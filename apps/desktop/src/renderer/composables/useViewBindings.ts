import { computed, type ComputedRef, type Ref } from 'vue';
import type { AnkiCardPayload } from '@shared/types/anki.js';
import type { SearchHitItem } from '@shared/types/search.js';
import type { BackgroundMode, ThemeMode } from './useAppearance.js';
import type { RecentlyPlayedItem } from '../types/ui.js';
import type { useAppNavigation } from './useAppNavigation.js';
import type { useAppearance } from './useAppearance.js';
import type { useAudioPlayer } from './useAudioPlayer.js';
import type { useDerivedDataRefresh } from './useDerivedDataRefresh.js';
import type { useGojuuon } from './useGojuuon.js';
import type { useGojuuonLinePlayback } from './useGojuuonLinePlayback.js';
import type { useImport } from './useImport.js';
import type { useLyricsDisplay } from './useLyricsDisplay.js';
import type { useLyricsTimeline } from './useLyricsTimeline.js';
import type { usePlaylists } from './usePlaylists.js';
import type { useSearch } from './useSearch.js';
import type { useSettings } from './useSettings.js';
import type { useSongList } from './useSongList.js';
import type { useTokenizer } from './useTokenizer.js';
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
  playlists: ReturnType<typeof usePlaylists>;
  wordStats: ReturnType<typeof useWordStats>;
  gojuuon: ReturnType<typeof useGojuuon>;
  gojuuonLine: ReturnType<typeof useGojuuonLinePlayback>;
  tokenizer: ReturnType<typeof useTokenizer>;
  importFlow: ReturnType<typeof useImport>;
  settings: ReturnType<typeof useSettings>;
  lyrics: ReturnType<typeof useLyricsDisplay>;
  lyricsTimeline: ReturnType<typeof useLyricsTimeline>;
  audio: ReturnType<typeof useAudioPlayer>;
  derived: ReturnType<typeof useDerivedDataRefresh>;
  /** 组合根自持的界面状态与跨子系统动作。 */
  shell: {
    error: Ref<string>;
    isSearchLocked: Ref<boolean>;
    recentlyPlayed: Ref<RecentlyPlayedItem[]>;
    formatTime: (seconds: number) => string;
    persistUiSettings: () => void;
    playResult: (hit: SearchHitItem) => Promise<void>;
    playSongById: (songId: string) => Promise<void>;
    playSongFromList: (song: { songId: string }) => Promise<void>;
    seekToLyricTime: (time: number) => void;
    onSelectStatWord: (word: string) => void;
    onParseImport: () => void | Promise<void>;
    onUpdateSearchHistoryLimit: (value: number) => void;
    openAnkiModal: (payload: AnkiCardPayload) => void;
  };
}

export function useViewBindings(context: ViewBindingContext): ComputedRef<Record<string, unknown>> {
  const { nav, appearance, search, songLibrary, playlists, wordStats, gojuuon, gojuuonLine, tokenizer } = context;
  const { importFlow, settings, lyrics, lyricsTimeline, audio, derived, shell } = context;

  // 搜索结果里用于展示的查询词信息（首选 token / 展示形 / 原文）。
  const queryInfo = computed(() => {
    if (!search.queryMeta.value) {
      return null;
    }

    const primaryToken = search.queryMeta.value.tokens[0] ?? null;
    return {
      primaryToken,
      displayBase: primaryToken?.base ?? search.queryMeta.value.word,
      displayWord: search.queryMeta.value.word,
      originalWord: search.queryMeta.value.originalWord,
      normalizedByWanakana: search.queryMeta.value.normalizedByWanakana
    };
  });

  return computed<Record<string, unknown>>(() => {
    switch (nav.currentView.value) {
      case 'home':
        return {
          recentlyPlayed: shell.recentlyPlayed.value,
          onPlaySong: shell.playSongById
        };
      case 'search':
        return {
          searchQuery: search.searchQuery.value,
          isSearching: search.isSearching.value,
          isSearchLocked: shell.isSearchLocked.value,
          searchHistory: search.searchHistory.value,
          queryInfo: queryInfo.value,
          error: shell.error.value,
          hasSearched: search.hasSearched.value,
          results: search.results.value,
          formatTime: shell.formatTime,
          playResult: shell.playResult,
          openAnkiModal: shell.openAnkiModal,
          onSearchInput: search.onSearchInput,
          handleSearch: search.handleSearch,
          clearSearchHistory: search.clearSearchHistory,
          runSearchFromHistory: search.runSearchFromHistory,
          removeSearchHistoryItem: search.removeSearchHistoryItem,
          displayedSongLines: lyricsTimeline.displayedSongLines.value,
          activeLyricIndex: lyricsTimeline.activeLyricIndex.value,
          furiganaEnabled: lyrics.furiganaEnabled.value,
          showLyricTranslation: lyrics.showLyricTranslation.value,
          showLyricRomaji: lyrics.showLyricRomaji.value,
          onLyricLineClick: shell.seekToLyricTime,
          isManualLyricScrollActive: lyricsTimeline.isManualLyricScrollActive,
          onLyricsManualScroll: lyricsTimeline.markManualLyricScroll
        };
      case 'library':
        return {
          songs: songLibrary.songs.value,
          totalFileSize: songLibrary.totalFileSize.value,
          isLoading: songLibrary.isLoading.value,
          error: songLibrary.error.value,
          playingSongId: audio.playingSongId.value,
          onPlay: shell.playSongFromList,
          onRefresh: songLibrary.refreshSongs
        };
      case 'playlists':
        return {
          playlists: playlists.playlists.value,
          onCreatePlaylist: playlists.createPlaylist,
          onSelectPlaylist: (playlistId: string) => nav.navigateTo('playlist-detail', { playlistId })
        };
      case 'playlist-detail':
        return {
          playlist: nav.currentPlaylist.value,
          onBack: nav.navigateBack,
          onPlaySong: shell.playSongById
        };
      case 'word-stats':
        return {
          stats: wordStats.stats.value,
          scope: wordStats.scope.value,
          posFilter: wordStats.posFilter.value,
          totalCount: wordStats.totalCount.value,
          totalWords: wordStats.totalWords.value,
          remainingCount: wordStats.remainingCount.value,
          isLoading: wordStats.isLoading.value,
          loadError: wordStats.loadError.value,
          isRebuilding: settings.isRebuilding.value,
          detailToken: wordStats.detailToken.value,
          wordDetail: wordStats.wordDetail.value,
          isLoadingWordDetail: wordStats.isLoadingWordDetail.value,
          isWordDetailVisible: wordStats.isWordDetailVisible.value,
          wordDetailPosition: wordStats.wordDetailPosition.value,
          'onUpdate:scope': derived.onUpdateWordStatsScope,
          'onUpdate:posFilter': derived.onUpdateWordStatsPosFilter,
          onLoadMore: wordStats.loadMore,
          onRetry: derived.reloadWordStats,
          onSelectWord: shell.onSelectStatWord,
          onOpenDetail: wordStats.openWordDetail,
          onCloseDetail: wordStats.closeWordDetail
        };
      case 'gojuuon':
        return {
          // kanaGrid 是静态数组（GOJUUON_GRID），不是 ref——0.21.0 的路由改造里曾误加 `.value`
          // 让整页收到 undefined（v-for 渲染空）；绑定表移到 TS 模块后由 tsc 复现并修回。
          kanaGrid: gojuuon.kanaGrid,
          displayMode: gojuuon.displayMode.value,
          selectedKana: gojuuon.selectedKana.value,
          visibleStarts: gojuuon.visibleStarts.value,
          visibleContains: gojuuon.visibleContains.value,
          remainingStartsCount: gojuuon.remainingStartsCount.value,
          remainingContainsCount: gojuuon.remainingContainsCount.value,
          totalCount: gojuuon.totalCount.value,
          isLoading: gojuuon.isLoading.value,
          loadError: gojuuon.loadError.value,
          expandedWord: gojuuon.expandedWord.value,
          lyricsLoading: gojuuon.lyricsLoading.value,
          lyricsErrors: gojuuon.lyricsErrors.value,
          getWordLyrics: gojuuon.getWordLyrics,
          getLineEndTime: gojuuon.getLineEndTime,
          linePlayState: gojuuonLine.linePlayState.value,
          formatTime: shell.formatTime,
          playLine: gojuuonLine.playLine,
          onSelectKana: gojuuon.selectKana,
          'onUpdate:displayMode': gojuuon.setDisplayMode,
          onToggleWord: gojuuon.toggleWord,
          onLoadMoreStarts: gojuuon.loadMoreStarts,
          onLoadMoreContains: gojuuon.loadMoreContains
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
      case 'import':
        return {
          platforms: importFlow.platforms.value,
          selectedPlatform: importFlow.selectedPlatform.value,
          url: importFlow.url.value,
          isParsing: importFlow.isParsing.value,
          onSelectPlatform: importFlow.selectPlatform,
          // 既有行为：原模板监听的是 `update-url`（与 emit 的 `update:url` 不匹配，实为死监听），
          // 为不改变行为原样保留，未在路由改造中顺手修复。
          onUpdateUrl: (value: string) => {
            importFlow.url.value = value;
          },
          onParse: shell.onParseImport
        };
      case 'settings':
        return {
          audioDirs: settings.settingsAudioDirs.value,
          lyricsDirs: settings.settingsLyricsDirs.value,
          isRebuilding: settings.isRebuilding.value,
          searchHistoryLimit: search.searchHistoryLimit.value,
          recordNoResultSearchHistory: search.recordNoResultSearchHistory.value,
          themeMode: appearance.themeMode.value,
          backgroundMode: appearance.backgroundMode.value,
          backgroundBlur: appearance.backgroundBlur.value,
          furiganaEnabled: lyrics.furiganaEnabled.value,
          ankiConnectUrl: settings.ankiConnectUrl.value,
          ankiDeckName: settings.ankiDeckName.value,
          ankiNoteType: settings.ankiNoteType.value,
          ankiMediaPath: settings.ankiMediaPath.value,
          onBrowseAudioDir: settings.browseAudioDir,
          onApplyLibraryPath: settings.applyLibraryPath,
          onBrowseLyricsDir: settings.browseLyricsDir,
          onRemoveAudioDir: settings.removeAudioDir,
          onRemoveLyricsDir: settings.removeLyricsDir,
          onBrowseAnkiMediaPath: settings.browseAnkiMediaPath,
          onApplySearchHistoryLimit: search.applySearchHistoryLimit,
          onPersist: shell.persistUiSettings,
          'onUpdate:searchHistoryLimit': shell.onUpdateSearchHistoryLimit,
          'onUpdate:recordNoResultSearchHistory': (value: boolean) => {
            search.recordNoResultSearchHistory.value = value;
          },
          'onUpdate:themeMode': (value: ThemeMode) => {
            appearance.themeMode.value = value;
          },
          'onUpdate:backgroundMode': (value: BackgroundMode) => {
            appearance.backgroundMode.value = value;
          },
          'onUpdate:backgroundBlur': (value: number) => {
            appearance.backgroundBlur.value = value;
          },
          'onUpdate:furiganaEnabled': (value: boolean) => {
            lyrics.furiganaEnabled.value = value;
          },
          'onUpdate:ankiConnectUrl': (value: string) => {
            settings.ankiConnectUrl.value = value;
          },
          'onUpdate:ankiDeckName': (value: string) => {
            settings.ankiDeckName.value = value;
          },
          'onUpdate:ankiNoteType': (value: string) => {
            settings.ankiNoteType.value = value;
          },
          'onUpdate:ankiMediaPath': (value: string) => {
            settings.ankiMediaPath.value = value;
          }
        };
      default:
        return {};
    }
  });
}
