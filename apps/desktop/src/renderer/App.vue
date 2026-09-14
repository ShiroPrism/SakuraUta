<template>
  <div class="okashi-theme relative isolate h-screen w-screen overflow-hidden" :data-theme="themeMode">
    <div class="pointer-events-none absolute inset-0 z-0 overflow-hidden">
      <div :key="backgroundLayerKey" class="h-full w-full" :style="backgroundLayerStyle"></div>
      <div class="absolute inset-0 bg-[var(--ok-overlay)]"></div>
    </div>

    <div v-if="isRebuilding" class="pointer-events-none absolute left-4 right-4 top-12 z-50">
      <div
        class="rounded-xl border border-[var(--ok-shell-border)] bg-[var(--ok-rebuild-card)] px-4 py-3 text-[var(--ok-text-primary)] shadow-[0_18px_34px_rgba(0,0,0,0.36)] backdrop-blur-sm"
      >
        <div class="flex items-center gap-3 text-sm">
          <p class="font-semibold">索引重建中</p>
          <p class="min-w-0 truncate text-[var(--ok-text-secondary)]">
            {{ rebuildStatus.message || '后台正在更新索引，列表和播放器仍可使用' }}
          </p>
          <p class="ml-auto whitespace-nowrap text-xs text-[var(--ok-text-secondary)]">
            {{ rebuildStatus.processedSongs }} / {{ rebuildStatus.totalSongs || '?' }}
            <span v-if="rebuildStatus.failedSongs > 0">（失败 {{ rebuildStatus.failedSongs }}）</span>
          </p>
        </div>
      </div>
    </div>

    <div class="relative z-10 flex h-screen">
      <SidebarNav
        :items="sidebarItems"
        :current-view="currentView"
        :collapsed="sidebarCollapsed"
        @select="navigateTo"
      />

      <div class="flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--ok-base)]">
        <CustomTitleBar
          class="relative z-20"
          :page-title="pageTitle"
          :sidebar-collapsed="sidebarCollapsed"
          @navigate-settings="navigateTo('settings')"
          @toggle-sidebar="sidebarCollapsed = !sidebarCollapsed"
        />

        <main class="ok-scroll relative min-h-0 flex-1 overflow-y-auto">
          <!-- 顶层页面由 router 切换（ADR-0021）；各 View 仍由 App.vue 统一供数，
               props/事件按路由 name 从 viewBindings 取，数据流不变。 -->
          <RouterView v-slot="{ Component }">
            <component :is="Component" v-bind="viewBindings" />
          </RouterView>
        </main>

        <!-- Spacer for the fixed bottom player bar (teleported below so it can sit above the overlay) -->
        <div class="h-[84px] flex-shrink-0"></div>

        <audio
          ref="audioPlayer"
          :src="activeAudioUrl"
          class="hidden"
          @timeupdate="handleAudioTimeUpdate"
          @loadedmetadata="handleLoadedMetadata"
          @play="isPlaying = true"
          @pause="isPlaying = false"
        />
      </div>
    </div>

    <Teleport to="body">
      <BottomPlayerBar
        :title="nowPlayingTitle"
        :artist="nowPlayingArtist"
        :cover-url="currentCoverUrl"
        :current-play-time="currentPlayTime"
        :current-play-time-label="formatTime(currentPlayTime)"
        :duration="duration"
        :duration-label="formatTime(duration)"
        :can-play-previous="canPlayPrevious"
        :can-play-next="canPlayNext"
        :is-playing="isPlaying"
        :playback-rate-display="playbackRateDisplay"
        :playback-rate="playbackRate"
        :volume="volume"
        :is-now-playing-open="isNowPlayingOpen"
        :is-queue-panel-open="isQueuePanelOpen"
        @seek="onSeek"
        @previous="playPrevious"
        @toggle-play="togglePlay"
        @next="playNext"
        @playback-rate-input="onPlaybackRateChange"
        @volume-input="onVolumeChange"
        @playback-rate-change="setPlaybackRate"
        @volume-change="setVolume"
        @toggle-now-playing="toggleNowPlaying"
        @toggle-queue-panel="toggleQueuePanel"
      />
    </Teleport>

    <NowPlayingOverlay
      :visible="isNowPlayingOpen"
      :theme-mode="themeMode"
      :has-playing-song="!!playingSongId"
      v-model:left-tab="nowPlayingLeftTab"
      :now-playing-title="nowPlayingTitle"
      :now-playing-artist="nowPlayingArtist"
      :cover-url="currentCoverUrl"
      :lyric-panel-mode="lyricPanelMode"
      :is-lyric-timeline-visible="isLyricTimelineVisible"
      :timeline-display-time="timelineDisplayTime"
      :displayed-song-lines="displayedSongLines"
      :active-lyric-index="activeLyricIndex"
      :lyric-top-spacer-height="lyricTopSpacerHeight"
      :lyric-bottom-spacer-height="lyricBottomSpacerHeight"
      :lyrics-metadata="lyricsMetadata"
      :is-lyrics-metadata-loading="isLyricsMetadataLoading"
      :lyrics-metadata-error="lyricsMetadataError"
      :furigana-enabled="furiganaEnabled"
      :show-lyric-translation="showLyricTranslation"
      :show-lyric-romaji="showLyricRomaji"
      :show-metadata-translation="showMetadataTranslation"
      :show-metadata-romaji="showMetadataRomaji"
      :show-metadata-timeline="showMetadataTimeline"
      :metadata-romaji-by-time="metadataRomajiByTime"
      :is-lyrics-context-menu-visible="isLyricsContextMenuVisible"
      :lyrics-context-menu-position="lyricsContextMenuPosition"
      :lyric-font-size="lyricFontSize"
      :lyric-click-offset-display="lyricClickOffsetDisplay"
      :line-tokens="lineTokens"
      :is-loading-tokens="isLoadingTokens"
      :tokens-error="tokensError"
      :selected-token="selectedToken"
      :word-detail="wordDetail"
      :is-loading-word-detail="isLoadingWordDetail"
      :is-word-popup-visible="isWordPopupVisible"
      :word-popup-position="wordPopupPosition"
      :is-shadow-playing="isShadowPlaying"
      :shadow-active-key="shadowActiveKey"
      :shadow-is-looping="shadowIsLooping"
      :format-time="formatTime"
      :set-lyrics-container-ref="setLyricsContainerRef"
      :set-lyrics-context-menu-ref="setLyricsContextMenuRef"
      :set-lyric-line-ref="setLyricLineRef"
      :on-lyrics-scroll="onLyricsScroll"
      :on-lyrics-wheel="onLyricsWheel"
      :on-lyrics-pointer-down="onLyricsPointerDown"
      :on-lyrics-touch-start="onLyricsTouchStart"
      :open-lyrics-context-menu="openLyricsContextMenu"
      :on-lyric-line-click="seekToLyricTime"
      :get-lyric-line-style="getLyricLineStyle"
      :toggle-lyric-translation="toggleLyricTranslation"
      :toggle-lyric-romaji="toggleLyricRomaji"
      :toggle-metadata-translation="toggleMetadataTranslation"
      :toggle-metadata-romaji="toggleMetadataRomaji"
      :toggle-metadata-timeline="toggleMetadataTimeline"
      :play-single-line="playSingleLine"
      :loop-single-line="loopSingleLine"
      :play-multiple-segments="playMultipleSegments"
      :loop-multiple-segments="loopMultipleSegments"
      :stop-shadow-reading="stopShadowReading"
      :decrease-lyric-font-size="decreaseLyricFontSize"
      :increase-lyric-font-size="increaseLyricFontSize"
      :reset-lyric-font-size="resetLyricFontSize"
      :adjust-lyric-click-offset="adjustLyricClickOffset"
      :reset-lyric-click-offset="resetLyricClickOffset"
      :toggle-furigana-from-context-menu="toggleFuriganaFromContextMenu"
      :open-word-popup="openWordPopup"
      :close-word-popup="closeWordPopup"
      @close="isNowPlayingOpen = false"
    />

    <!-- Playback queue slide-over panel (subtask C); teleports itself to body -->
    <QueuePanel
      :open="isQueuePanelOpen"
      :queue="playbackQueue"
      :current-index="currentQueueIndex"
      :playing="hasCurrentQueueItem"
      :format-time="formatTime"
      @close="closeQueuePanel"
      @play="playQueueItem"
      @remove="removeQueueItem"
    />

    <!-- Anki Card Modal -->
    <AnkiCardModal
      v-if="isAnkiModalOpen && currentAnkiTarget"
      ref="ankiModalRef"
      :visible="isAnkiModalOpen"
      :base-form="currentAnkiTarget.baseForm"
      :reading="currentAnkiTarget.reading"
      :song-id="currentAnkiTarget.songId"
      :hit-time="currentAnkiTarget.hitTime"
      :anki-connect-url="ankiConnectUrl"
      :anki-deck-name="ankiDeckName"
      :anki-media-path="ankiMediaPath"
      :anki-note-type="ankiNoteType"
      @close="closeAnkiModal"
      @submit="handleAnkiSubmit"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue';
import type { ComponentPublicInstance } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import SidebarNav from './components/navigation/SidebarNav.vue';
import BottomPlayerBar from './components/navigation/BottomPlayerBar.vue';
import CustomTitleBar from './components/navigation/CustomTitleBar.vue';
import NowPlayingOverlay from './components/NowPlayingOverlay.vue';
import QueuePanel from './components/QueuePanel.vue';
import AnkiCardModal from './components/AnkiCardModal.vue';
import { SIDEBAR_ITEMS } from './router.js';
import { useRecentlyPlayed } from './composables/useRecentlyPlayed.js';
import { usePlaylists } from './composables/usePlaylists.js';
import { useWordStats } from './composables/useWordStats.js';
import { applyLibraryUpdatedPayload, syncCorpusRevision } from './composables/useLibraryRevision.js';
import { useGojuuon } from './composables/useGojuuon.js';
import { useTokenizer } from './composables/useTokenizer.js';
import { useImport } from './composables/useImport.js';
import { useSettings } from './composables/useSettings.js';
import { useSearch } from './composables/useSearch.js';
import { useAudioPlayer } from './composables/useAudioPlayer.js';
import { useLyricsDisplay } from './composables/useLyricsDisplay.js';
import { useLyricsMetadata } from './composables/useLyricsMetadata.js';
import { useLyricsTimeline } from './composables/useLyricsTimeline.js';
import { useTokenization } from './composables/useTokenization.js';
import { useSongList } from './composables/useSongList.js';
import { useAnki } from './composables/useAnki.js';
import { useShadowReading } from './composables/useShadowReading.js';
import type { AnkiCardPayload } from '@shared/types/anki.js';
import type { GroupedSearchResult, QueueEntry, SearchHitItem } from '@shared/types/search.js';
import type { GojuuonLinePlayPayload } from '@shared/types/gojuuon.js';
import { AudioPlayerStateKey, AudioPlayerActionsKey, type ViewId } from './types/ui.js';

interface SongLine {
  time: number;
  rawText: string;
  rubyText?: string;
  romajiText?: string;
}

interface SongMetadata {
  songId: string;
  title: string;
  artist: string;
  album: string;
  hasCover: boolean;
}

// ADR-0012 移除装饰渐变后，原 'gradient' 分支只剩「无封面图 → 纯色底」一种含义，
// 枚举值随之更名 'flat'（localStorage 里旧的 'gradient' 在加载处一并归一到 'flat'）。
type BackgroundMode = 'album-cover' | 'flat';
type ThemeMode = 'dark' | 'light';

const songLines = ref<SongLine[]>([]);
const error = ref('');
const lyricsContainer = ref<HTMLDivElement | null>(null);
const backgroundMode = ref<BackgroundMode>('album-cover');
const themeMode = ref<ThemeMode>('dark');
const backgroundBlur = ref(18);
const recordNoResultSearchHistory = ref(true);
const currentSongMetadata = ref<SongMetadata | null>(null);
const songMetadataCache = ref<Record<string, SongMetadata>>({});
const isNowPlayingOpen = ref(false);
// Queue panel open state (subtask C): toggled by the player-bar queue button,
// closed by the panel header X or Escape.
const isQueuePanelOpen = ref(false);
const nowPlayingLeftTab = ref<'cover' | 'tokenization'>('cover');
const SETTINGS_KEY = 'okashi:desktop-settings';
// ADR-0012: decorative gradient backgrounds (radial glow spots + diagonal base gradient) were removed.
// The flat page background comes from the `--ok-base` token; only the album-cover image branch remains.
const FLAT_BACKGROUND = 'none';

// Navigation：router 是唯一导航事实源（ADR-0021）；hash 持久化与启动恢复见 router.ts
const route = useRoute();
const router = useRouter();
const currentView = computed<ViewId>(() => {
  const name = route.name;
  return typeof name === 'string' ? (name as ViewId) : 'home';
});
const sidebarItems = SIDEBAR_ITEMS;

const navigateTo = (view: ViewId, params?: { playlistId?: string }) => {
  void router.push(params ? { name: view, params } : { name: view });
};

const navigateBack = () => {
  // 与既有语义一致：子视图回父列表页，其余回首页
  if (currentView.value === 'playlist-detail') {
    void router.push({ name: 'playlists' });
    return;
  }
  void router.push({ name: 'home' });
};

const sidebarCollapsed = ref(localStorage.getItem('okashi:sidebar-collapsed') === 'true');
watch(sidebarCollapsed, (v) => localStorage.setItem('okashi:sidebar-collapsed', String(v)));

const { recentlyPlayed, recordRecentlyPlayed } = useRecentlyPlayed();
const { playlists, createPlaylist, addPlaylist } = usePlaylists();
const {
  scope: wordStatsScope,
  posFilter: wordStatsPosFilter,
  stats: wordStats,
  totalCount: wordStatsTotalCount,
  totalWords: wordStatsTotalWords,
  remainingCount: wordStatsRemainingCount,
  isLoading: wordStatsIsLoading,
  loadError: wordStatsLoadError,
  loadStats: loadWordStats,
  loadMore: loadMoreWordStats,
  detailToken: wordStatsDetailToken,
  wordDetail: wordStatsWordDetail,
  isLoadingWordDetail: wordStatsIsLoadingWordDetail,
  isWordDetailVisible: wordStatsIsWordDetailVisible,
  wordDetailPosition: wordStatsWordDetailPosition,
  openWordDetail: openWordStatsDetail,
  closeWordDetail: closeWordStatsDetail
} = useWordStats();
const {
  kanaGrid: gojuuonKanaGrid,
  displayMode: gojuuonDisplayMode,
  setDisplayMode: gojuuonSetDisplayMode,
  selectedKana: gojuuonSelectedKana,
  selectKana: gojuuonSelectKana,
  isLoading: gojuuonIsLoading,
  loadError: gojuuonLoadError,
  loadEntries: loadGojuuonEntries,
  totalCount: gojuuonTotalCount,
  visibleStarts: gojuuonVisibleStarts,
  visibleContains: gojuuonVisibleContains,
  remainingStartsCount: gojuuonRemainingStartsCount,
  remainingContainsCount: gojuuonRemainingContainsCount,
  loadMoreStarts: loadMoreGojuuonStarts,
  loadMoreContains: loadMoreGojuuonContains,
  expandedWord: gojuuonExpandedWord,
  toggleWord: gojuuonToggleWord,
  getWordLyrics: getGojuuonWordLyrics,
  getLineEndTime: getGojuuonLineEndTime,
  lyricsLoading: gojuuonLyricsLoading,
  lyricsErrors: gojuuonLyricsErrors
} = useGojuuon({
  // stopGojuuonLine 在下方影子实例处定义；回调在用户交互时才执行，无定义顺序问题
  onStopPlayback: () => stopGojuuonLine()
});

// 分词调试页：无副作用工具页（不写库、不影响曲库版本），与播放器无耦合。
const {
  inputText: tokenizerInputText,
  result: tokenizerResult,
  isLoading: tokenizerIsLoading,
  error: tokenizerError,
  hideSymbols: tokenizerHideSymbols,
  copyState: tokenizerCopyState,
  charCount: tokenizerCharCount,
  inputLineCount: tokenizerInputLineCount,
  canSubmit: tokenizerCanSubmit,
  displayLines: tokenizerDisplayLines,
  tableRows: tokenizerTableRows,
  dictionaryMayBeMissing: tokenizerDictionaryMayBeMissing,
  previewDictionary: tokenizerPreviewDictionary,
  previewOptions: tokenizerPreviewOptions,
  effectiveDictionary: tokenizerEffectiveDictionary,
  isPreviewing: tokenizerIsPreviewing,
  previewLabel: tokenizerPreviewLabel,
  analyze: tokenizerAnalyze,
  clearInput: tokenizerClearInput,
  fillSample: tokenizerFillSample,
  copyResultJson: tokenizerCopyResultJson,
  loadPreviewOptions: tokenizerLoadPreviewOptions,
  selectedToken: tokenizerSelectedToken,
  wordDetail: tokenizerWordDetail,
  isLoadingWordDetail: tokenizerIsLoadingWordDetail,
  isWordPopupVisible: tokenizerIsWordPopupVisible,
  wordPopupPosition: tokenizerWordPopupPosition,
  openWordPopup: tokenizerOpenWordPopup,
  closeWordPopup: tokenizerCloseWordPopup
} = useTokenizer();
const {
  platforms: importPlatforms,
  selectedPlatform: importSelectedPlatform,
  url: importUrl,
  isParsing: importIsParsing,
  selectPlatform: selectImportPlatform,
  parsePlaylist
} = useImport();

const currentPlaylist = computed(() => {
  const raw = route.params.playlistId;
  const playlistId = Array.isArray(raw) ? raw[0] : raw;
  if (!playlistId) return undefined;
  return playlists.value.find((p) => p.id === playlistId);
});

// Titles shown in the custom title bar; per-page PageHeader hints were removed.
const PAGE_TITLES: Partial<Record<ViewId, string>> = {
  home: '首页',
  search: '搜词',
  library: '歌曲库',
  playlists: '播放列表',
  'word-stats': '歌词统计',
  gojuuon: '五十音',
  tokenize: '分词',
  import: '导入',
  settings: '设置'
};

const pageTitle = computed(() => {
  if (isNowPlayingOpen.value) {
    return '正在播放';
  }
  if (currentView.value === 'playlist-detail') {
    return currentPlaylist.value?.name ?? '播放列表';
  }
  return PAGE_TITLES[currentView.value] ?? 'Okashi';
});

const onUpdateWordStatsScope = (value: string) => {
  if (value !== 'library' && value !== 'playlist') {
    return;
  }
  // playbackQueue 在下方定义，取词放运行时回调里避免定义顺序问题
  const queueSongIds = [...new Set(playbackQueue.value.map((item) => item.songId))];
  void loadWordStats(value, wordStatsPosFilter.value, queueSongIds);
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
  const queueSongIds = [...new Set(playbackQueue.value.map((item) => item.songId))];
  void loadWordStats(wordStatsScope.value, value, queueSongIds);
};

const onSelectStatWord = (word: string) => {
  void runSearchFromHistory(word);
  navigateTo('search');
};

const handleParseImport = async () => {
  const result = await parsePlaylist();
  if (result) {
    addPlaylist(result);
  }
};

// Audio and lyrics state
const playbackRateDisplay = computed(() => `${playbackRate.value.toFixed(1)}x`);

const {
  furiganaEnabled,
  showLyricTranslation,
  showLyricRomaji,
  lyricPanelMode,
  showMetadataTranslation,
  showMetadataRomaji,
  showMetadataTimeline,
  lyricFontSize,
  lyricClickOffset,
  lyricClickOffsetDisplay,
  isLyricsContextMenuVisible,
  lyricsContextMenuPosition,
  lyricsContextMenuRef,
  closeLyricsContextMenu,
  openLyricsContextMenu,
  toggleLyricTranslation,
  toggleLyricRomaji,
  toggleMetadataTranslation,
  toggleMetadataRomaji,
  toggleMetadataTimeline,
  getLyricLineStyle,
  increaseLyricFontSize,
  decreaseLyricFontSize,
  resetLyricFontSize,
  adjustLyricClickOffset,
  resetLyricClickOffset,
  toggleFuriganaFromContextMenu,
  normalizeLyricFontSize,
  normalizeLyricClickOffset,
  isAdjustingLyricLayout
} = useLyricsDisplay({
  lyricsContainer
});

const isSearchLocked = computed(() => isRebuilding.value);

const {
  searchQuery,
  results,
  isSearching,
  hasSearched,
  searchHistory,
  searchHistoryLimit,
  queryMeta,
  onSearchInput,
  handleSearch,
  clearSearchHistory,
  removeSearchHistoryItem,
  runSearchFromHistory,
  applySearchHistoryLimit,
  loadSearchHistoryFromStorage,
  clampSearchHistoryLimit
} = useSearch({
  isSearchLocked,
  recordNoResultSearchHistory,
  setError: (message) => {
    error.value = message;
  },
  clearError: () => {
    error.value = '';
  },
  persistUiSettings: () => {
    persistUiSettings();
  },
  onSearchCompleted: () => {
    // Self-owned queue: every completed search replaces the queue wholesale.
    playbackQueue.value = buildQueueFromResults(results.value);
    if (currentPlayingHit.value) {
      currentQueueIndex.value = findQueueIndex(currentPlayingHit.value);
    }
  }
});

const backgroundImage = ref(FLAT_BACKGROUND);

const refreshBackgroundImage = () => {
  if (backgroundMode.value === 'album-cover' && playingSongId.value) {
    backgroundImage.value = `url("http://localhost:3001/api/cover-file?songId=${encodeURIComponent(playingSongId.value)}")`;
    return;
  }
  // Flat single-color background: the visible color comes from the --ok-base token.
  backgroundImage.value = FLAT_BACKGROUND;
};

const backgroundLayerKey = computed(
  () => `${themeMode.value}:${backgroundMode.value}:${playingSongId.value || 'none'}`
);

const backgroundLayerStyle = computed(() => {
  return {
    backgroundImage: backgroundImage.value,
    backgroundSize: 'cover',
    backgroundPosition: 'center',
    filter: `blur(${backgroundBlur.value}px)`,
    transform: 'scale(1.08)'
  };
});

const parseSongIdFallback = (songId: string) => {
  const [artist = '', ...titleParts] = songId.split(' - ');
  const title = titleParts.join(' - ');

  return {
    artist: artist || '-',
    title: title || songId
  };
};

const loadSongMetadata = async (songId: string) => {
  const normalizedSongId = songId.trim();
  if (!normalizedSongId) {
    currentSongMetadata.value = null;
    return;
  }

  const cached = songMetadataCache.value[normalizedSongId];
  if (cached) {
    currentSongMetadata.value = cached;
    return;
  }

  try {
    const response = await fetch(
      `http://localhost:3001/api/song-metadata?songId=${encodeURIComponent(normalizedSongId)}`
    );
    if (!response.ok) {
      throw new Error('Failed to load song metadata');
    }

    const metadata = (await response.json()) as SongMetadata;
    songMetadataCache.value = {
      ...songMetadataCache.value,
      [normalizedSongId]: metadata
    };

    if (playingSongId.value === normalizedSongId) {
      currentSongMetadata.value = metadata;
    }
  } catch {
    if (playingSongId.value === normalizedSongId) {
      currentSongMetadata.value = null;
    }
  }
};

const nowPlayingArtist = computed(() => {
  if (!playingSongId.value) {
    return '歌手：-';
  }

  const fallback = parseSongIdFallback(playingSongId.value);
  return `歌手：${currentSongMetadata.value?.artist || fallback.artist}`;
});

const nowPlayingTitle = computed(() => {
  if (!playingSongId.value) {
    return '未开始播放';
  }

  const fallback = parseSongIdFallback(playingSongId.value);
  return currentSongMetadata.value?.title || fallback.title;
});

const currentCoverUrl = computed(() => {
  if (!playingSongId.value) return undefined;
  return `http://localhost:3001/api/cover-file?songId=${encodeURIComponent(playingSongId.value)}`;
});

// Self-owned playback queue (subtask C). It used to be a computed flattening of
// search results; it is now an owned ref replaced wholesale on each new search,
// so the queue panel can remove entries without touching search result data.
const playbackQueue = ref<QueueEntry[]>([]);

const buildQueueFromResults = (searchResults: GroupedSearchResult[]): QueueEntry[] =>
  searchResults.flatMap((song) =>
    song.hits.map((hit) => ({
      ...hit,
      songId: song.songId,
      songTitle: parseSongIdFallback(song.songId).title
    }))
  );

// 进入歌词统计页时的加载逻辑见下方 useSettings/useSongList 之后（ADR-0018）：
// 需要 isRebuilding 与 playbackQueue 都就绪，故与重载助手集中定义。

const queryInfo = computed(() => {
  if (!queryMeta.value) {
    return null;
  }

  const primaryToken = queryMeta.value.tokens[0] ?? null;
  return {
    primaryToken,
    displayBase: primaryToken?.base ?? queryMeta.value.word,
    displayWord: queryMeta.value.word,
    originalWord: queryMeta.value.originalWord,
    normalizedByWanakana: queryMeta.value.normalizedByWanakana
  };
});

const canPlayPrevious = computed(() => currentQueueIndex.value > 0);

const canPlayNext = computed(() => {
  const queueLength = playbackQueue.value.length;
  return queueLength > 0 && currentQueueIndex.value >= 0 && currentQueueIndex.value < queueLength - 1;
});

const findQueueIndex = (target: SearchHitItem) =>
  playbackQueue.value.findIndex((item) => item.songId === target.songId && item.time === target.time);

const formatTime = (seconds: number): string => {
  const safeSeconds = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const mins = Math.floor(safeSeconds / 60);
  const secs = Math.floor(safeSeconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
};

const setLyricsContainerRef = (element: Element | ComponentPublicInstance | null) => {
  lyricsContainer.value = element instanceof HTMLDivElement ? element : null;
};

const setLyricsContextMenuRef = (element: Element | ComponentPublicInstance | null) => {
  lyricsContextMenuRef.value = element instanceof HTMLElement ? element : null;
};

const getEffectiveLyricTime = (lineTime: number) => Math.max(0, lineTime + lyricClickOffset.value);

const fetchSongLines = async (songId: string) => {
  const response = await fetch(`http://localhost:3001/api/song-lines?songId=${encodeURIComponent(songId)}`);
  if (!response.ok) {
    throw new Error('加载歌词时间轴失败');
  }
  const payload = (await response.json()) as { lines?: SongLine[] };
  songLines.value = payload.lines ?? [];
};

const {
  audioPlayer,
  activeAudioUrl,
  playingSongId,
  currentPlayTime,
  duration,
  isPlaying,
  currentQueueIndex,
  currentPlayingHit,
  volume,
  playbackRate,
  playResult: originalPlayResult,
  playPrevious,
  playNext,
  onLyricLineClick,
  togglePlay,
  onSeek,
  onVolumeChange,
  onPlaybackRateChange,
  setVolume,
  setPlaybackRate,
  handleAudioTimeUpdate,
  handleLoadedMetadata
} = useAudioPlayer({
  playbackQueue,
  fetchSongLines,
  findQueueIndex,
  getEffectiveLyricTime,
  onBeforeSwitchSong: () => {
    lyricClickOffset.value = 0;
  },
  setError: (message) => {
    error.value = message;
  },
  clearError: () => {
    error.value = '';
  }
});

const playResult = async (hit: SearchHitItem) => {
  await originalPlayResult(hit);
  if (playingSongId.value) {
    const fallback = parseSongIdFallback(playingSongId.value);
    recordRecentlyPlayed(playingSongId.value, fallback.title, fallback.artist, currentCoverUrl.value);
  }
};

const openNowPlaying = () => {
  // Default to tokenized lyrics when a song is already playing.
  nowPlayingLeftTab.value = playingSongId.value ? 'tokenization' : 'cover';
  isNowPlayingOpen.value = true;
};

const toggleNowPlaying = () => {
  if (isNowPlayingOpen.value) {
    isNowPlayingOpen.value = false;
    return;
  }
  openNowPlaying();
};

const toggleQueuePanel = () => {
  isQueuePanelOpen.value = !isQueuePanelOpen.value;
};

const closeQueuePanel = () => {
  isQueuePanelOpen.value = false;
};

// Whether a current queue entry exists. Bound to currentQueueIndex validity
// instead of the audio play/pause state so highlight and remove protection
// stay correct while paused.
const hasCurrentQueueItem = computed(() => currentQueueIndex.value >= 0);

const playQueueItem = async (index: number) => {
  const entry = playbackQueue.value[index];
  if (!entry) {
    return;
  }
  await playResult(entry);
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

const seekToLyricTime = (time: number) => {
  void onLyricLineClick(time);
};

const playSongById = async (songId: string) => {
  await playResult({ songId, time: 0, rawText: '', tokens: [] });
};

const playSongFromList = async (song: { songId: string }) => {
  await playResult({ songId: song.songId, time: 0, rawText: '', tokens: [] });
};

const {
  isShadowPlaying,
  shadowActiveKey,
  shadowIsLooping,
  shadowCurrentSegmentStart,
  playSingleLine,
  loopSingleLine,
  playMultipleSegments,
  loopMultipleSegments,
  stopShadowReading
} = useShadowReading({
  activeAudioUrl,
  volume,
  pauseMainAudio: () => {
    const audio = audioPlayer.value;
    if (audio && !audio.paused) {
      audio.pause();
    }
  }
});

// ── 五十音单句播放：第二个影子实例（自有音频 URL，与全局播放器相互独立）──
// 启动时暂停全局播放；句尾自动停止；结束后全局不自动恢复、不写最近播放。
const gojuuonAudioUrl = ref('');
const {
  isShadowPlaying: isGojuuonLinePlaying,
  isShadowPaused: isGojuuonLinePaused,
  shadowActiveKey: gojuuonLineActiveKey,
  playSingleLine: playGojuuonLineSegment,
  pauseShadowReading: pauseGojuuonLine,
  resumeShadowReading: resumeGojuuonLine,
  stopShadowReading: stopGojuuonLine
} = useShadowReading({
  activeAudioUrl: gojuuonAudioUrl,
  volume,
  pauseMainAudio: () => {
    const audio = audioPlayer.value;
    if (audio && !audio.paused) {
      audio.pause();
    }
  }
});

const gojuuonLinePlayState = computed(() => ({
  activeKey: gojuuonLineActiveKey.value,
  isPlaying: isGojuuonLinePlaying.value,
  isPaused: isGojuuonLinePaused.value
}));

// 状态机路由（设计 §3）：同 key 点播放中 = 暂停，点暂停中 = 继续；其余情况切换播放该句
const onGojuuonLinePlay = (payload: GojuuonLinePlayPayload) => {
  if (gojuuonLineActiveKey.value === payload.key) {
    if (isGojuuonLinePaused.value) {
      resumeGojuuonLine();
    } else {
      pauseGojuuonLine();
    }
    return;
  }
  gojuuonAudioUrl.value = `http://localhost:3001/api/audio-file?songId=${encodeURIComponent(payload.songId)}`;
  playGojuuonLineSegment(payload.time, payload.end, payload.key);
};

// 进入五十音页拉取单词全集（composable 内生命周期缓存，仅首次真正请求）；离开时停止单句播放
watch(currentView, (view) => {
  if (view === 'gojuuon') {
    void loadGojuuonEntries();
    return;
  }
  // 进入分词调试页时刷新可试跑词典：设置页里可能刚下载/切换过，
  // 每次进入都对一次，避免列表停留在旧状态（与派生页进页面对版本的既有做法一致）。
  if (view === 'tokenize') {
    void tokenizerLoadPreviewOptions();
    return;
  }
  stopGojuuonLine();
});

const metadataPinnedTokenLineTime = ref<number | null>(null);

const {
  displayedSongLines,
  activeLyricIndex,
  lyricTopSpacerHeight,
  lyricBottomSpacerHeight,
  isLyricTimelineVisible,
  timelineDisplayTime,
  setLyricLineRef,
  onLyricsScroll,
  onLyricsWheel,
  onLyricsPointerDown,
  onLyricsTouchStart,
  isManualLyricScrollActive,
  markManualLyricScroll,
  clearHideLyricScrollTimer
} = useLyricsTimeline({
  songLines,
  currentPlayTime,
  lyricClickOffset,
  lyricsContainer,
  closeLyricsContextMenu: () => {
    closeLyricsContextMenu();
  },
  isAdjustingLyricLayout
});

const metadataRomajiByTime = computed(() => {
  const record: Record<string, string> = {};
  for (const line of displayedSongLines.value) {
    if (!line.romajiText) {
      continue;
    }
    record[line.time.toFixed(3)] = line.romajiText;
  }
  return record;
});

const { lyricsMetadata, isLyricsMetadataLoading, lyricsMetadataError } = useLyricsMetadata({
  playingSongId
});

const isTokenizationPanelVisible = computed(() => isNowPlayingOpen.value && nowPlayingLeftTab.value === 'tokenization');

const forcedTokenizationLineTime = computed(() => {
  if (shadowCurrentSegmentStart.value !== null) {
    return shadowCurrentSegmentStart.value;
  }

  return metadataPinnedTokenLineTime.value;
});

const {
  lineTokens,
  isLoadingTokens,
  tokensError,
  selectedToken,
  wordDetail,
  isLoadingWordDetail,
  isWordPopupVisible,
  wordPopupPosition,
  openWordPopup,
  closeWordPopup
} = useTokenization({
  playingSongId,
  activeLyricIndex,
  displayedSongLines,
  forcedLineTime: forcedTokenizationLineTime,
  isTokenizationPanelVisible,
  onOpenWordPopup: () => {
    // Pause audio when opening word detail popup
    audioPlayer.value?.pause();
  }
});

const persistUiSettings = () => {
  try {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        searchHistoryLimit: searchHistoryLimit.value,
        themeMode: themeMode.value,
        backgroundMode: backgroundMode.value,
        backgroundBlur: backgroundBlur.value,
        furiganaEnabled: furiganaEnabled.value,
        recordNoResultSearchHistory: recordNoResultSearchHistory.value,
        showLyricTranslation: showLyricTranslation.value,
        showLyricRomaji: showLyricRomaji.value,
        lyricPanelMode: lyricPanelMode.value,
        showMetadataTranslation: showMetadataTranslation.value,
        showMetadataRomaji: showMetadataRomaji.value,
        showMetadataTimeline: showMetadataTimeline.value,
        lyricFontSize: lyricFontSize.value,
        lyricClickOffset: lyricClickOffset.value,
        audioDirs: settingsAudioDirs.value,
        lyricsDirs: settingsLyricsDirs.value,
        ankiConnectUrl: ankiConnectUrl.value,
        ankiDeckName: ankiDeckName.value,
        ankiMediaPath: ankiMediaPath.value,
        ankiNoteType: ankiNoteType.value
      })
    );
  } catch {
    // ignore storage write failure
  }
};

const {
  settingsAudioDirs,
  settingsLyricsDirs,
  isRebuilding,
  rebuildStatus,
  ankiConnectUrl,
  ankiDeckName,
  ankiMediaPath,
  ankiNoteType,
  applyLibraryPath,
  browseAudioDir,
  browseLyricsDir,
  removeAudioDir,
  removeLyricsDir,
  browseAnkiMediaPath,
  loadBackendSettings,
  stopRebuildPolling
} = useSettings({
  setError: (message) => {
    error.value = message;
  },
  clearError: () => {
    error.value = '';
  },
  persistUiSettings: () => {
    persistUiSettings();
  }
});

const {
  songs: songList,
  totalFileSize: songListTotalFileSize,
  isLoading: isSongListLoading,
  error: songListError,
  refreshSongs
} = useSongList();

// ── 曲库派生数据的刷新（ADR-0018）────────────────────────────────────────────
// 词频统计与五十音单词全集都来自当前曲库。音乐库路径由 D:\Music\jp 改为 F:\music\jp
// 后，查询参数（scope=library 时 songIds 恒为空）一字未变，此前缓存签名认为「同参、
// 可复用」，于是旧库数据被无限期沿用——曲库版本（useLibraryRevision）就是补上的那一维。

const reloadWordStats = () => {
  const queueSongIds = [...new Set(playbackQueue.value.map((item) => item.songId))];
  void loadWordStats(wordStatsScope.value, wordStatsPosFilter.value, queueSongIds);
};

// 进入歌词统计页：先对一次曲库版本（事件可能丢失，探测是兜底），再决定是否取数。
// 重建进行中不取——重建会先清空再分批写回 lyric_tokens，此刻取到的是半量数据；
// 重建结束由 isRebuilding 落回 false 触发补取。
const enterWordStatsView = async () => {
  await syncCorpusRevision();
  if (isRebuilding.value) {
    return;
  }
  reloadWordStats();
};

// 曲库变更时，正在看的派生数据页需要重新取数。
const reloadVisibleDerivedData = () => {
  if (currentView.value === 'word-stats') {
    if (!isRebuilding.value) {
      reloadWordStats();
    }
    return;
  }
  if (currentView.value === 'gojuuon') {
    void loadGojuuonEntries();
  }
};

// 进入歌词统计页时触发加载（同参数在 useWordStats 内按曲库版本去重；离开不清状态，
// 返回保留筛选与数据，但版本已变时会重新拉取）
watch(currentView, (view) => {
  if (view !== 'word-stats') {
    return;
  }
  void enterWordStatsView();
});

// 重建结束时补一次：重建期间被跳过的加载（以及重建完成事件早于轮询落回时）在此收口。
watch(isRebuilding, (next) => {
  if (!next) {
    reloadVisibleDerivedData();
  }
});

const { isAnkiModalOpen, currentAnkiTarget, openAnkiModal, closeAnkiModal, submitCard: submitAnkiCard } = useAnki();

const ankiModalRef = ref<InstanceType<typeof AnkiCardModal> | null>(null);

const handleAnkiSubmit = async (payload: AnkiCardPayload) => {
  const result = await submitAnkiCard(payload);
  if (result.status === 'error') {
    ankiModalRef.value?.setFeedback('error', result.message);
  } else {
    const msg =
      result.status === 'appended' ? `✓ 已追加例句（${payload.baseForm}）` : `✓ 已创建新卡片（${payload.baseForm}）`;
    ankiModalRef.value?.setFeedback('success', msg);
    setTimeout(() => closeAnkiModal(), 1800);
  }
};

const onUpdateSearchHistoryLimit = (value: number) => {
  searchHistoryLimit.value = value;
};

// 曲库变更（增量索引 / 重建 / 时长回填 / metadata 补全完成）自动刷新歌曲列表。
let unsubscribeLibraryUpdated: (() => void) | null = null;

const onGlobalPointerDown = (event: PointerEvent) => {
  const target = event.target;
  if (!(target instanceof Node)) {
    closeLyricsContextMenu();
    return;
  }

  const menuElement = lyricsContextMenuRef.value;
  if (isLyricsContextMenuVisible.value && (!menuElement || !menuElement.contains(target))) {
    closeLyricsContextMenu();
  }
};

const onGlobalKeyDown = (event: KeyboardEvent) => {
  if (event.key === 'Escape') {
    closeLyricsContextMenu();
  }
};

onMounted(() => {
  document.addEventListener('pointerdown', onGlobalPointerDown);
  document.addEventListener('keydown', onGlobalKeyDown);

  unsubscribeLibraryUpdated = window.okashi?.onLibraryUpdated?.((payload) => {
    // ADR-0018：曲库版本前进 → 各 composable 订阅的派生缓存就地作废；
    // 界面层再刷新歌曲列表与「正在看的」派生数据页。
    applyLibraryUpdatedPayload(payload);
    void refreshSongs();
    reloadVisibleDerivedData();
  }) ?? null;

  try {
    const rawSettings = localStorage.getItem(SETTINGS_KEY);
    if (rawSettings) {
      const parsed = JSON.parse(rawSettings) as {
        searchHistoryLimit?: number;
        themeMode?: ThemeMode;
        backgroundMode?: BackgroundMode;
        backgroundBlur?: number;
        furiganaEnabled?: boolean;
        recordNoResultSearchHistory?: boolean;
        showLyricTranslation?: boolean;
        showLyricRomaji?: boolean;
        lyricPanelMode?: 'timeline' | 'tokenization' | 'metadata';
        showMetadataTranslation?: boolean;
        showMetadataRomaji?: boolean;
        showMetadataTimeline?: boolean;
        lyricFontSize?: number;
        lyricClickOffset?: number;
        audioDirs?: string[];
        lyricsDirs?: string[];
        audioPath?: string;
        lyricsPath?: string;
        useSameLyricsPath?: boolean;
        libraryPath?: string;
        ankiConnectUrl?: string;
        ankiDeckName?: string;
        ankiMediaPath?: string;
        ankiNoteType?: string;
      };

      searchHistoryLimit.value = clampSearchHistoryLimit(parsed.searchHistoryLimit ?? 10);
      themeMode.value = parsed.themeMode === 'light' ? 'light' : 'dark';
      // 旧值 'gradient'（装饰渐变，ADR-0012 已移除）与其余未知值统一归到 'flat'。
      backgroundMode.value = parsed.backgroundMode === 'album-cover' ? 'album-cover' : 'flat';
      backgroundBlur.value = Math.min(40, Math.max(0, Number(parsed.backgroundBlur ?? 18)));
      furiganaEnabled.value = parsed.furiganaEnabled !== false;
      recordNoResultSearchHistory.value = parsed.recordNoResultSearchHistory !== false;
      showLyricRomaji.value = parsed.showLyricRomaji === true;
      if (showLyricRomaji.value) {
        showLyricTranslation.value = false;
      } else {
        showLyricTranslation.value = parsed.showLyricTranslation === true;
      }
      lyricPanelMode.value = ['timeline', 'tokenization', 'metadata'].includes(parsed.lyricPanelMode as string)
        ? (parsed.lyricPanelMode as 'timeline' | 'tokenization' | 'metadata')
        : 'timeline';
      showMetadataTranslation.value = parsed.showMetadataTranslation !== false;
      showMetadataRomaji.value = parsed.showMetadataRomaji === true;
      showMetadataTimeline.value = parsed.showMetadataTimeline !== false;
      lyricFontSize.value = normalizeLyricFontSize(parsed.lyricFontSize ?? 28);
      lyricClickOffset.value = normalizeLyricClickOffset(Number(parsed.lyricClickOffset ?? 0));

      if (Array.isArray(parsed.audioDirs) && parsed.audioDirs.length > 0) {
        settingsAudioDirs.value = parsed.audioDirs.filter((v) => typeof v === 'string' && v.trim());
      } else if (typeof parsed.audioPath === 'string' && parsed.audioPath.trim()) {
        settingsAudioDirs.value = [parsed.audioPath.trim()];
      } else if (typeof parsed.libraryPath === 'string' && parsed.libraryPath.trim()) {
        settingsAudioDirs.value = [parsed.libraryPath.trim()];
      }

      if (Array.isArray(parsed.lyricsDirs) && parsed.lyricsDirs.length > 0) {
        settingsLyricsDirs.value = parsed.lyricsDirs.filter((v) => typeof v === 'string' && v.trim());
      } else {
        const legacySame = typeof parsed.useSameLyricsPath === 'boolean' ? parsed.useSameLyricsPath : true;
        if (!legacySame && typeof parsed.lyricsPath === 'string' && parsed.lyricsPath.trim()) {
          settingsLyricsDirs.value = [parsed.lyricsPath.trim()];
        } else if (settingsAudioDirs.value.length > 0) {
          settingsLyricsDirs.value = [...settingsAudioDirs.value];
        }
      }

      if (typeof parsed.ankiConnectUrl === 'string' && parsed.ankiConnectUrl.trim()) {
        ankiConnectUrl.value = parsed.ankiConnectUrl.trim();
      }
      if (typeof parsed.ankiDeckName === 'string' && parsed.ankiDeckName.trim()) {
        ankiDeckName.value = parsed.ankiDeckName.trim();
      }
      if (typeof parsed.ankiMediaPath === 'string' && parsed.ankiMediaPath.trim()) {
        ankiMediaPath.value = parsed.ankiMediaPath.trim();
      }
      if (typeof parsed.ankiNoteType === 'string' && parsed.ankiNoteType.trim()) {
        const savedNoteType = parsed.ankiNoteType.trim();
        ankiNoteType.value = savedNoteType === 'Okashi' ? 'eggrolls-JLPT10k-v3' : savedNoteType;
      }
    }
  } catch {
    // ignore malformed ui settings
  }

  try {
    loadSearchHistoryFromStorage();
  } catch {
    searchHistory.value = [];
  } finally {
    loadBackendSettings();
  }
});

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onGlobalPointerDown);
  document.removeEventListener('keydown', onGlobalKeyDown);
  stopRebuildPolling();
  clearHideLyricScrollTimer();
  unsubscribeLibraryUpdated?.();
  unsubscribeLibraryUpdated = null;
});

watch(
  [
    themeMode,
    backgroundMode,
    backgroundBlur,
    furiganaEnabled,
    recordNoResultSearchHistory,
    showLyricTranslation,
    showLyricRomaji,
    lyricPanelMode,
    showMetadataTranslation,
    showMetadataRomaji,
    showMetadataTimeline,
    lyricFontSize,
    lyricClickOffset
  ],
  () => {
    persistUiSettings();
  }
);

watch([settingsAudioDirs, settingsLyricsDirs], () => {
  persistUiSettings();
});

watch(
  playingSongId,
  (songId) => {
    if (!songId) {
      currentSongMetadata.value = null;
      return;
    }

    const cached = songMetadataCache.value[songId];
    currentSongMetadata.value = cached ?? null;
    void loadSongMetadata(songId);
  },
  { immediate: true }
);

watch(
  [themeMode, backgroundMode, playingSongId],
  () => {
    refreshBackgroundImage();
  },
  { immediate: true }
);

watch(shadowCurrentSegmentStart, (segmentStart) => {
  if (segmentStart !== null) {
    metadataPinnedTokenLineTime.value = segmentStart;
  }
});

watch([lyricPanelMode, isPlaying], ([panelMode, playing]) => {
  if (panelMode === 'timeline' && playing) {
    metadataPinnedTokenLineTime.value = null;
  }
});

watch(playingSongId, () => {
  metadataPinnedTokenLineTime.value = null;
});

// Propagate theme to <html> so Teleport-ed elements (portals to body) inherit CSS vars
watch(
  themeMode,
  (mode) => {
    document.documentElement.dataset.theme = mode;
  },
  { immediate: true }
);

// ── RouterView 绑定表（ADR-0021）──────────────────────────────────────────────
// 等价于原先每个 View 的 v-if 分支模板绑定：数据仍由 App.vue 的 composables 统一持有，
// 这里按路由 name 组装 props / 事件（onXxx 键，kebab 事件经 Vue camelize 匹配）下发给当前 View。
const viewBindings = computed<Record<string, unknown>>(() => {
  switch (currentView.value) {
    case 'home':
      return {
        recentlyPlayed: recentlyPlayed.value,
        onPlaySong: playSongById
      };
    case 'search':
      return {
        searchQuery: searchQuery.value,
        isSearching: isSearching.value,
        isSearchLocked: isSearchLocked.value,
        searchHistory: searchHistory.value,
        queryInfo: queryInfo.value,
        error: error.value,
        hasSearched: hasSearched.value,
        results: results.value,
        formatTime,
        playResult,
        openAnkiModal,
        onSearchInput,
        handleSearch,
        clearSearchHistory,
        runSearchFromHistory,
        removeSearchHistoryItem,
        displayedSongLines: displayedSongLines.value,
        activeLyricIndex: activeLyricIndex.value,
        furiganaEnabled: furiganaEnabled.value,
        showLyricTranslation: showLyricTranslation.value,
        showLyricRomaji: showLyricRomaji.value,
        onLyricLineClick: seekToLyricTime,
        isManualLyricScrollActive,
        onLyricsManualScroll: markManualLyricScroll
      };
    case 'library':
      return {
        songs: songList.value,
        totalFileSize: songListTotalFileSize.value,
        isLoading: isSongListLoading.value,
        error: songListError.value,
        playingSongId: playingSongId.value,
        onPlay: playSongFromList,
        onRefresh: refreshSongs
      };
    case 'playlists':
      return {
        playlists: playlists.value,
        onCreatePlaylist: createPlaylist,
        onSelectPlaylist: (playlistId: string) => navigateTo('playlist-detail', { playlistId })
      };
    case 'playlist-detail':
      return {
        playlist: currentPlaylist.value,
        onBack: navigateBack,
        onPlaySong: playSongById
      };
    case 'word-stats':
      return {
        stats: wordStats.value,
        scope: wordStatsScope.value,
        posFilter: wordStatsPosFilter.value,
        totalCount: wordStatsTotalCount.value,
        totalWords: wordStatsTotalWords.value,
        remainingCount: wordStatsRemainingCount.value,
        isLoading: wordStatsIsLoading.value,
        loadError: wordStatsLoadError.value,
        isRebuilding: isRebuilding.value,
        detailToken: wordStatsDetailToken.value,
        wordDetail: wordStatsWordDetail.value,
        isLoadingWordDetail: wordStatsIsLoadingWordDetail.value,
        isWordDetailVisible: wordStatsIsWordDetailVisible.value,
        wordDetailPosition: wordStatsWordDetailPosition.value,
        'onUpdate:scope': onUpdateWordStatsScope,
        'onUpdate:posFilter': onUpdateWordStatsPosFilter,
        onLoadMore: loadMoreWordStats,
        onRetry: reloadWordStats,
        onSelectWord: onSelectStatWord,
        onOpenDetail: openWordStatsDetail,
        onCloseDetail: closeWordStatsDetail
      };
    case 'gojuuon':
      return {
        kanaGrid: gojuuonKanaGrid.value,
        displayMode: gojuuonDisplayMode.value,
        selectedKana: gojuuonSelectedKana.value,
        visibleStarts: gojuuonVisibleStarts.value,
        visibleContains: gojuuonVisibleContains.value,
        remainingStartsCount: gojuuonRemainingStartsCount.value,
        remainingContainsCount: gojuuonRemainingContainsCount.value,
        totalCount: gojuuonTotalCount.value,
        isLoading: gojuuonIsLoading.value,
        loadError: gojuuonLoadError.value,
        expandedWord: gojuuonExpandedWord.value,
        lyricsLoading: gojuuonLyricsLoading.value,
        lyricsErrors: gojuuonLyricsErrors.value,
        getWordLyrics: getGojuuonWordLyrics,
        getLineEndTime: getGojuuonLineEndTime,
        linePlayState: gojuuonLinePlayState.value,
        formatTime,
        playLine: onGojuuonLinePlay,
        onSelectKana: gojuuonSelectKana,
        'onUpdate:displayMode': gojuuonSetDisplayMode,
        onToggleWord: gojuuonToggleWord,
        onLoadMoreStarts: loadMoreGojuuonStarts,
        onLoadMoreContains: loadMoreGojuuonContains
      };
    case 'tokenize':
      return {
        inputText: tokenizerInputText.value,
        result: tokenizerResult.value,
        isAnalyzing: tokenizerIsLoading.value,
        error: tokenizerError.value,
        hideSymbols: tokenizerHideSymbols.value,
        copyState: tokenizerCopyState.value,
        charCount: tokenizerCharCount.value,
        inputLineCount: tokenizerInputLineCount.value,
        canSubmit: tokenizerCanSubmit.value,
        displayLines: tokenizerDisplayLines.value,
        tableRows: tokenizerTableRows.value,
        dictionaryMayBeMissing: tokenizerDictionaryMayBeMissing.value,
        previewDictionary: tokenizerPreviewDictionary.value,
        previewOptions: tokenizerPreviewOptions.value,
        effectiveDictionary: tokenizerEffectiveDictionary.value,
        isPreviewing: tokenizerIsPreviewing.value,
        previewLabel: tokenizerPreviewLabel.value,
        selectedToken: tokenizerSelectedToken.value,
        wordDetail: tokenizerWordDetail.value,
        isLoadingWordDetail: tokenizerIsLoadingWordDetail.value,
        isWordPopupVisible: tokenizerIsWordPopupVisible.value,
        wordPopupPosition: tokenizerWordPopupPosition.value,
        'onUpdate:inputText': (value: string) => {
          tokenizerInputText.value = value;
        },
        'onUpdate:hideSymbols': (value: boolean) => {
          tokenizerHideSymbols.value = value;
        },
        'onUpdate:previewDictionary': (value: string) => {
          tokenizerPreviewDictionary.value = value;
        },
        onSubmit: tokenizerAnalyze,
        onClear: tokenizerClearInput,
        onFillSample: tokenizerFillSample,
        onCopyJson: tokenizerCopyResultJson,
        onSelectToken: tokenizerOpenWordPopup,
        onClosePopup: tokenizerCloseWordPopup
      };
    case 'import':
      return {
        platforms: importPlatforms.value,
        selectedPlatform: importSelectedPlatform.value,
        url: importUrl.value,
        isParsing: importIsParsing.value,
        onSelectPlatform: selectImportPlatform,
        // 既有行为：原模板监听的是 `update-url`（与 emit 的 `update:url` 不匹配，实为死监听），
        // 为不改变行为原样保留，未在路由改造中顺手修复。
        onUpdateUrl: (value: string) => {
          importUrl.value = value;
        },
        onParse: handleParseImport
      };
    case 'settings':
      return {
        audioDirs: settingsAudioDirs.value,
        lyricsDirs: settingsLyricsDirs.value,
        isRebuilding: isRebuilding.value,
        searchHistoryLimit: searchHistoryLimit.value,
        recordNoResultSearchHistory: recordNoResultSearchHistory.value,
        themeMode: themeMode.value,
        backgroundMode: backgroundMode.value,
        backgroundBlur: backgroundBlur.value,
        furiganaEnabled: furiganaEnabled.value,
        ankiConnectUrl: ankiConnectUrl.value,
        ankiDeckName: ankiDeckName.value,
        ankiNoteType: ankiNoteType.value,
        ankiMediaPath: ankiMediaPath.value,
        onBrowseAudioDir: browseAudioDir,
        onApplyLibraryPath: applyLibraryPath,
        onBrowseLyricsDir: browseLyricsDir,
        onRemoveAudioDir: removeAudioDir,
        onRemoveLyricsDir: removeLyricsDir,
        onBrowseAnkiMediaPath: browseAnkiMediaPath,
        onApplySearchHistoryLimit: applySearchHistoryLimit,
        onPersist: persistUiSettings,
        'onUpdate:searchHistoryLimit': onUpdateSearchHistoryLimit,
        'onUpdate:recordNoResultSearchHistory': (value: boolean) => {
          recordNoResultSearchHistory.value = value;
        },
        'onUpdate:themeMode': (value: ThemeMode) => {
          themeMode.value = value;
        },
        'onUpdate:backgroundMode': (value: BackgroundMode) => {
          backgroundMode.value = value;
        },
        'onUpdate:backgroundBlur': (value: number) => {
          backgroundBlur.value = value;
        },
        'onUpdate:furiganaEnabled': (value: boolean) => {
          furiganaEnabled.value = value;
        },
        'onUpdate:ankiConnectUrl': (value: string) => {
          ankiConnectUrl.value = value;
        },
        'onUpdate:ankiDeckName': (value: string) => {
          ankiDeckName.value = value;
        },
        'onUpdate:ankiNoteType': (value: string) => {
          ankiNoteType.value = value;
        },
        'onUpdate:ankiMediaPath': (value: string) => {
          ankiMediaPath.value = value;
        }
      };
    default:
      return {};
  }
});

// Provide global audio player state and actions to avoid prop drilling in deeper views
provide(AudioPlayerStateKey, {
  playingSongId,
  isPlaying,
  currentPlayTime,
  duration,
  volume,
  playbackRate
});

provide(AudioPlayerActionsKey, {
  playResult,
  togglePlay,
  playPrevious,
  playNext,
  onSeek: seekToLyricTime,
  setVolume,
  setPlaybackRate
});
</script>

<style>
body {
  margin: 0;
  overflow: hidden;
  background: var(--ok-base);
}

/* 全局兜底焦点环：品牌 2px + offset 1px（DESIGN.md §7）。
   :where() 零特异性——任何组件级 focus 样式或 outline-none/outline-hidden 都能覆盖它，
   仅兜底替换浏览器默认橙色环（如业务主按钮、历史芯片、设置控件）。 */
:where(
  button:focus-visible,
  a:focus-visible,
  input:focus-visible,
  select:focus-visible,
  textarea:focus-visible,
  [tabindex]:focus-visible
) {
  outline: 2px solid var(--ok-brand);
  outline-offset: 1px;
}

.okashi-theme,
:root {
  /* ── Core tokens — ADR-0014 / DESIGN.md ── */
  --ok-base: #111113;
  --ok-surface-1: #18181b;
  --ok-surface-2: #202024;
  --ok-surface-3: #27272a;
  --ok-surface-active: #303035;
  --ok-divider: #212124;
  --ok-border: #27272a;
  --ok-border-strong: #3f3f46;
  --ok-border-emphasis: #52525b;
  --ok-text-primary: #f4f4f5;
  --ok-text-secondary: #a1a1aa;
  --ok-text-muted: #8f8f98;
  --ok-text-disabled: #52525b;
  --ok-brand: #ed2d7a;
  --ok-brand-hover: #f04e8f;
  --ok-brand-active: #d01e67;
  --ok-brand-text: #f06a9c;
  --ok-brand-subtle: rgba(237, 45, 122, 0.12);
  --ok-brand-muted: rgba(237, 45, 122, 0.45);
  --ok-brand-foreground: #ffffff;
  --ok-danger: #e5484d;
  --ok-overlay: rgba(0, 0, 0, 0.5);

  /* ── Motion tokens ── */
  --ok-motion-quick: 120ms;
  --ok-motion-base: 200ms;
  --ok-motion-slow: 320ms;
  --ok-ease: cubic-bezier(0.32, 0.72, 0, 1);

  /* ── Compat aliases: reference core tokens, consumed by not-yet-migrated components ── */
  --ok-shell-border: var(--ok-border);
  --ok-shell-divider: var(--ok-divider);
  --ok-chip-hover: rgba(244, 244, 245, 0.06);
  --ok-chip-active-bg: var(--ok-brand-subtle);
  --ok-chip-active-border: color-mix(in srgb, var(--ok-brand-text) 58%, transparent);
  --ok-control-bg: rgba(244, 244, 245, 0.06);
  --ok-control-hover: rgba(244, 244, 245, 0.11);
  --ok-control-border: var(--ok-border);
  --ok-control-text: var(--ok-text-primary);
  --ok-token-reading: var(--ok-brand-text);
  --ok-token-romaji: var(--ok-text-secondary);
  --ok-token-pos-bg: var(--ok-brand-subtle);
  --ok-token-pos-text: var(--ok-brand-text);
  --ok-entry-card-bg: rgba(244, 244, 245, 0.04);
  --ok-badge-accent-bg: var(--ok-brand-subtle);
  --ok-rebuild-card: var(--ok-surface-3);
  --ok-context-menu-bg: var(--ok-surface-3);
  --ok-scrollbar-thumb: rgba(161, 161, 170, 0.3);
  --ok-scrollbar-thumb-hover: rgba(161, 161, 170, 0.48);
  --ok-scrollbar-track: rgba(244, 244, 245, 0.05);
}

.okashi-theme[data-theme='light'],
html[data-theme='light'] {
  --ok-base: #fafafa;
  --ok-surface-1: #ffffff;
  --ok-surface-2: #f4f4f5;
  --ok-surface-3: #e4e4e7;
  --ok-surface-active: #d4d4d8;
  --ok-divider: #ececef;
  --ok-border: #e4e4e7;
  --ok-border-strong: #d4d4d8;
  --ok-border-emphasis: #a1a1aa;
  --ok-text-primary: #18181b;
  --ok-text-secondary: #52525b;
  --ok-text-muted: #6b6b73;
  --ok-text-disabled: #a1a1aa;
  --ok-brand: #ed2d7a;
  --ok-brand-hover: #d92068;
  --ok-brand-active: #c21a5d;
  --ok-brand-text: #c71e60;
  --ok-brand-subtle: rgba(237, 45, 122, 0.08);
  --ok-brand-muted: rgba(237, 45, 122, 0.45);
  --ok-brand-foreground: #ffffff;
  --ok-danger: #d03b3b;
  --ok-overlay: rgba(255, 255, 255, 0.4);

  --ok-chip-hover: rgba(24, 24, 27, 0.05);
  --ok-control-bg: rgba(24, 24, 27, 0.04);
  --ok-control-hover: rgba(24, 24, 27, 0.08);
  --ok-entry-card-bg: rgba(255, 255, 255, 0.72);
  --ok-scrollbar-thumb: rgba(24, 24, 27, 0.22);
  --ok-scrollbar-thumb-hover: rgba(24, 24, 27, 0.36);
  --ok-scrollbar-track: rgba(24, 24, 27, 0.05);
}

@media (prefers-reduced-motion: reduce) {
  .okashi-theme,
  :root {
    --ok-motion-quick: 0.01ms;
    --ok-motion-base: 0.01ms;
    --ok-motion-slow: 0.01ms;
  }
}

.ok-scroll {
  scrollbar-gutter: stable both-edges;
  scrollbar-width: thin;
  scrollbar-color: var(--ok-scrollbar-thumb) var(--ok-scrollbar-track);
}

.ok-scroll::-webkit-scrollbar {
  width: 10px;
  height: 10px;
}

.ok-scroll::-webkit-scrollbar-track {
  background: var(--ok-scrollbar-track);
  border-radius: 999px;
}

.ok-scroll::-webkit-scrollbar-thumb {
  background: var(--ok-scrollbar-thumb);
  border-radius: 999px;
  border: 2px solid transparent;
  background-clip: content-box;
  transition:
    background-color 180ms ease-out,
    box-shadow 180ms ease-out;
}

.ok-scroll::-webkit-scrollbar-thumb:hover {
  background: var(--ok-scrollbar-thumb-hover);
  border-radius: 999px;
  border: 2px solid transparent;
  background-clip: content-box;
  box-shadow: 0 0 0 1px color-mix(in oklab, var(--ok-scrollbar-thumb-hover), transparent 58%);
}

.furigana-line ruby {
  ruby-position: over;
}

.furigana-line rt {
  font-size: 0.45em;
  color: var(--ok-token-reading);
  user-select: none;
}
</style>
