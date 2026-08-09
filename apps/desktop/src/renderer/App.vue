<template>
  <div class="okashi-theme relative isolate h-screen overflow-hidden p-7" :data-theme="themeMode">
    <div class="pointer-events-none absolute inset-0 z-0 overflow-hidden">
      <div :key="backgroundLayerKey" class="h-full w-full" :style="backgroundLayerStyle"></div>
      <div class="absolute inset-0 bg-[var(--ok-overlay)]"></div>
    </div>

    <div v-if="isRebuilding" class="pointer-events-none absolute left-4 right-4 top-4 z-50">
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

    <div class="relative z-10 grid h-[calc(100vh-56px)] grid-cols-2 gap-6 max-[1120px]:grid-cols-1">
      <section
        class="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-[18px] border border-[var(--ok-shell-border)] bg-[var(--ok-shell)] p-[22px] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] backdrop-blur-[18px] max-[1120px]:hidden"
      >
        <nav class="mb-4 border-b border-[var(--ok-shell-divider)] pb-3">
          <div class="grid grid-cols-4 gap-2 max-[640px]:grid-cols-2">
            <button
              v-for="item in LEFT_PANEL_ITEMS"
              :key="item.id"
              class="cursor-pointer rounded-xl border px-3 py-2.5 text-sm font-medium transition"
              :class="
                activePanel === item.id
                  ? 'border-[var(--ok-chip-active-border)] bg-[var(--ok-chip-active-bg)] text-[var(--ok-text-primary)] shadow-[0_10px_22px_rgba(167,78,255,0.18)]'
                  : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-text-secondary)] hover:bg-[var(--ok-control-hover)] hover:text-[var(--ok-text-primary)]'
              "
              @click="activePanel = item.id"
            >
              {{ item.label }}
            </button>
          </div>
        </nav>

        <div v-show="activePanel === 'search'" class="flex min-h-0 flex-1 flex-col">
          <SearchInputHistoryPanel
            :search-query="searchQuery"
            :is-searching="isSearching"
            :is-search-locked="isSearchLocked"
            :search-history="searchHistory"
            :on-search-input="onSearchInput"
            :handle-search="handleSearch"
            :clear-search-history="clearSearchHistory"
            :run-search-from-history="runSearchFromHistory"
            :remove-search-history-item="removeSearchHistoryItem"
          />

          <SearchResultsPanel
            :query-info="queryInfo"
            :should-show-english-gloss="shouldShowEnglishGloss"
            :query-gloss-loading="queryGlossLoading"
            :query-english-glosses="queryEnglishGlosses"
            :error="error"
            :is-searching="isSearching"
            :has-searched="hasSearched"
            :results="results"
            :format-time="formatTime"
            :play-result="playResult"
            :open-anki-modal="openAnkiModal"
          />
        </div>

        <TokenizationPanel
          v-show="activePanel === 'tokenization'"
          :line-tokens="lineTokens"
          :is-loading-tokens="isLoadingTokens"
          :tokens-error="tokensError"
          :selected-token="selectedToken"
          :word-detail="wordDetail"
          :is-loading-word-detail="isLoadingWordDetail"
          :is-word-popup-visible="isWordPopupVisible"
          :word-popup-position="wordPopupPosition"
          :open-word-popup="openWordPopup"
          :close-word-popup="closeWordPopup"
        />

        <SettingsPanel
          v-show="activePanel === 'settings'"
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
          :on-update-dictionary-db-path="
            (v) => {
              settingsDictionaryDbPath = v;
            }
          "
          :on-update-search-history-limit="
            (v) => {
              searchHistoryLimit = v;
            }
          "
          :on-update-record-no-result="
            (v) => {
              recordNoResultSearchHistory = v;
            }
          "
          :on-update-theme-mode="
            (v) => {
              themeMode = v;
            }
          "
          :on-update-background-mode="
            (v) => {
              backgroundMode = v;
            }
          "
          :on-update-background-blur="
            (v) => {
              backgroundBlur = v;
            }
          "
          :on-update-furigana-enabled="
            (v) => {
              furiganaEnabled = v;
            }
          "
          :on-update-anki-connect-url="
            (v) => {
              ankiConnectUrl = v;
            }
          "
          :on-update-anki-deck-name="
            (v) => {
              ankiDeckName = v;
            }
          "
          :on-update-anki-note-type="
            (v) => {
              ankiNoteType = v;
            }
          "
          :on-update-anki-media-path="
            (v) => {
              ankiMediaPath = v;
            }
          "
        />

        <SongListPanel
          v-show="activePanel === 'song-list'"
          :songs="songList"
          :is-loading="isSongListLoading"
          :error="songListError"
          :playing-song-id="playingSongId"
          @play="playSongFromList"
          @refresh="refreshSongs"
        />
      </section>

      <section
        class="grid min-h-0 grid-rows-[auto_minmax(0,1fr)_auto] gap-y-5 rounded-[20px] border border-[var(--ok-shell-border)] bg-[var(--ok-shell-strong)] p-[30px_30px_20px] shadow-[0_24px_56px_rgba(8,5,18,0.45)]"
      >
        <div
          class="flex items-start justify-between gap-4 text-[var(--ok-text-primary)] max-[1200px]:flex-col max-[1200px]:gap-2"
        >
          <div class="min-w-0">
            <h2
              class="mb-1.5 max-w-[500px] truncate text-[38px] leading-[1.1] font-bold max-[1200px]:text-[28px]"
              :title="nowPlayingTitle"
            >
              {{ nowPlayingTitle }}
            </h2>
            <p class="text-sm max-w-[500px] truncate text-[var(--ok-text-secondary)]">{{ nowPlayingArtist }}</p>
          </div>

          <div class="flex shrink-0 gap-2 max-[1200px]:self-end">
            <button
              class="cursor-pointer rounded-full border px-3 py-1.5 text-xs backdrop-blur-sm transition"
              :class="
                lyricPanelMode === 'timeline'
                  ? 'border-[var(--ok-chip-active-border)] bg-[var(--ok-chip-active-bg)] text-[var(--ok-text-primary)]'
                  : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)]'
              "
              @click="setLyricPanelMode('timeline')"
            >
              滚动歌词
            </button>
            <button
              class="cursor-pointer rounded-full border px-3 py-1.5 text-xs backdrop-blur-sm transition"
              :class="
                lyricPanelMode === 'metadata'
                  ? 'border-[var(--ok-chip-active-border)] bg-[var(--ok-chip-active-bg)] text-[var(--ok-text-primary)]'
                  : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)]'
              "
              @click="setLyricPanelMode('metadata')"
            >
              歌词元信息
            </button>
          </div>
        </div>

        <LyricsDisplayPanel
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
          :format-time="formatTime"
          :set-lyrics-container-ref="setLyricsContainerRef"
          :set-lyrics-context-menu-ref="setLyricsContextMenuRef"
          :set-lyric-line-ref="setLyricLineRef"
          :on-lyrics-scroll="onLyricsScroll"
          :on-lyrics-wheel="onLyricsWheel"
          :on-lyrics-pointer-down="onLyricsPointerDown"
          :on-lyrics-touch-start="onLyricsTouchStart"
          :open-lyrics-context-menu="openLyricsContextMenu"
          :on-lyric-line-click="onLyricLineClick"
          :get-lyric-line-style="getLyricLineStyle"
          :toggle-lyric-translation="toggleLyricTranslation"
          :toggle-lyric-romaji="toggleLyricRomaji"
          :toggle-metadata-translation="toggleMetadataTranslation"
          :toggle-metadata-romaji="toggleMetadataRomaji"
          :toggle-metadata-timeline="toggleMetadataTimeline"
          :is-shadow-playing="isShadowPlaying"
          :shadow-active-key="shadowActiveKey"
          :shadow-is-looping="shadowIsLooping"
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
        />

        <PlayerControls
          v-if="lyricPanelMode !== 'metadata'"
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
          @seek="onSeek"
          @previous="playPrevious"
          @toggle-play="togglePlay"
          @next="playNext"
          @playback-rate-input="onPlaybackRateChange"
          @volume-input="onVolumeChange"
          @playback-rate-change="setPlaybackRate"
          @volume-change="setVolume"
        />

        <audio
          ref="audioPlayer"
          :src="activeAudioUrl"
          class="hidden"
          @timeupdate="handleAudioTimeUpdate"
          @loadedmetadata="handleLoadedMetadata"
          @play="isPlaying = true"
          @pause="isPlaying = false"
        />
      </section>
    </div>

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
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { ComponentPublicInstance } from 'vue';
import type { SearchHitItem as SearchHit } from '../types/search.js';
import LyricsDisplayPanel from './components/LyricsDisplayPanel.vue';
import PlayerControls from './components/PlayerControls.vue';
import TokenizationPanel from './components/TokenizationPanel.vue';
import SearchInputHistoryPanel from './components/SearchInputHistoryPanel.vue';
import SearchResultsPanel from './components/SearchResultsPanel.vue';
import SongListPanel from './components/SongListPanel.vue';
import AnkiCardModal from './components/AnkiCardModal.vue';
import SettingsPanel from './components/SettingsPanel.vue';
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
type LeftPanelId = 'search' | 'tokenization' | 'settings' | 'song-list';

const LEFT_PANEL_ITEMS: ReadonlyArray<{ id: LeftPanelId; label: string }> = [
  { id: 'search', label: '搜词' },
  { id: 'tokenization', label: '分词' },
  { id: 'song-list', label: '歌曲' },
  { id: 'settings', label: '设置' }
];

const songLines = ref<SongLine[]>([]);
const error = ref('');
const activePanel = ref<LeftPanelId>('search');
const lyricsContainer = ref<HTMLDivElement | null>(null);
const backgroundMode = ref<BackgroundMode>('album-cover');
const themeMode = ref<ThemeMode>('dark');
const backgroundBlur = ref(18);
const recordNoResultSearchHistory = ref(true);
const currentSongMetadata = ref<SongMetadata | null>(null);
const songMetadataCache = ref<Record<string, SongMetadata>>({});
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
  setLyricPanelMode,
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

const playbackQueue = computed<SearchHit[]>(() =>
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

const findQueueIndex = (target: SearchHit) =>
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
  playResult,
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

const playSongFromList = async (song: { songId: string }) => {
  // Create a minimal SearchHit-like object to play from beginning
  await playResult({
    songId: song.songId,
    time: 0,
    rawText: '',
    tokens: []
  });
};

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

const isTokenizationPanelVisible = computed(() => activePanel.value === 'tokenization');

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
        lyricPanelMode?: 'timeline' | 'metadata';
        showMetadataTranslation?: boolean;
        showMetadataRomaji?: boolean;
        showMetadataTimeline?: boolean;
        lyricFontSize?: number;
        lyricClickOffset?: number;
        audioDirs?: string[];
        lyricsDirs?: string[];
        dictionaryDbPath?: string;
        // Legacy keys for migration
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
      lyricPanelMode.value = parsed.lyricPanelMode === 'metadata' ? 'metadata' : 'timeline';
      showMetadataTranslation.value = parsed.showMetadataTranslation !== false;
      showMetadataRomaji.value = parsed.showMetadataRomaji === true;
      showMetadataTimeline.value = parsed.showMetadataTimeline !== false;
      lyricFontSize.value = normalizeLyricFontSize(parsed.lyricFontSize ?? 28);
      lyricClickOffset.value = normalizeLyricClickOffset(Number(parsed.lyricClickOffset ?? 0));
      // Restore audioDirs/lyricsDirs (with migration from legacy single-path keys)
      if (Array.isArray(parsed.audioDirs) && parsed.audioDirs.length > 0) {
        settingsAudioDirs.value = parsed.audioDirs.filter((v) => typeof v === 'string' && v.trim());
      } else if (typeof parsed.audioPath === 'string' && parsed.audioPath.trim()) {
        // Migrate from legacy audioPath
        settingsAudioDirs.value = [parsed.audioPath.trim()];
      } else if (typeof parsed.libraryPath === 'string' && parsed.libraryPath.trim()) {
        // Migrate from legacy libraryPath
        settingsAudioDirs.value = [parsed.libraryPath.trim()];
      }

      if (Array.isArray(parsed.lyricsDirs) && parsed.lyricsDirs.length > 0) {
        settingsLyricsDirs.value = parsed.lyricsDirs.filter((v) => typeof v === 'string' && v.trim());
      } else {
        // Migrate from legacy lyricsPath or useSameLyricsPath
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
</script>

<style>
@import 'tailwindcss';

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
