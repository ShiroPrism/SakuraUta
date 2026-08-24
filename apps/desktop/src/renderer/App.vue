<template>
  <div class="okashi-theme relative isolate h-screen w-screen overflow-hidden" :data-theme="themeMode">
    <div class="pointer-events-none absolute inset-0 z-0 overflow-hidden">
      <div :key="backgroundLayerKey" class="h-full w-full" :style="backgroundLayerStyle"></div>
      <div class="absolute inset-0 bg-[var(--ok-overlay)]"></div>
    </div>

    <div v-if="isRebuilding" class="pointer-events-none absolute left-4 right-4 top-12 z-50">
      <div
        class="rounded-xl border border-[var(--ok-shell-border)] bg-[var(--ok-rebuild-card)] px-4 py-3 text-[var(--ok-text-primary)] shadow-[0_18px_34px_rgba(8,5,18,0.36)] backdrop-blur-sm"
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

    <CustomTitleBar class="relative z-20" :page-title="pageTitle" @navigate-settings="navigateTo('settings')" />

    <div class="relative z-10 flex h-[calc(100vh-38px)] flex-col overflow-hidden bg-[var(--ok-shell)]">
      <div class="flex min-h-0 flex-1">
        <SidebarNav :items="sidebarItems" :current-view="currentView" @select="navigateTo" />

        <main class="ok-scroll relative min-h-0 flex-1 overflow-y-auto">
          <HomeView v-if="currentView === 'home'" :recently-played="recentlyPlayed" @play-song="playSongById" />

          <SearchView
            v-else-if="currentView === 'search'"
            :search-query="searchQuery"
            :is-searching="isSearching"
            :is-search-locked="isSearchLocked"
            :search-history="searchHistory"
            :query-info="queryInfo"
            :should-show-english-gloss="shouldShowEnglishGloss"
            :query-gloss-loading="queryGlossLoading"
            :query-english-glosses="queryEnglishGlosses"
            :error="error"
            :has-searched="hasSearched"
            :results="results"
            :format-time="formatTime"
            :play-result="playResult"
            :open-anki-modal="openAnkiModal"
            :on-search-input="onSearchInput"
            :handle-search="handleSearch"
            :clear-search-history="clearSearchHistory"
            :run-search-from-history="runSearchFromHistory"
            :remove-search-history-item="removeSearchHistoryItem"
            :displayed-song-lines="displayedSongLines"
            :active-lyric-index="activeLyricIndex"
            :furigana-enabled="furiganaEnabled"
            :show-lyric-translation="showLyricTranslation"
            :show-lyric-romaji="showLyricRomaji"
            :on-lyric-line-click="seekToLyricTime"
            :is-manual-lyric-scroll-active="isManualLyricScrollActive"
            :on-lyrics-manual-scroll="markManualLyricScroll"
          />

          <LibraryView
            v-else-if="currentView === 'library'"
            :songs="songList"
            :is-loading="isSongListLoading"
            :error="songListError"
            :playing-song-id="playingSongId"
            @play="playSongFromList"
            @refresh="refreshSongs"
          />

          <PlaylistListView
            v-else-if="currentView === 'playlists'"
            :playlists="playlists"
            @create-playlist="createPlaylist"
            @select-playlist="navigateTo('playlist-detail', { playlistId: $event })"
          />

          <PlaylistDetailView
            v-else-if="currentView === 'playlist-detail'"
            :playlist="currentPlaylist"
            @back="navigateBack"
            @play-song="playSongById"
          />

          <WordStatsView
            v-else-if="currentView === 'word-stats'"
            :stats="wordStats"
            :scope="wordStatsScope"
            @update-scope="onUpdateWordStatsScope"
          />

          <GojuuonView
            v-else-if="currentView === 'gojuuon'"
            :kana-grid="kanaGrid"
            @select-kana="navigateTo('gojuuon-words', { kana: $event })"
          />

          <GojuuonWordListView
            v-else-if="currentView === 'gojuuon-words'"
            :kana="gojuuonKana"
            :words="gojuuonWords"
            @back="navigateBack"
            @select-word="onSelectGojuuonWord"
          />

          <ImportView
            v-else-if="currentView === 'import'"
            :platforms="importPlatforms"
            :selected-platform="importSelectedPlatform"
            :url="importUrl"
            :is-parsing="importIsParsing"
            @select-platform="selectImportPlatform"
            @update-url="importUrl = $event"
            @parse="handleParseImport"
          />

          <SettingsView
            v-else-if="currentView === 'settings'"
            :audio-dirs="settingsAudioDirs"
            :lyrics-dirs="settingsLyricsDirs"
            :dictionary-db-path="settingsDictionaryDbPath"
            :is-rebuilding="isRebuilding"
            :search-history-limit="searchHistoryLimit"
            :record-no-result-search-history="recordNoResultSearchHistory"
            :theme-mode="themeMode"
            :background-mode="backgroundMode"
            :background-blur="backgroundBlur"
            :furigana-enabled="furiganaEnabled"
            :anki-connect-url="ankiConnectUrl"
            :anki-deck-name="ankiDeckName"
            :anki-note-type="ankiNoteType"
            :anki-media-path="ankiMediaPath"
            :on-browse-audio-dir="browseAudioDir"
            :on-apply-library-path="applyLibraryPath"
            :on-browse-lyrics-dir="browseLyricsDir"
            :on-remove-audio-dir="removeAudioDir"
            :on-remove-lyrics-dir="removeLyricsDir"
            :on-browse-dictionary-db-path="browseDictionaryDbPath"
            :on-browse-anki-media-path="browseAnkiMediaPath"
            :on-apply-dictionary-db-path="applyDictionaryPath"
            :on-apply-search-history-limit="applySearchHistoryLimit"
            :on-persist="persistUiSettings"
            @update:dictionaryDbPath="settingsDictionaryDbPath = $event"
            @update:searchHistoryLimit="onUpdateSearchHistoryLimit"
            @update:recordNoResultSearchHistory="recordNoResultSearchHistory = $event"
            @update:themeMode="themeMode = $event"
            @update:backgroundMode="backgroundMode = $event"
            @update:backgroundBlur="backgroundBlur = $event"
            @update:furiganaEnabled="furiganaEnabled = $event"
            @update:ankiConnectUrl="ankiConnectUrl = $event"
            @update:ankiDeckName="ankiDeckName = $event"
            @update:ankiNoteType="ankiNoteType = $event"
            @update:ankiMediaPath="ankiMediaPath = $event"
          />
        </main>
      </div>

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
        @seek="onSeek"
        @previous="playPrevious"
        @toggle-play="togglePlay"
        @next="playNext"
        @playback-rate-input="onPlaybackRateChange"
        @volume-input="onVolumeChange"
        @playback-rate-change="setPlaybackRate"
        @volume-change="setVolume"
        @toggle-now-playing="toggleNowPlaying"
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
import SidebarNav from './components/navigation/SidebarNav.vue';
import BottomPlayerBar from './components/navigation/BottomPlayerBar.vue';
import CustomTitleBar from './components/navigation/CustomTitleBar.vue';
import NowPlayingOverlay from './components/NowPlayingOverlay.vue';
import AnkiCardModal from './components/AnkiCardModal.vue';
import HomeView from './views/HomeView.vue';
import SearchView from './views/SearchView.vue';
import LibraryView from './views/LibraryView.vue';
import PlaylistListView from './views/PlaylistListView.vue';
import PlaylistDetailView from './views/PlaylistDetailView.vue';
import WordStatsView from './views/WordStatsView.vue';
import GojuuonView from './views/GojuuonView.vue';
import GojuuonWordListView from './views/GojuuonWordListView.vue';
import ImportView from './views/ImportView.vue';
import SettingsView from './views/SettingsView.vue';
import { useNavigation } from './composables/useNavigation.js';
import { useRecentlyPlayed } from './composables/useRecentlyPlayed.js';
import { usePlaylists } from './composables/usePlaylists.js';
import { useWordStats } from './composables/useWordStats.js';
import { useGojuuon } from './composables/useGojuuon.js';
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
import type { AnkiCardPayload } from '../types/anki.js';
import type { SearchHitItem } from '../types/search.js';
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

type BackgroundMode = 'album-cover' | 'gradient';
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
const nowPlayingLeftTab = ref<'cover' | 'tokenization'>('cover');
const SETTINGS_KEY = 'okashi:desktop-settings';
const DARK_BACKGROUND = [
  'radial-gradient(circle at 14% 18%, rgba(64,96,239,0.42) 0%, transparent 32%)',
  'radial-gradient(circle at 82% 22%, rgba(237,45,122,0.30) 0%, transparent 28%)',
  'radial-gradient(circle at 56% 86%, rgba(167,78,255,0.28) 0%, transparent 30%)',
  'linear-gradient(145deg, #1a1332 0%, #0d0b18 100%)'
].join(', ');
const LIGHT_BACKGROUND = [
  'radial-gradient(circle at 16% 16%, rgba(64,96,239,0.20) 0%, transparent 32%)',
  'radial-gradient(circle at 82% 20%, rgba(237,45,122,0.18) 0%, transparent 28%)',
  'radial-gradient(circle at 58% 84%, rgba(167,78,255,0.16) 0%, transparent 28%)',
  'linear-gradient(160deg, #fff9ff 0%, #f5eeff 46%, #f6f8ff 100%)'
].join(', ');

// Navigation and prototype data
const { currentView, viewParams, sidebarItems, navigateTo, navigateBack } = useNavigation();
const { recentlyPlayed, recordRecentlyPlayed } = useRecentlyPlayed();
const { playlists, createPlaylist, addPlaylist } = usePlaylists();
const { scope: wordStatsScope, stats: wordStats, setScope: setWordStatsScope } = useWordStats();
const { kanaGrid, getWordsByKana } = useGojuuon();
const {
  platforms: importPlatforms,
  selectedPlatform: importSelectedPlatform,
  url: importUrl,
  isParsing: importIsParsing,
  selectPlatform: selectImportPlatform,
  parsePlaylist
} = useImport();

const currentPlaylist = computed(() => {
  const playlistId = viewParams.value.playlistId;
  if (!playlistId) return undefined;
  return playlists.value.find((p) => p.id === playlistId);
});

const gojuuonKana = computed(() => viewParams.value.kana ?? '');
const gojuuonWords = computed(() => getWordsByKana(gojuuonKana.value));

// Titles shown in the custom title bar; per-page PageHeader hints were removed.
const PAGE_TITLES: Partial<Record<ViewId, string>> = {
  home: '首页',
  search: '搜词',
  library: '歌曲库',
  playlists: '播放列表',
  'word-stats': '歌词统计',
  gojuuon: '五十音',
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
  if (currentView.value === 'gojuuon-words') {
    return `${gojuuonKana.value} 开头的单词`;
  }
  return PAGE_TITLES[currentView.value] ?? 'Okashi';
});

const onUpdateWordStatsScope = (value: string) => {
  if (value === 'library' || value === 'playlist') {
    setWordStatsScope(value);
  }
};

const onSelectGojuuonWord = () => {
  // PROTOTYPE-MOCK: open the now-playing overlay as a placeholder for song/lyric mock
  openNowPlaying();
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
  queryEnglishGlosses,
  queryGlossLoading,
  shouldShowEnglishGloss,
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
    if (currentPlayingHit.value) {
      currentQueueIndex.value = findQueueIndex(currentPlayingHit.value);
    }
  }
});

const backgroundImage = ref(DARK_BACKGROUND);

const refreshBackgroundImage = () => {
  if (backgroundMode.value === 'album-cover' && playingSongId.value) {
    backgroundImage.value = `url("http://localhost:3001/api/cover-file?songId=${encodeURIComponent(playingSongId.value)}")`;
    return;
  }
  backgroundImage.value = themeMode.value === 'light' ? LIGHT_BACKGROUND : DARK_BACKGROUND;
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

const playbackQueue = computed<SearchHitItem[]>(() =>
  results.value.flatMap((song) => song.hits.map((hit) => ({ ...hit, songId: song.songId })))
);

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
        dictionaryDbPath: settingsDictionaryDbPath.value,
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
  settingsDictionaryDbPath,
  isRebuilding,
  rebuildStatus,
  ankiConnectUrl,
  ankiDeckName,
  ankiMediaPath,
  ankiNoteType,
  applyLibraryPath,
  applyDictionaryPath,
  browseAudioDir,
  browseLyricsDir,
  removeAudioDir,
  removeLyricsDir,
  browseDictionaryDbPath,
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

const { songs: songList, isLoading: isSongListLoading, error: songListError, refreshSongs } = useSongList();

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
        dictionaryDbPath?: string;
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
      backgroundMode.value = parsed.backgroundMode === 'gradient' ? 'gradient' : 'album-cover';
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

      if (typeof parsed.dictionaryDbPath === 'string' && parsed.dictionaryDbPath.trim()) {
        settingsDictionaryDbPath.value = parsed.dictionaryDbPath.trim();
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

watch([settingsAudioDirs, settingsLyricsDirs, settingsDictionaryDbPath], () => {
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
  background: #0d0b18;
}

.okashi-theme,
:root {
  --colorCurewink: #4060ef;
  --colorCureidol: #ed2d7a;
  --colorCurekyunkyun: #a74eff;
  --ok-overlay: rgba(12, 8, 22, 0.44);
  --ok-rebuild-backdrop: rgba(10, 7, 20, 0.74);
  --ok-rebuild-card: rgba(29, 20, 51, 0.88);
  --ok-context-menu-bg: #221739;
  --ok-shell: rgba(26, 18, 44, 0.72);
  --ok-shell-strong: linear-gradient(180deg, rgba(26, 18, 44, 0.9), rgba(12, 10, 25, 0.97));
  --ok-shell-border: rgba(255, 255, 255, 0.14);
  --ok-shell-divider: rgba(255, 255, 255, 0.1);
  --ok-chip-hover: rgba(255, 255, 255, 0.08);
  --ok-chip-active-bg: rgba(167, 78, 255, 0.22);
  --ok-chip-active-border: rgba(167, 78, 255, 0.56);
  --ok-control-bg: rgba(255, 255, 255, 0.08);
  --ok-control-hover: rgba(255, 255, 255, 0.14);
  --ok-control-border: rgba(255, 255, 255, 0.16);
  --ok-control-text: rgba(247, 242, 255, 0.92);
  --ok-text-primary: #f7f2ff;
  --ok-text-secondary: rgba(231, 221, 248, 0.72);
  --ok-text-muted: rgba(216, 204, 238, 0.6);
  --ok-paper: rgba(252, 248, 255, 0.94);
  --ok-paper-soft: rgba(246, 239, 255, 0.74);
  --ok-paper-border: rgba(116, 96, 162, 0.18);
  --ok-paper-text: #352c49;
  --ok-paper-muted: #6d6388;
  --ok-paper-subtle: #8d80ad;
  --ok-token-reading: rgba(246, 204, 233, 0.88);
  --ok-token-romaji: rgba(179, 197, 255, 0.84);
  --ok-token-pos-bg: rgba(64, 96, 239, 0.14);
  --ok-token-pos-text: rgba(205, 218, 255, 0.86);
  --ok-entry-card-bg: rgba(255, 255, 255, 0.04);
  --ok-badge-idol-bg: rgba(237, 45, 122, 0.14);
  --ok-scrollbar-thumb: rgba(167, 78, 255, 0.46);
  --ok-scrollbar-thumb-hover: rgba(167, 78, 255, 0.62);
  --ok-scrollbar-track: rgba(255, 255, 255, 0.06);
}

.okashi-theme[data-theme='light'],
html[data-theme='light'] {
  --ok-overlay: rgba(255, 248, 255, 0.34);
  --ok-rebuild-backdrop: rgba(118, 97, 170, 0.28);
  --ok-rebuild-card: rgba(255, 251, 255, 0.94);
  --ok-context-menu-bg: #f7f2ff;
  --ok-shell: rgba(255, 255, 255, 0.68);
  --ok-shell-strong: linear-gradient(180deg, rgba(255, 255, 255, 0.82), rgba(247, 239, 255, 0.94));
  --ok-shell-border: rgba(118, 97, 170, 0.16);
  --ok-shell-divider: rgba(118, 97, 170, 0.12);
  --ok-chip-hover: rgba(64, 96, 239, 0.06);
  --ok-chip-active-bg: rgba(64, 96, 239, 0.1);
  --ok-chip-active-border: rgba(64, 96, 239, 0.34);
  --ok-control-bg: rgba(255, 255, 255, 0.72);
  --ok-control-hover: rgba(255, 255, 255, 0.94);
  --ok-control-border: rgba(118, 97, 170, 0.18);
  --ok-control-text: #4a3b6b;
  --ok-text-primary: #352c49;
  --ok-text-secondary: rgba(74, 59, 107, 0.72);
  --ok-text-muted: rgba(109, 99, 136, 0.72);
  --ok-paper: rgba(255, 253, 255, 0.96);
  --ok-paper-soft: rgba(246, 239, 255, 0.88);
  --ok-paper-border: rgba(118, 97, 170, 0.14);
  --ok-paper-text: #352c49;
  --ok-paper-muted: #62567f;
  --ok-paper-subtle: #8574a9;
  --ok-token-reading: rgba(195, 60, 120, 0.85);
  --ok-token-romaji: rgba(40, 65, 190, 0.8);
  --ok-token-pos-bg: rgba(64, 96, 239, 0.1);
  --ok-token-pos-text: rgba(40, 65, 180, 0.85);
  --ok-entry-card-bg: rgba(255, 255, 255, 0.7);
  --ok-badge-idol-bg: rgba(237, 45, 122, 0.1);
  --ok-scrollbar-thumb: rgba(64, 96, 239, 0.42);
  --ok-scrollbar-thumb-hover: rgba(64, 96, 239, 0.58);
  --ok-scrollbar-track: rgba(118, 97, 170, 0.1);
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
  color: rgba(218, 198, 255, 0.8);
  user-select: none;
}
</style>
