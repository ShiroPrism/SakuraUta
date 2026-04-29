<template>
  <div
    class="relative isolate h-screen overflow-hidden p-7"
  >
    <div class="pointer-events-none absolute inset-0 z-0 overflow-hidden">
      <div :key="backgroundLayerKey" class="h-full w-full" :style="backgroundLayerStyle"></div>
      <div class="absolute inset-0 bg-[rgba(5,10,24,0.38)]"></div>
    </div>

    <div
      v-if="isRebuilding"
      class="absolute inset-0 z-50 grid place-items-center bg-[rgba(4,10,22,0.62)] backdrop-blur-sm"
    >
      <div class="rounded-xl border border-white/20 bg-[rgba(16,26,48,0.84)] px-8 py-6 text-center text-white">
        <p class="text-lg font-semibold">索引重建中...</p>
        <p class="mt-2 text-sm text-[rgba(220,231,255,0.8)]">{{ rebuildStatus.message || '正在执行 rebuild，期间已禁用搜索操作' }}</p>
        <p class="mt-1 text-xs text-[rgba(220,231,255,0.8)]">
          {{ rebuildStatus.processedSongs }} / {{ rebuildStatus.totalSongs || '?' }}
          <span v-if="rebuildStatus.failedSongs > 0">（失败 {{ rebuildStatus.failedSongs }}）</span>
        </p>
        <p v-if="rebuildStatus.currentSongId" class="mt-1 max-w-[560px] truncate text-xs text-[rgba(220,231,255,0.75)]">
          当前：{{ rebuildStatus.currentSongId }}
        </p>
      </div>
    </div>

    <div class="relative z-10 grid h-[calc(100vh-56px)] grid-cols-2 gap-6 max-[1200px]:grid-cols-1 max-[1200px]:grid-rows-[52vh_1fr]">
      <section
        class="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-[18px] border border-white/20 bg-white/13 p-[22px] backdrop-blur-[14px]"
      >
      <div class="mb-[18px] text-white">
        <div class="mb-2.5 flex items-start justify-between gap-3">
          <h1 class="text-[40px] leading-none font-bold">🎧 okashi</h1>
          <div class="flex gap-2 text-sm">
            <button
              class="cursor-pointer rounded-full border px-3 py-1"
              :class="activePanel === 'search' ? 'border-white bg-white/20 text-white' : 'border-white/40 bg-transparent text-white/75'"
              @click="activePanel = 'search'"
            >
              搜索
            </button>
            <button
              class="cursor-pointer rounded-full border px-3 py-1"
              :class="activePanel === 'tokenization' ? 'border-white bg-white/20 text-white' : 'border-white/40 bg-transparent text-white/75'"
              @click="activePanel = 'tokenization'"
            >
              分词
            </button>
            <button
              class="cursor-pointer rounded-full border px-3 py-1"
              :class="activePanel === 'settings' ? 'border-white bg-white/20 text-white' : 'border-white/40 bg-transparent text-white/75'"
              @click="activePanel = 'settings'"
            >
              设置
            </button>
            <button
              class="cursor-pointer rounded-full border px-3 py-1"
              :class="activePanel === 'song-list' ? 'border-white bg-white/20 text-white' : 'border-white/40 bg-transparent text-white/75'"
              @click="activePanel = 'song-list'"
            >
              歌曲
            </button>
          </div>
        </div>
        <p class="leading-[1.4]">让单词在音乐中被再次听见</p>
      </div>

      <template v-if="activePanel === 'search'">
      <SearchInputHistoryPanel
        :search-query="searchQuery"
        :is-searching="isSearching"
        :is-search-locked="isSearchLocked"
        :search-history="searchHistory"
        :on-search-input="onSearchInput"
        :handle-search="handleSearch"
        :clear-search-history="clearSearchHistory"
        :run-search-from-history="runSearchFromHistory"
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
      </template>

      <template v-else-if="activePanel === 'tokenization'">
        <TokenizationPanel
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
      </template>

      <div v-else-if="activePanel === 'settings'" class="min-h-0 flex-1 rounded-[14px] bg-[rgba(245,248,255,0.96)] p-4 overflow-y-auto">
        <div class="space-y-5 text-[#334061]">
          <div>
            <h3 class="text-base font-semibold">音乐文件绝对路径</h3>
            <p class="mt-1 text-xs text-[#5d6886]">每次更新路径都会触发一次 rebuild。</p>
            <div class="mt-2 flex gap-2">
              <input
                v-model="settingsAudioPath"
                class="flex-1 rounded-[10px] border border-[#d7dfef] bg-white px-3 py-2 text-sm outline-none"
                placeholder="例如：F:\\Music\\jp"
                :disabled="isRebuilding"
              />
              <button
                class="cursor-pointer rounded-[10px] border border-[#b9c5e6] bg-white px-3 py-2 text-sm font-semibold text-[#3f4c73] disabled:cursor-not-allowed disabled:opacity-60"
                :disabled="isRebuilding"
                @click="browseLibraryPath"
              >
                浏览...
              </button>
              <button
                class="cursor-pointer rounded-[10px] bg-[#4f68d5] px-3 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
                :disabled="isRebuilding"
                @click="applyLibraryPath"
              >
                保存并重建
              </button>
            </div>

            <div class="mt-3 grid gap-2 text-sm">
              <label class="flex items-center gap-2">
                <input v-model="useSameLyricsPath" :value="true" type="radio" :disabled="isRebuilding" />
                <span class="text-[#334061]">歌词文件与音乐文件同一路径</span>
              </label>
              <label class="flex items-center gap-2">
                <input v-model="useSameLyricsPath" :value="false" type="radio" :disabled="isRebuilding" />
                <span class="text-[#334061]">歌词文件单独路径</span>
              </label>
            </div>

            <div v-if="!useSameLyricsPath" class="mt-3">
              <h3 class="text-base font-semibold">歌词文件绝对路径</h3>
              <p class="mt-1 text-xs text-[#5d6886]">该目录必须包含 `.lrc` 歌词文件。</p>
              <div class="mt-2 flex gap-2">
                <input
                  v-model="settingsLyricsPath"
                  class="flex-1 rounded-[10px] border border-[#d7dfef] bg-white px-3 py-2 text-sm outline-none"
                  placeholder="例如：F:\\Music\\jp\\lyrics"
                  :disabled="isRebuilding"
                />
                <button
                  class="cursor-pointer rounded-[10px] border border-[#b9c5e6] bg-white px-3 py-2 text-sm font-semibold text-[#3f4c73] disabled:cursor-not-allowed disabled:opacity-60"
                  :disabled="isRebuilding"
                  @click="browseLyricsPath"
                >
                  浏览...
                </button>
              </div>
            </div>
          </div>

          <div>
            <h3 class="text-base font-semibold">搜索历史最大条数</h3>
            <div class="mt-2 flex items-center gap-3">
              <input
                v-model.number="searchHistoryLimit"
                type="number"
                min="1"
                max="100"
                class="w-28 rounded-[10px] border border-[#d7dfef] bg-white px-3 py-2 text-sm outline-none"
              />
              <button
                class="cursor-pointer rounded-[10px] bg-[#4f68d5] px-3 py-2 text-sm font-semibold text-white"
                @click="applySearchHistoryLimit"
              >
                应用
              </button>
            </div>
            <label class="mt-3 flex items-center gap-2 text-sm">
              <input v-model="recordNoResultSearchHistory" type="checkbox" class="h-4 w-4 accent-sky-500" />
              <span class="text-[#334061]">将无搜索结果的输入写入历史记录</span>
            </label>
          </div>

          <div>
            <h3 class="text-base font-semibold">界面背景</h3>
            <div class="mt-2 grid gap-3">
              <label class="flex items-center gap-2 text-sm">
                <span class="w-24 text-[#5d6886]">背景来源</span>
                <select v-model="backgroundMode" class="rounded-[10px] border border-[#d7dfef] bg-white px-3 py-2 text-sm outline-none">
                  <option value="album-cover">读取专辑封面（默认）</option>
                  <option value="gradient">默认渐变</option>
                </select>
              </label>
              <label class="flex items-center gap-2 text-sm">
                <span class="w-24 text-[#5d6886]">背景模糊</span>
                <input v-model.number="backgroundBlur" type="range" min="0" max="40" step="1" class="w-56 accent-sky-400" />
                <span class="text-xs text-[#5d6886]">{{ backgroundBlur }}px</span>
              </label>
              <label class="flex items-center gap-2 text-sm">
                <span class="w-24 text-[#5d6886]">歌词注音</span>
                <input v-model="furiganaEnabled" type="checkbox" class="h-4 w-4 accent-sky-500" />
                <span class="text-xs text-[#5d6886]">显示日语注音（ふりがな）</span>
              </label>
            </div>
          </div>
          <div>
            <h3 class="text-base font-semibold">Anki 制卡</h3>
            <p class="mt-1 text-xs text-[#5d6886]">需要安装 Anki 桌面版并启用 AnkiConnect 插件。默认笔记类型使用 eggrolls-JLPT10k-v3，卡片模板为“日-中”。</p>
            <div class="mt-3 space-y-3">
              <div>
                <label class="text-xs font-medium text-[#5d6886]">AnkiConnect 地址</label>
                <input
                  v-model="ankiConnectUrl"
                  class="mt-1 w-full rounded-[10px] border border-[#d7dfef] bg-white px-3 py-2 text-sm outline-none"
                  placeholder="http://localhost:8765"
                  @change="persistUiSettings"
                />
              </div>
              <div>
                <label class="text-xs font-medium text-[#5d6886]">默认牌组名称</label>
                <input
                  v-model="ankiDeckName"
                  class="mt-1 w-full rounded-[10px] border border-[#d7dfef] bg-white px-3 py-2 text-sm outline-none"
                  placeholder="eggrolls-JLPT10k-v3"
                  @change="persistUiSettings"
                />
              </div>
              <div>
                <label class="text-xs font-medium text-[#5d6886]">笔记类型名称</label>
                <input
                  v-model="ankiNoteType"
                  class="mt-1 w-full rounded-[10px] border border-[#d7dfef] bg-white px-3 py-2 text-sm outline-none"
                  placeholder="eggrolls-JLPT10k-v3"
                  @change="persistUiSettings"
                />
              </div>
              <div>
                <label class="text-xs font-medium text-[#5d6886]">Anki collection.media 文件夹路径</label>
                <div class="mt-1 flex gap-2">
                  <input
                    v-model="ankiMediaPath"
                    class="flex-1 rounded-[10px] border border-[#d7dfef] bg-white px-3 py-2 text-sm outline-none"
                    placeholder="例如：C:\\Users\\you\\AppData\\Roaming\\Anki2\\User 1\\collection.media"
                    @change="persistUiSettings"
                  />
                  <button
                    class="cursor-pointer rounded-[10px] border border-[#b9c5e6] bg-white px-3 py-2 text-sm font-semibold text-[#3f4c73]"
                    @click="browseAnkiMediaPath"
                  >
                    浏览...
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <SongListPanel
        v-else-if="activePanel === 'song-list'"
        :songs="songList"
        :is-loading="isSongListLoading"
        :error="songListError"
        :playing-song-id="playingSongId"
        @play="playSongFromList"
        @refresh="refreshSongs"
      />
      </section>

      <section
        class="grid min-h-0 grid-rows-[auto_1fr_auto] rounded-[20px] border border-white/20 bg-[linear-gradient(180deg,rgba(5,12,28,0.8),rgba(4,9,22,0.95))] p-[30px_30px_20px] shadow-[0_20px_40px_rgba(0,0,0,0.35)]"
      >
      <div class="min-w-0 text-[#f3f6ff]">
        <h2 class="mb-2.5 truncate text-[44px] leading-[1.08] max-[1200px]:text-[32px]" :title="nowPlayingTitle">{{ nowPlayingTitle }}</h2>
        <p class="text-[rgba(217,228,255,0.75)]">{{ nowPlayingArtist }}</p>
      </div>

      <LyricsDisplayPanel
        :lyric-panel-mode="lyricPanelMode"
        :is-lyric-timeline-visible="isLyricTimelineVisible"
        :timeline-display-time="timelineDisplayTime"
        :displayed-song-lines="displayedSongLines"
        :active-lyric-index="activeLyricIndex"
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
        :set-lyric-panel-mode="setLyricPanelMode"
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

interface DisplaySongLine {
  time: number;
  rawText: string;
  rubyText?: string;
  romajiText?: string;
  translationText?: string;
}

interface SongMetadata {
  songId: string;
  title: string;
  artist: string;
  album: string;
  hasCover: boolean;
}

type BackgroundMode = 'album-cover' | 'gradient';

const songLines = ref<SongLine[]>([]);
const error = ref('');
const activePanel = ref<'search' | 'tokenization' | 'settings' | 'song-list'>('search');
const lyricsContainer = ref<HTMLDivElement | null>(null);
const activeDictPreview = ref<{ hitKey: string; term: string; glosses: string[] } | null>(null);
const backgroundMode = ref<BackgroundMode>('album-cover');
const backgroundBlur = ref(18);
const recordNoResultSearchHistory = ref(true);
const currentSongMetadata = ref<SongMetadata | null>(null);
const songMetadataCache = ref<Record<string, SongMetadata>>({});
const SETTINGS_KEY = 'okashi:desktop-settings';
const DEFAULT_BACKGROUND = 'radial-gradient(circle at 10% 20%, #6d7cf7 0%, #0f1a2f 45%, #060b18 100%)';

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
  dictGlossCache,
  shouldShowEnglishGloss,
  onSearchInput,
  handleSearch,
  clearSearchHistory,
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

const backgroundImage = ref(DEFAULT_BACKGROUND);

const refreshBackgroundImage = () => {
  if (backgroundMode.value === 'album-cover' && playingSongId.value) {
    backgroundImage.value = `url("http://localhost:3001/api/cover-file?songId=${encodeURIComponent(playingSongId.value)}")`;
    return;
  }
  backgroundImage.value = DEFAULT_BACKGROUND;
};

const backgroundLayerKey = computed(() => `${backgroundMode.value}:${playingSongId.value || 'none'}`);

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
    const response = await fetch(`http://localhost:3001/api/song-metadata?songId=${encodeURIComponent(normalizedSongId)}`);
    if (!response.ok) {
      throw new Error('Failed to load song metadata');
    }

    const metadata = await response.json() as SongMetadata;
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

const buildHitKey = (songId: string, time: number) => `${songId}|${time}`;

const resolveTokenTerm = (token: SearchHit['tokens'][number]) => token.base?.trim() || token.surface?.trim();

const onTokenHover = async (hitKey: string, token: SearchHit['tokens'][number]) => {
  const term = resolveTokenTerm(token);
  if (!term) {
    return;
  }

  if (token.glosses && token.glosses.length > 0) {
    activeDictPreview.value = { hitKey, term, glosses: token.glosses };
    return;
  }

  const cached = dictGlossCache.value[term];
  if (cached && cached.length > 0) {
    activeDictPreview.value = { hitKey, term, glosses: cached };
    return;
  }

  activeDictPreview.value = { hitKey, term, glosses: [] };
  try {
    const response = await fetch(`http://localhost:3001/api/dict?term=${encodeURIComponent(term)}`);
    if (!response.ok) {
      return;
    }

    const payload = (await response.json()) as { term?: string; glosses?: string[] };
    const glosses = Array.isArray(payload.glosses) ? payload.glosses.filter((item) => typeof item === 'string' && item.trim().length > 0) : [];
    dictGlossCache.value = {
      ...dictGlossCache.value,
      [term]: glosses
    };

    if (activeDictPreview.value?.hitKey === hitKey && activeDictPreview.value.term === term) {
      activeDictPreview.value = { hitKey, term, glosses };
    }
  } catch {
    // ignore dict lookup failure
  }
};

const onTokenLeave = (hitKey: string) => {
  if (activeDictPreview.value?.hitKey === hitKey) {
    activeDictPreview.value = null;
  }
};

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

const {
  lyricsMetadata,
  isLyricsMetadataLoading,
  lyricsMetadataError
} = useLyricsMetadata({
  playingSongId
});

const isTokenizationPanelVisible = computed(() => activePanel.value === 'tokenization');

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
        audioPath: settingsAudioPath.value,
        lyricsPath: settingsLyricsPath.value,
        useSameLyricsPath: useSameLyricsPath.value,
        libraryPath: settingsAudioPath.value,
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
  settingsAudioPath,
  settingsLyricsPath,
  useSameLyricsPath,
  isRebuilding,
  rebuildStatus,
  ankiConnectUrl,
  ankiDeckName,
  ankiMediaPath,
  ankiNoteType,
  applyLibraryPath,
  browseLibraryPath,
  browseLyricsPath,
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
  isLoading: isSongListLoading,
  error: songListError,
  refreshSongs
} = useSongList();

const {
  isAnkiModalOpen,
  currentAnkiTarget,
  openAnkiModal,
  closeAnkiModal,
  submitCard: submitAnkiCard
} = useAnki();

const ankiModalRef = ref<InstanceType<typeof AnkiCardModal> | null>(null);

const handleAnkiSubmit = async (payload: AnkiCardPayload) => {
  const result = await submitAnkiCard(payload);
  if (result.status === 'error') {
    ankiModalRef.value?.setFeedback('error', result.message);
  } else {
    const msg = result.status === 'appended' ? `✓ 已追加例句（${payload.baseForm}）` : `✓ 已创建新卡片（${payload.baseForm}）`;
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
      if (typeof parsed.useSameLyricsPath === 'boolean') {
        useSameLyricsPath.value = parsed.useSameLyricsPath;
      }

      if (typeof parsed.audioPath === 'string' && parsed.audioPath.trim()) {
        settingsAudioPath.value = parsed.audioPath.trim();
      } else if (typeof parsed.libraryPath === 'string' && parsed.libraryPath.trim()) {
        settingsAudioPath.value = parsed.libraryPath.trim();
      }

      if (typeof parsed.lyricsPath === 'string' && parsed.lyricsPath.trim()) {
        settingsLyricsPath.value = parsed.lyricsPath.trim();
      }

      if (useSameLyricsPath.value && settingsAudioPath.value) {
        settingsLyricsPath.value = settingsAudioPath.value;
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

watch([backgroundMode, backgroundBlur, furiganaEnabled, recordNoResultSearchHistory, showLyricTranslation, showLyricRomaji, lyricPanelMode, showMetadataTranslation, showMetadataRomaji, showMetadataTimeline, lyricFontSize, lyricClickOffset], () => {
  persistUiSettings();
});

watch([settingsAudioPath, useSameLyricsPath], () => {
  if (useSameLyricsPath.value) {
    settingsLyricsPath.value = settingsAudioPath.value;
  }
  persistUiSettings();
});

watch(playingSongId, (songId) => {
  if (!songId) {
    currentSongMetadata.value = null;
    return;
  }

  const cached = songMetadataCache.value[songId];
  currentSongMetadata.value = cached ?? null;
  void loadSongMetadata(songId);
}, { immediate: true });

watch([backgroundMode, playingSongId], () => {
  refreshBackgroundImage();
}, { immediate: true });
</script>

<style>
@import "tailwindcss";

body {
  margin: 0;
  overflow: hidden;
}

.furigana-line ruby {
  ruby-position: over;
}

.furigana-line rt {
  font-size: 0.45em;
  color: rgba(214, 224, 252, 0.7);
  user-select: none;
}
</style>
