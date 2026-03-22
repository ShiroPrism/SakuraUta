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

    <div class="relative z-10 grid h-[calc(100vh-56px)] grid-cols-[0.46fr_0.54fr] gap-6 max-[1200px]:grid-cols-1 max-[1200px]:grid-rows-[52vh_1fr]">
      <section
        class="flex min-h-0 flex-col rounded-[18px] border border-white/20 bg-white/13 p-[22px] backdrop-blur-[14px]"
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
              :class="activePanel === 'settings' ? 'border-white bg-white/20 text-white' : 'border-white/40 bg-transparent text-white/75'"
              @click="activePanel = 'settings'"
            >
              设置
            </button>
          </div>
        </div>
        <p class="leading-[1.4]">让单词在音乐中被再次听见</p>
      </div>

      <template v-if="activePanel === 'search'">
      <div class="mb-[14px] flex gap-[10px]">
        <input
          v-model="searchQuery"
          type="text"
          class="flex-1 rounded-[10px] border-none bg-white/95 px-4 py-[13px] text-base outline-none focus:shadow-[0_0_0_3px_rgba(148,163,255,0.45)]"
          placeholder="输入日语或罗马音... (例如：食べる, taberu)"
          @input="onSearchInput"
          @keyup.enter="handleSearch"
          :disabled="isSearchLocked"
        />
        <button
          class="min-w-[88px] cursor-pointer rounded-[10px] border-none bg-white px-[18px] py-3 text-lg font-semibold transition duration-200 ease-out hover:-translate-y-px hover:shadow-[0_6px_20px_rgba(20,25,54,0.28)] disabled:cursor-not-allowed disabled:opacity-60"
          @click="handleSearch"
          :disabled="isSearching || isSearchLocked"
        >
          {{ isSearching ? '搜索中...' : '搜索' }}
        </button>
      </div>

      <div v-if="searchHistory.length > 0" class="mb-3 rounded-[10px] bg-white/65 px-3 py-2">
        <div class="mb-1 flex items-center justify-between text-xs text-[#5a6586]">
          <span>搜索历史</span>
          <button class="cursor-pointer text-[#516ad8]" @click="clearSearchHistory">清空</button>
        </div>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="(item, index) in searchHistory"
            :key="`${item}-${index}`"
            class="cursor-pointer rounded-full border border-[#d7deef] bg-white px-3 py-1 text-xs text-[#45506f]"
            @click="runSearchFromHistory(item)"
            :disabled="isSearchLocked"
          >
            {{ item }}
          </button>
        </div>
      </div>

      <div
        v-if="isSearchLocked"
        class="mb-3 rounded-[10px] border border-[rgba(255,210,114,0.4)] bg-[rgba(255,199,72,0.16)] px-3 py-[10px] text-[#ffe8bd]"
      >
        正在重建索引，暂不可搜索。
      </div>

      <div v-if="queryInfo" class="mb-3 rounded-[10px] bg-[#edf2ff] px-3 py-2 text-sm text-[#3f4b6d]">
        <div class="flex flex-wrap items-center gap-3">
          <span>原形：{{ queryInfo.displayBase }}</span>
          <span v-if="queryInfo.primaryToken?.reading">读音：{{ queryInfo.primaryToken.reading }}</span>
          <span v-if="queryInfo.primaryToken?.pos">词性：{{ queryInfo.primaryToken.pos }}</span>
        </div>
        <p v-if="queryInfo.normalizedByWanakana && queryInfo.originalWord !== queryInfo.displayWord" class="mt-1 text-xs leading-5 text-[#4a5576]">
          已转换：{{ queryInfo.originalWord }} -> {{ queryInfo.displayWord }}
        </p>
        <p v-if="shouldShowEnglishGloss" class="mt-1 text-xs leading-5 text-[#4a5576]">
          英文释义：
          <span v-if="queryGlossLoading">加载中...</span>
          <span v-else-if="queryEnglishGlosses.length > 0">{{ queryEnglishGlosses.join(' / ') }}</span>
          <span v-else>暂无</span>
        </p>
      </div>

      <div
        v-if="error"
        class="mb-3 rounded-[10px] border border-[rgba(255,114,114,0.4)] bg-[rgba(255,72,72,0.17)] px-3 py-[10px] text-[#ffd2d2]"
      >
        {{ error }}
      </div>

      <div class="min-h-0 flex-1 rounded-[14px] bg-[rgba(245,248,255,0.96)] p-3 overflow-y-auto">
        <div v-if="isSearching" class="px-[14px] py-6 text-center text-[#515b77]">正在搜索...</div>

        <div v-else-if="results.length === 0 && hasSearched" class="px-[14px] py-6 text-center text-[#515b77]">
          没有找到结果，请尝试其他单词。
        </div>

        <div v-else-if="results.length === 0" class="px-[14px] py-6 text-center text-[#515b77]">
          输入关键词开始搜索。
        </div>

        <ul v-else class="flex list-none flex-col gap-3">
          <li
            v-for="(song, songIndex) in results"
            :key="`${song.songId}-${songIndex}`"
            class="rounded-[10px] border border-[#e4e8f4] bg-white px-[10px] py-3"
          >
            <div class="mb-2 text-sm font-semibold text-[#516ad8]">{{ song.songId }}</div>
            <div class="flex flex-col gap-2">
              <button
                v-for="(hit, hitIndex) in song.hits"
                :key="`${song.songId}-${hit.time}-${hitIndex}`"
                class="cursor-pointer rounded-[8px] border border-[#edf1fb] bg-[#f8faff] px-[10px] py-2 text-left transition duration-150 ease-out hover:-translate-y-px hover:shadow-[0_8px_24px_rgba(99,111,169,0.12)]"
                @click="playResult({ ...hit, songId: song.songId })"
              >
                <div class="mb-[2px] flex items-baseline gap-2">
                  <span class="text-xs text-[#999]">@ {{ formatTime(hit.time) }}</span>
                </div>
                <p class="text-sm leading-[1.4] text-[#666]">{{ hit.rawText ?? '' }}</p>
              </button>
            </div>
          </li>
        </ul>
      </div>
      </template>

      <div v-else class="min-h-0 flex-1 rounded-[14px] bg-[rgba(245,248,255,0.96)] p-4 overflow-y-auto">
        <div class="space-y-5 text-[#334061]">
          <div>
            <h3 class="text-base font-semibold">音乐库绝对路径</h3>
            <p class="mt-1 text-xs text-[#5d6886]">该目录必须包含 `.lrc` 歌词文件。每次更新路径都会触发一次 rebuild。</p>
            <div class="mt-2 flex gap-2">
              <input
                v-model="settingsLibraryPath"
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
        </div>
      </div>
      </section>

      <section
        class="grid min-h-0 grid-rows-[auto_1fr_auto] rounded-[20px] border border-white/20 bg-[linear-gradient(180deg,rgba(5,12,28,0.8),rgba(4,9,22,0.95))] p-[30px_30px_20px] shadow-[0_20px_40px_rgba(0,0,0,0.35)]"
      >
      <div class="text-[#f3f6ff]">
        <h2 class="mb-2.5 text-[44px] leading-[1.08] max-[1200px]:text-[32px]">{{ nowPlayingTitle }}</h2>
        <p class="text-[rgba(217,228,255,0.75)]">{{ nowPlayingArtist }}</p>
      </div>

      <div class="relative mt-5 min-h-0">
        <div
          v-if="isLyricTimelineVisible"
          class="pointer-events-none absolute inset-x-0 top-1/2 z-10 flex -translate-y-1/2 items-center justify-between px-2 text-[rgba(214,224,252,0.66)]"
        >
          <span class="text-[30px] leading-none font-light tracking-[0.02em]">{{ formatTime(timelineDisplayTime) }}</span>
          <div class="flex items-center gap-2 text-[rgba(214,224,252,0.6)]">
            <span class="text-xl tracking-[0.3em]">······</span>
            <span class="grid h-7 w-7 place-items-center rounded-full border border-[rgba(214,224,252,0.38)] text-sm">▶</span>
          </div>
        </div>
        <div
          class="h-full overflow-y-auto pr-2"
          ref="lyricsContainer"
          @scroll="onLyricsScroll"
          @wheel.passive="onLyricsWheel"
          @pointerdown="onLyricsPointerDown"
          @touchstart.passive="onLyricsTouchStart"
          @contextmenu.prevent="openLyricsContextMenu"
        >
          <div class="flex flex-col gap-3 py-[38px] pb-[90px]">
          <div
            v-for="(line, index) in songLines"
            :key="`${line.time}-${index}`"
            :ref="(el) => setLyricLineRef(el, index)"
            class="flex cursor-pointer flex-col items-center text-center transition-all duration-200"
            :class="
              index === activeLyricIndex
                ? 'font-semibold text-white drop-shadow-[0_0_24px_rgba(140,181,255,0.45)]'
                : 'text-[rgba(212,222,248,0.52)]'
            "
            :style="getLyricLineStyle(index === activeLyricIndex)"
            @click="onLyricLineClick(line.time)"
          >
            <span v-if="furiganaEnabled" class="block furigana-line" v-html="line.rubyText || line.rawText"></span>
            <span v-else class="block">{{ line.rawText }}</span>
          </div>
        </div>
        </div>

        <div
          v-if="isLyricsContextMenuVisible"
          ref="lyricsContextMenuRef"
          class="fixed z-40 min-w-[220px] rounded-xl border border-white/20 bg-[rgba(18,26,48,0.94)] p-2 text-sm text-[rgba(227,236,255,0.95)] shadow-[0_10px_30px_rgba(0,0,0,0.35)] backdrop-blur"
          :style="{ left: `${lyricsContextMenuPosition.x}px`, top: `${lyricsContextMenuPosition.y}px` }"
        >
          <div class="px-2 py-1 text-xs text-[rgba(196,212,245,0.75)]">歌词字体大小</div>
          <div class="flex items-center gap-2 px-2 py-1">
            <button
              class="grid h-7 w-7 place-items-center rounded-md border border-white/20 bg-white/8 text-base hover:bg-white/16"
              @click="decreaseLyricFontSize"
            >
              −
            </button>
            <span class="min-w-[58px] text-center text-xs">{{ lyricFontSize }}px</span>
            <button
              class="grid h-7 w-7 place-items-center rounded-md border border-white/20 bg-white/8 text-base hover:bg-white/16"
              @click="increaseLyricFontSize"
            >
              +
            </button>
            <button
              class="ml-auto rounded-md border border-white/20 bg-white/8 px-2 py-1 text-xs hover:bg-white/16"
              @click="resetLyricFontSize"
            >
              默认
            </button>
          </div>

          <div class="my-1 h-px bg-white/10"></div>

          <div class="px-2 py-1 text-xs text-[rgba(196,212,245,0.75)]">歌词点击时间偏移</div>
          <div class="flex items-center gap-2 px-2 py-1">
            <button
              class="grid h-7 w-7 place-items-center rounded-md border border-white/20 bg-white/8 text-base hover:bg-white/16"
              @click="adjustLyricClickOffset(-0.5)"
            >
              ←
            </button>
            <div class="min-w-[90px] text-center text-xs text-sky-300">{{ lyricClickOffsetDisplay }}</div>
            <button
              class="grid h-7 w-7 place-items-center rounded-md border border-white/20 bg-white/8 text-base hover:bg-white/16"
              @click="adjustLyricClickOffset(0.5)"
            >
              →
            </button>
            <button
              class="ml-auto rounded-md border border-white/20 bg-white/8 px-2 py-1 text-xs hover:bg-white/16"
              @click="resetLyricClickOffset"
            >
              归零
            </button>
          </div>

          <div class="my-1 h-px bg-white/10"></div>

          <button
            class="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left hover:bg-white/12"
            @click="toggleFuriganaFromContextMenu"
          >
            <span>显示日语注音</span>
            <span class="text-xs text-sky-300">{{ furiganaEnabled ? '✓' : '' }}</span>
          </button>
        </div>
      </div>

      <div class="border-t border-white/15 pt-[14px]">
        <div class="grid grid-cols-[52px_1fr_52px] items-center gap-[10px] text-[rgba(220,231,255,0.76)]">
          <span class="text-sm">{{ formatTime(currentPlayTime) }}</span>
          <input
            class="w-full accent-amber-400"
            type="range"
            min="0"
            :max="Math.max(1, duration)"
            step="0.01"
            :value="currentPlayTime"
            @input="onSeek"
          />
          <span class="text-sm">{{ formatTime(duration) }}</span>
        </div>

        <div class="mt-[10px] flex items-center justify-center gap-5">
          <button
            class="h-[46px] w-[46px] cursor-pointer rounded-full border border-[rgba(255,255,255,0.22)] bg-[rgba(255,255,255,0.1)] text-xl text-[rgba(233,241,255,0.9)] transition duration-150 disabled:cursor-not-allowed disabled:opacity-40"
            :disabled="!canPlayPrevious"
            @click="playPrevious"
          >
            ⏮
          </button>
          <button
            class="h-[54px] w-[54px] cursor-pointer rounded-full border-none bg-amber-400 text-2xl shadow-[0_10px_24px_rgba(251,191,36,0.35)]"
            @click="togglePlay"
          >
            {{ isPlaying ? '⏸' : '▶' }}
          </button>
          <button
            class="h-[46px] w-[46px] cursor-pointer rounded-full border border-[rgba(255,255,255,0.22)] bg-[rgba(255,255,255,0.1)] text-xl text-[rgba(233,241,255,0.9)] transition duration-150 disabled:cursor-not-allowed disabled:opacity-40"
            :disabled="!canPlayNext"
            @click="playNext"
          >
            ⏭
          </button>
          <div class="flex min-w-[220px] items-center gap-2 text-[rgba(220,231,255,0.86)]">
            <span class="w-[22px]">🔊</span>
            <input
              class="flex-1 accent-sky-300"
              type="range"
              min="0"
              max="1"
              step="0.01"
              :value="volume"
              @input="onVolumeChange"
            />
            <span class="min-w-[38px] text-right text-xs">{{ Math.round(volume * 100) }}%</span>
          </div>
        </div>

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
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type ComponentPublicInstance } from 'vue';
import { isJapanese, toKana } from 'wanakana';

interface SearchHit {
  songId: string;
  time: number;
  rawText?: string;
  tokens: Array<{
    surface: string;
    base: string;
    reading?: string;
    pos?: string;
    matched: boolean;
    glosses?: string[];
  }>;
}

interface GroupedSearchResult {
  songId: string;
  hits: SearchHit[];
}

interface QueryTokenMeta {
  surface: string;
  base: string;
  pos: string;
  reading?: string;
}

interface SearchQueryMeta {
  originalWord: string;
  word: string;
  normalizedByWanakana: boolean;
  candidates: string[];
  tokens: QueryTokenMeta[];
}

interface SearchApiResponse {
  results: GroupedSearchResult[];
  query?: SearchQueryMeta;
}

interface SongLine {
  time: number;
  rawText: string;
  rubyText?: string;
}

type BackgroundMode = 'album-cover' | 'gradient';

const searchQuery = ref('');
const results = ref<GroupedSearchResult[]>([]);
const songLines = ref<SongLine[]>([]);
const isSearching = ref(false);
const isRebuilding = ref(false);
const hasSearched = ref(false);
const error = ref('');
const activePanel = ref<'search' | 'settings'>('search');
const audioPlayer = ref<HTMLAudioElement | null>(null);
const lyricsContainer = ref<HTMLDivElement | null>(null);
const lyricLineRefs = ref<Array<HTMLElement | null>>([]);
const activeAudioUrl = ref('');
const playingSongId = ref('');
const currentPlayTime = ref(0);
const duration = ref(0);
const isPlaying = ref(false);
const isLyricScrolling = ref(false);
const scrollFocusLyricIndex = ref(-1);
const currentQueueIndex = ref(-1);
const currentPlayingHit = ref<SearchHit | null>(null);
const volume = ref(0.85);
const searchHistory = ref<string[]>([]);
const searchHistoryLimit = ref(10);
const queryMeta = ref<SearchQueryMeta | null>(null);
const queryEnglishGlosses = ref<string[]>([]);
const queryGlossLoading = ref(false);
const activeDictPreview = ref<{ hitKey: string; term: string; glosses: string[] } | null>(null);
const dictGlossCache = ref<Record<string, string[]>>({});
const settingsLibraryPath = ref('');
const rebuildStatus = ref<{
  totalSongs: number;
  processedSongs: number;
  failedSongs: number;
  currentSongId: string;
  message: string;
  completed: boolean;
  startedAt: number;
  finishedAt: number;
}>({
  totalSongs: 0,
  processedSongs: 0,
  failedSongs: 0,
  currentSongId: '',
  message: '',
  completed: true,
  startedAt: 0,
  finishedAt: 0
});
const backgroundMode = ref<BackgroundMode>('album-cover');
const backgroundBlur = ref(18);
const furiganaEnabled = ref(true);
const lyricFontSize = ref(28);
const lyricClickOffset = ref(0);
const isLyricsContextMenuVisible = ref(false);
const lyricsContextMenuPosition = ref({ x: 0, y: 0 });
const lyricsContextMenuRef = ref<HTMLElement | null>(null);
let hideLyricScrollTimelineTimer: number | null = null;
let isAutoScrollingLyrics = false;
let isAdjustingLyricLayout = false;
let autoLyricScrollResetTimer: number | null = null;
let manualLyricScrollIntentTimer: number | null = null;
let hasManualLyricScrollIntent = false;
let rebuildPollTimer: number | null = null;
const SEARCH_HISTORY_KEY = 'okashi:search-history';
const SETTINGS_KEY = 'okashi:desktop-settings';
const DEFAULT_BACKGROUND = 'radial-gradient(circle at 10% 20%, #6d7cf7 0%, #0f1a2f 45%, #060b18 100%)';
const MIN_LYRIC_FONT_SIZE = 20;
const MAX_LYRIC_FONT_SIZE = 44;

const normalizeLyricFontSize = (value: number) => {
  if (!Number.isFinite(value)) {
    return 28;
  }
  return Math.min(MAX_LYRIC_FONT_SIZE, Math.max(MIN_LYRIC_FONT_SIZE, Math.round(value)));
};

const normalizeLyricClickOffset = (value: number): number => {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const rounded = Math.round(value * 2) / 2;
  return Object.is(rounded, -0) ? 0 : rounded;
};

const lyricClickOffsetDisplay = computed(() => {
  const value = lyricClickOffset.value;
  const prefix = value > 0 ? '+' : '';
  return `${prefix}${value.toFixed(1)}s`;
});

const isSearchLocked = computed(() => isRebuilding.value);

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

const nowPlayingArtist = computed(() => {
  if (!playingSongId.value) {
    return '歌手：-';
  }
  const [artist] = playingSongId.value.split(' - ');
  return `歌手：${artist || '-'}`;
});

const nowPlayingTitle = computed(() => {
  if (!playingSongId.value) {
    return '未开始播放';
  }
  const [, title] = playingSongId.value.split(' - ');
  return title || playingSongId.value;
});

const activeLyricIndex = computed(() => {
  if (!songLines.value.length) {
    return -1;
  }

  let index = -1;
  for (let cursor = 0; cursor < songLines.value.length; cursor += 1) {
    if (songLines.value[cursor].time <= currentPlayTime.value) {
      index = cursor;
    } else {
      break;
    }
  }
  return index;
});

const isLyricTimelineVisible = computed(() => isLyricScrolling.value);

const timelineDisplayTime = computed(() => {
  const index =
    isLyricScrolling.value && scrollFocusLyricIndex.value >= 0
      ? scrollFocusLyricIndex.value
      : activeLyricIndex.value;

  if (index < 0 || index >= songLines.value.length) {
    return currentPlayTime.value;
  }

  return songLines.value[index].time;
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

const normalizeSearchInputForDisplay = (text: string) => {
  if (!text) {
    return text;
  }

  return isJapanese(text) ? text : toKana(text, { IMEMode: true });
};

const setDisplayedSearchQuery = (text: string) => {
  searchQuery.value = normalizeSearchInputForDisplay(text);
};

const onSearchInput = (event: Event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) {
    return;
  }

  setDisplayedSearchQuery(target.value);
};

const KATAKANA_ONLY_PATTERN = /^[\u30A1-\u30FA\u30FD\u30FE\u30FC\u30FF\u3000\s・]+$/;

const isKatakanaOnly = (text: string) => {
  const trimmed = text.trim();
  return trimmed.length > 0 && KATAKANA_ONLY_PATTERN.test(trimmed);
};

const shouldShowEnglishGloss = computed(() => {
  if (!queryMeta.value) {
    return false;
  }
  return isKatakanaOnly(queryMeta.value.word);
});

const loadQueryEnglishGlosses = async (term: string) => {
  const normalizedTerm = term.trim();
  if (!normalizedTerm) {
    queryEnglishGlosses.value = [];
    return;
  }

  const cached = dictGlossCache.value[normalizedTerm];
  if (cached) {
    queryEnglishGlosses.value = cached;
    return;
  }

  queryGlossLoading.value = true;
  try {
    const response = await fetch(`http://localhost:3001/api/dict?term=${encodeURIComponent(normalizedTerm)}`);
    if (!response.ok) {
      queryEnglishGlosses.value = [];
      return;
    }

    const payload = (await response.json()) as { glosses?: string[] };
    const glosses = Array.isArray(payload.glosses)
      ? payload.glosses.filter((item) => typeof item === 'string' && item.trim().length > 0)
      : [];

    dictGlossCache.value = {
      ...dictGlossCache.value,
      [normalizedTerm]: glosses
    };
    queryEnglishGlosses.value = glosses;
  } catch {
    queryEnglishGlosses.value = [];
  } finally {
    queryGlossLoading.value = false;
  }
};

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

const scrollLyricLineToCenter = (targetIndex: number) => {
  if (targetIndex < 0) {
    return;
  }

  const lineElement = lyricLineRefs.value[targetIndex];
  const container = lyricsContainer.value;
  if (!lineElement || !container) {
    return;
  }

  const containerRect = container.getBoundingClientRect();
  const lineRect = lineElement.getBoundingClientRect();
  const lineTopInContainer = lineRect.top - containerRect.top + container.scrollTop;
  const offsetTop = lineTopInContainer - (container.clientHeight - lineRect.height) / 2;

  isAutoScrollingLyrics = true;
  if (autoLyricScrollResetTimer !== null) {
    window.clearTimeout(autoLyricScrollResetTimer);
  }
  container.scrollTo({
    top: Math.max(0, offsetTop),
    behavior: 'auto'
  });
  autoLyricScrollResetTimer = window.setTimeout(() => {
    isAutoScrollingLyrics = false;
    autoLyricScrollResetTimer = null;
  }, 220);
};

watch(activeLyricIndex, async (nextIndex) => {
  if (nextIndex < 0 || isLyricScrolling.value) {
    return;
  }
  await nextTick();
  scrollLyricLineToCenter(nextIndex);
});

const setLyricLineRef = (element: Element | ComponentPublicInstance | null, index: number) => {
  lyricLineRefs.value[index] = element instanceof HTMLElement ? element : null;
};

const formatTime = (seconds: number): string => {
  const safeSeconds = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const mins = Math.floor(safeSeconds / 60);
  const secs = Math.floor(safeSeconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
};

const fetchSongLines = async (songId: string) => {
  const response = await fetch(`http://localhost:3001/api/song-lines?songId=${encodeURIComponent(songId)}`);
  if (!response.ok) {
    throw new Error('加载歌词时间轴失败');
  }
  const payload = (await response.json()) as { lines?: SongLine[] };
  songLines.value = payload.lines ?? [];
  lyricLineRefs.value = [];
};

const persistSearchHistory = (items: string[]) => {
  try {
    localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(items));
  } catch {
    // ignore storage write failure
  }
};

const persistUiSettings = () => {
  try {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        searchHistoryLimit: searchHistoryLimit.value,
        backgroundMode: backgroundMode.value,
        backgroundBlur: backgroundBlur.value,
        furiganaEnabled: furiganaEnabled.value,
        lyricFontSize: lyricFontSize.value,
        lyricClickOffset: lyricClickOffset.value,
        libraryPath: settingsLibraryPath.value
      })
    );
  } catch {
    // ignore storage write failure
  }
};

const clampSearchHistoryLimit = (value: number): number => {
  if (!Number.isFinite(value)) {
    return 10;
  }
  return Math.min(100, Math.max(1, Math.floor(value)));
};

const trimSearchHistoryToLimit = () => {
  const next = searchHistory.value.slice(0, searchHistoryLimit.value);
  searchHistory.value = next;
  persistSearchHistory(next);
};

const pushSearchHistory = (word: string) => {
  const normalized = word.trim();
  if (!normalized) {
    return;
  }
  const next = [normalized, ...searchHistory.value.filter((item) => item !== normalized)].slice(0, searchHistoryLimit.value);
  searchHistory.value = next;
  persistSearchHistory(next);
};

const clearSearchHistory = () => {
  searchHistory.value = [];
  persistSearchHistory([]);
};

const runSearchFromHistory = async (word: string) => {
  if (isSearchLocked.value) {
    return;
  }
  setDisplayedSearchQuery(word);
  await handleSearch();
};

const applySearchHistoryLimit = () => {
  searchHistoryLimit.value = clampSearchHistoryLimit(searchHistoryLimit.value);
  trimSearchHistoryToLimit();
  persistUiSettings();
};

const applyLibraryPath = async () => {
  if (isRebuilding.value) {
    return;
  }

  const pathValue = settingsLibraryPath.value.trim();
  if (!pathValue) {
    error.value = '请先填写音乐库绝对路径';
    return;
  }

  isRebuilding.value = true;
  error.value = '';
  try {
    const response = await fetch('http://localhost:3001/api/settings/library', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ libraryDir: pathValue })
    });

    const payload = (await response.json()) as { error?: string; libraryDir?: string };
    if (!response.ok) {
      throw new Error(payload.error || '更新路径失败');
    }

    settingsLibraryPath.value = payload.libraryDir ?? pathValue;
    persistUiSettings();
  } catch (updateError) {
    error.value = `更新失败: ${updateError instanceof Error ? updateError.message : '未知错误'}`;
  } finally {
    await loadBackendSettings();
    if (!isRebuilding.value) {
      stopRebuildPolling();
    }
  }
};

const browseLibraryPath = async () => {
  if (isRebuilding.value) {
    return;
  }

  if (!window.okashi?.pickLibraryDirectory) {
    error.value = '当前模式不支持系统目录选择，请在桌面应用中使用该功能';
    return;
  }

  try {
    const selectedPath = await window.okashi.pickLibraryDirectory();
    if (selectedPath) {
      settingsLibraryPath.value = selectedPath;
      persistUiSettings();
    }
  } catch (pickError) {
    error.value = `打开目录选择器失败: ${pickError instanceof Error ? pickError.message : '未知错误'}`;
  }
};

const loadBackendSettings = async () => {
  try {
    const response = await fetch('http://localhost:3001/api/settings');
    if (!response.ok) {
      return;
    }

    const payload = (await response.json()) as {
      libraryDir?: string;
      rebuildInProgress?: boolean;
      rebuildProgress?: {
        totalSongs?: number;
        processedSongs?: number;
        failedSongs?: number;
        currentSongId?: string;
        message?: string;
        completed?: boolean;
        startedAt?: number;
        finishedAt?: number;
      };
    };
    if (typeof payload.libraryDir === 'string' && payload.libraryDir.trim()) {
      settingsLibraryPath.value = payload.libraryDir;
    }
    isRebuilding.value = Boolean(payload.rebuildInProgress);

    if (payload.rebuildProgress) {
      rebuildStatus.value = {
        totalSongs: Number(payload.rebuildProgress.totalSongs ?? 0),
        processedSongs: Number(payload.rebuildProgress.processedSongs ?? 0),
        failedSongs: Number(payload.rebuildProgress.failedSongs ?? 0),
        currentSongId: String(payload.rebuildProgress.currentSongId ?? ''),
        message: String(payload.rebuildProgress.message ?? ''),
        completed: Boolean(payload.rebuildProgress.completed ?? false),
        startedAt: Number(payload.rebuildProgress.startedAt ?? 0),
        finishedAt: Number(payload.rebuildProgress.finishedAt ?? 0)
      };
    }
  } catch {
    // ignore backend settings read failure
  }
};

const stopRebuildPolling = () => {
  if (rebuildPollTimer !== null) {
    window.clearInterval(rebuildPollTimer);
    rebuildPollTimer = null;
  }
};

const startRebuildPolling = () => {
  if (rebuildPollTimer !== null) {
    return;
  }

  rebuildPollTimer = window.setInterval(async () => {
    await loadBackendSettings();
    if (!isRebuilding.value) {
      stopRebuildPolling();
    }
  }, 1200);
};

const handleSearch = async () => {
  if (isSearchLocked.value) {
    return;
  }

  if (!searchQuery.value.trim()) {
    return;
  }

  isSearching.value = true;
  error.value = '';
  hasSearched.value = true;

  try {
    let payload: SearchApiResponse | GroupedSearchResult[];

    if (window.okashi?.search) {
      payload = await window.okashi.search(searchQuery.value);
    } else {
      const response = await fetch(`http://localhost:3001/api/search?word=${encodeURIComponent(searchQuery.value)}`);
      if (!response.ok) {
        throw new Error('搜索请求失败');
      }
      payload = await response.json();
    }

    const normalized = Array.isArray(payload) ? { results: payload, query: undefined } : payload;
    results.value = normalized.results ?? [];
    queryMeta.value = normalized.query ?? null;
    queryEnglishGlosses.value = [];
    queryGlossLoading.value = false;

    if (normalized.query && isKatakanaOnly(normalized.query.word)) {
      const term = normalized.query.tokens[0]?.base ?? normalized.query.word;
      await loadQueryEnglishGlosses(term);
    }

    pushSearchHistory(normalized.query?.word ?? searchQuery.value);
    if (currentPlayingHit.value) {
      currentQueueIndex.value = findQueueIndex(currentPlayingHit.value);
    }
  } catch (searchError) {
    error.value = `搜索失败: ${searchError instanceof Error ? searchError.message : '未知错误'}`;
    results.value = [];
    queryMeta.value = null;
    queryEnglishGlosses.value = [];
    queryGlossLoading.value = false;
  } finally {
    isSearching.value = false;
  }
};

const ensureAudioReady = async (audio: HTMLAudioElement) => {
  if (audio.readyState >= 1) {
    return;
  }

  await new Promise<void>((resolve, reject) => {
    const onLoadedMetadata = () => {
      cleanup();
      resolve();
    };

    const onError = () => {
      cleanup();
      reject(new Error('音频加载失败'));
    };

    const cleanup = () => {
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      audio.removeEventListener('error', onError);
    };

    audio.addEventListener('loadedmetadata', onLoadedMetadata, { once: true });
    audio.addEventListener('error', onError, { once: true });
  });
};

const playResult = async (result: SearchHit) => {
  error.value = '';

  try {
    const resolvedAudioUrl = `http://localhost:3001/api/audio-file?songId=${encodeURIComponent(result.songId)}`;

    const shouldResetSource = activeAudioUrl.value !== resolvedAudioUrl;
    if (shouldResetSource) {
      activeAudioUrl.value = resolvedAudioUrl;
      playingSongId.value = result.songId;
      await fetchSongLines(result.songId);
      await nextTick();
    }

    const audio = audioPlayer.value;
    if (!audio) {
      throw new Error('播放器初始化失败');
    }

    if (shouldResetSource) {
      audio.load();
    }

    await ensureAudioReady(audio);
    audio.currentTime = Math.max(0, result.time);
    currentPlayTime.value = audio.currentTime;
    await audio.play();
    currentPlayingHit.value = { ...result };
    currentQueueIndex.value = findQueueIndex(result);
  } catch (playError) {
    error.value = `播放失败: ${playError instanceof Error ? playError.message : '未知错误'}`;
  }
};

const playPrevious = async () => {
  if (!canPlayPrevious.value) {
    return;
  }
  const targetIndex = currentQueueIndex.value - 1;
  const target = playbackQueue.value[targetIndex];
  if (!target) {
    return;
  }
  await playResult(target);
};

const playNext = async () => {
  if (!canPlayNext.value) {
    return;
  }
  const targetIndex = currentQueueIndex.value + 1;
  const target = playbackQueue.value[targetIndex];
  if (!target) {
    return;
  }
  await playResult(target);
};

const onLyricLineClick = async (targetTime: number) => {
  const audio = audioPlayer.value;
  if (!audio || !activeAudioUrl.value) {
    return;
  }

  audio.currentTime = Math.max(0, targetTime + lyricClickOffset.value);
  currentPlayTime.value = audio.currentTime;
  if (audio.paused) {
    await audio.play();
  }
};

const togglePlay = async () => {
  const audio = audioPlayer.value;
  if (!audio || !activeAudioUrl.value) {
    return;
  }

  if (audio.paused) {
    await audio.play();
    return;
  }
  audio.pause();
};

const onSeek = (event: Event) => {
  const audio = audioPlayer.value;
  if (!audio) {
    return;
  }
  const target = event.target as HTMLInputElement;
  audio.currentTime = Number(target.value);
  currentPlayTime.value = audio.currentTime;
};

const clearHideLyricScrollTimer = () => {
  if (hideLyricScrollTimelineTimer !== null) {
    window.clearTimeout(hideLyricScrollTimelineTimer);
    hideLyricScrollTimelineTimer = null;
  }
};

const markManualLyricScrollIntent = () => {
  hasManualLyricScrollIntent = true;
  if (manualLyricScrollIntentTimer !== null) {
    window.clearTimeout(manualLyricScrollIntentTimer);
  }
  manualLyricScrollIntentTimer = window.setTimeout(() => {
    hasManualLyricScrollIntent = false;
    manualLyricScrollIntentTimer = null;
  }, 320);
};

const onLyricsWheel = () => {
  markManualLyricScrollIntent();
};

const onLyricsPointerDown = () => {
  markManualLyricScrollIntent();
};

const onLyricsTouchStart = () => {
  markManualLyricScrollIntent();
};

const closeLyricsContextMenu = () => {
  isLyricsContextMenuVisible.value = false;
};

const keepLyricsContextMenuInViewport = (x: number, y: number) => {
  const menuWidth = 220;
  const menuHeight = 260;
  const margin = 10;

  return {
    x: Math.min(Math.max(margin, x), Math.max(margin, window.innerWidth - menuWidth - margin)),
    y: Math.min(Math.max(margin, y), Math.max(margin, window.innerHeight - menuHeight - margin))
  };
};

const openLyricsContextMenu = (event: MouseEvent) => {
  const fixedPosition = keepLyricsContextMenuInViewport(event.clientX, event.clientY);
  lyricsContextMenuPosition.value = fixedPosition;
  isLyricsContextMenuVisible.value = true;
};

const onGlobalPointerDown = (event: PointerEvent) => {
  if (!isLyricsContextMenuVisible.value) {
    return;
  }

  const target = event.target;
  if (!(target instanceof Node)) {
    closeLyricsContextMenu();
    return;
  }

  const menuElement = lyricsContextMenuRef.value;
  if (!menuElement || !menuElement.contains(target)) {
    closeLyricsContextMenu();
  }
};

const onGlobalKeyDown = (event: KeyboardEvent) => {
  if (event.key === 'Escape') {
    closeLyricsContextMenu();
  }
};

const getLyricLineStyle = (isActive: boolean) => {
  const baseSize = lyricFontSize.value;
  const size = isActive ? Math.min(MAX_LYRIC_FONT_SIZE + 6, baseSize + 6) : baseSize;
  return {
    fontSize: `${size}px`
  };
};

const updateLyricFontSize = async (nextFontSize: number) => {
  const container = lyricsContainer.value;
  const previousScrollTop = container?.scrollTop ?? 0;
  lyricFontSize.value = normalizeLyricFontSize(nextFontSize);

  if (!container) {
    return;
  }

  isAdjustingLyricLayout = true;
  await nextTick();
  container.scrollTo({
    top: previousScrollTop,
    behavior: 'auto'
  });
  window.setTimeout(() => {
    isAdjustingLyricLayout = false;
  }, 80);
};

const increaseLyricFontSize = async () => {
  await updateLyricFontSize(lyricFontSize.value + 2);
};

const decreaseLyricFontSize = async () => {
  await updateLyricFontSize(lyricFontSize.value - 2);
};

const resetLyricFontSize = async () => {
  await updateLyricFontSize(28);
};

const adjustLyricClickOffset = (delta: number) => {
  lyricClickOffset.value = normalizeLyricClickOffset(lyricClickOffset.value + delta);
};

const resetLyricClickOffset = () => {
  lyricClickOffset.value = 0;
};

const toggleFuriganaFromContextMenu = () => {
  furiganaEnabled.value = !furiganaEnabled.value;
};

const updateScrollFocusIndex = () => {
  const container = lyricsContainer.value;
  if (!container || lyricLineRefs.value.length === 0) {
    scrollFocusLyricIndex.value = -1;
    return;
  }

  const containerRect = container.getBoundingClientRect();
  const centerY = containerRect.top + container.clientHeight / 2;
  let bestIndex = -1;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (let index = 0; index < lyricLineRefs.value.length; index += 1) {
    const element = lyricLineRefs.value[index];
    if (!element) {
      continue;
    }
    const rect = element.getBoundingClientRect();
    const elementCenter = rect.top + rect.height / 2;
    const distance = Math.abs(elementCenter - centerY);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = index;
    }
  }

  scrollFocusLyricIndex.value = bestIndex;
};

const onLyricsScroll = () => {
  if (isAdjustingLyricLayout) {
    return;
  }

  const fromManualIntent = hasManualLyricScrollIntent;
  if (isAutoScrollingLyrics && !fromManualIntent) {
    return;
  }

  if (fromManualIntent) {
    closeLyricsContextMenu();
    hasManualLyricScrollIntent = false;
  }

  isLyricScrolling.value = true;
  updateScrollFocusIndex();
  clearHideLyricScrollTimer();
  hideLyricScrollTimelineTimer = window.setTimeout(() => {
    isLyricScrolling.value = false;
    const index = activeLyricIndex.value;
    if (index >= 0) {
      scrollLyricLineToCenter(index);
    }
  }, 850);
};

const onVolumeChange = (event: Event) => {
  const audio = audioPlayer.value;
  const target = event.target as HTMLInputElement;
  const value = Number(target.value);
  volume.value = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : volume.value;
  if (audio) {
    audio.volume = volume.value;
  }
};

const handleAudioTimeUpdate = () => {
  if (!audioPlayer.value) {
    return;
  }
  currentPlayTime.value = audioPlayer.value.currentTime;
};

const handleLoadedMetadata = () => {
  if (!audioPlayer.value) {
    duration.value = 0;
    return;
  }
  duration.value = audioPlayer.value.duration ?? 0;
  audioPlayer.value.volume = volume.value;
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
        lyricFontSize?: number;
        lyricClickOffset?: number;
        libraryPath?: string;
      };

      searchHistoryLimit.value = clampSearchHistoryLimit(parsed.searchHistoryLimit ?? 10);
      backgroundMode.value = parsed.backgroundMode === 'gradient' ? 'gradient' : 'album-cover';
      backgroundBlur.value = Math.min(40, Math.max(0, Number(parsed.backgroundBlur ?? 18)));
      furiganaEnabled.value = parsed.furiganaEnabled !== false;
      lyricFontSize.value = normalizeLyricFontSize(parsed.lyricFontSize ?? 28);
      lyricClickOffset.value = normalizeLyricClickOffset(Number(parsed.lyricClickOffset ?? 0));
      if (typeof parsed.libraryPath === 'string' && parsed.libraryPath.trim()) {
        settingsLibraryPath.value = parsed.libraryPath.trim();
      }
    }
  } catch {
    // ignore malformed ui settings
  }

  try {
    const raw = localStorage.getItem(SEARCH_HISTORY_KEY);
    if (!raw) {
      loadBackendSettings();
      return;
    }

    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      loadBackendSettings();
      return;
    }

    searchHistory.value = parsed
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter((item) => item.length > 0)
      .slice(0, searchHistoryLimit.value);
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

watch(isRebuilding, (next) => {
  if (next) {
    startRebuildPolling();
    return;
  }
  stopRebuildPolling();
});

watch([backgroundMode, backgroundBlur, furiganaEnabled, lyricFontSize, lyricClickOffset], () => {
  persistUiSettings();
});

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
