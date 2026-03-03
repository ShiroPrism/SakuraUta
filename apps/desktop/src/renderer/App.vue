<template>
  <div
    class="min-h-screen bg-[radial-gradient(circle_at_10%_20%,#6d7cf7_0%,#0f1a2f_45%,#060b18_100%)] p-7"
  >
    <div class="grid h-[calc(100vh-56px)] grid-cols-[0.46fr_0.54fr] gap-6 max-[1200px]:grid-cols-1 max-[1200px]:grid-rows-[52vh_1fr]">
      <section
        class="min-h-0 rounded-[18px] border border-white/20 bg-white/13 p-[22px] backdrop-blur-[14px]"
      >
      <div class="mb-[18px] text-white">
        <h1 class="mb-2.5 text-[40px] leading-none font-bold">🎧 okashi</h1>
        <p class="leading-[1.4]">让单词在音乐中被再次听见</p>
      </div>

      <div class="mb-[14px] flex gap-[10px]">
        <input
          v-model="searchQuery"
          type="text"
          class="flex-1 rounded-[10px] border-none bg-white/95 px-4 py-[13px] text-base outline-none focus:shadow-[0_0_0_3px_rgba(148,163,255,0.45)]"
          placeholder="输入日语单词... (例如：食べる, 重ねる)"
          @keyup.enter="handleSearch"
        />
        <button
          class="min-w-[88px] cursor-pointer rounded-[10px] border-none bg-white px-[18px] py-3 text-lg font-semibold transition duration-200 ease-out hover:-translate-y-px hover:shadow-[0_6px_20px_rgba(20,25,54,0.28)] disabled:cursor-not-allowed disabled:opacity-60"
          @click="handleSearch"
          :disabled="isSearching"
        >
          {{ isSearching ? '搜索中...' : '搜索' }}
        </button>
      </div>

      <div
        v-if="error"
        class="mb-3 rounded-[10px] border border-[rgba(255,114,114,0.4)] bg-[rgba(255,72,72,0.17)] px-3 py-[10px] text-[#ffd2d2]"
      >
        {{ error }}
      </div>

      <div class="min-h-0 h-[calc(100%-146px)] rounded-[14px] bg-[rgba(245,248,255,0.96)] p-3 overflow-y-auto">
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
                <p class="text-sm leading-[1.4] text-[#666]">{{ hit.rawText }}</p>
              </button>
            </div>
          </li>
        </ul>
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
        >
          <div class="flex flex-col gap-3 py-[38px] pb-[90px]">
          <div
            v-for="(line, index) in songLines"
            :key="`${line.time}-${index}`"
            :ref="(el) => setLyricLineRef(el, index)"
            class="flex cursor-pointer flex-col items-center text-center transition-all duration-200"
            :class="
              index === activeLyricIndex
                ? 'text-[34px] font-semibold text-white drop-shadow-[0_0_24px_rgba(140,181,255,0.45)] max-[1200px]:text-[26px]'
                : 'text-[28px] text-[rgba(212,222,248,0.52)] max-[1200px]:text-[22px]'
            "
            @click="onLyricLineClick(line.time)"
          >
            <span class="block">{{ line.rawText }}</span>
          </div>
        </div>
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
import { computed, nextTick, ref, watch } from 'vue';

interface SearchHit {
  songId: string;
  time: number;
  rawText?: string;
}

interface GroupedSearchResult {
  songId: string;
  hits: SearchHit[];
}

interface SongLine {
  time: number;
  rawText: string;
}

const searchQuery = ref('');
const results = ref<GroupedSearchResult[]>([]);
const songLines = ref<SongLine[]>([]);
const isSearching = ref(false);
const hasSearched = ref(false);
const error = ref('');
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
let hideLyricScrollTimelineTimer: number | null = null;
let isAutoScrollingLyrics = false;
let autoLyricScrollResetTimer: number | null = null;
let manualLyricScrollIntentTimer: number | null = null;
let hasManualLyricScrollIntent = false;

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

const canPlayPrevious = computed(() => currentQueueIndex.value > 0);

const canPlayNext = computed(() => {
  const queueLength = playbackQueue.value.length;
  return queueLength > 0 && currentQueueIndex.value >= 0 && currentQueueIndex.value < queueLength - 1;
});

const findQueueIndex = (target: SearchHit) =>
  playbackQueue.value.findIndex((item) => item.songId === target.songId && item.time === target.time);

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

const setLyricLineRef = (element: Element | null, index: number) => {
  lyricLineRefs.value[index] = element as HTMLElement | null;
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

const handleSearch = async () => {
  if (!searchQuery.value.trim()) {
    return;
  }

  isSearching.value = true;
  error.value = '';
  hasSearched.value = true;

  try {
    let data: GroupedSearchResult[];

    if (window.okashi?.search) {
      data = await window.okashi.search(searchQuery.value);
    } else {
      const response = await fetch(`http://localhost:3001/api/search?word=${encodeURIComponent(searchQuery.value)}`);
      if (!response.ok) {
        throw new Error('搜索请求失败');
      }
      data = await response.json();
    }

    results.value = data;
    if (currentPlayingHit.value) {
      currentQueueIndex.value = findQueueIndex(currentPlayingHit.value);
    }
  } catch (searchError) {
    error.value = `搜索失败: ${searchError instanceof Error ? searchError.message : '未知错误'}`;
    results.value = [];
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

  audio.currentTime = Math.max(0, targetTime);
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
  const fromManualIntent = hasManualLyricScrollIntent;
  if (isAutoScrollingLyrics && !fromManualIntent) {
    return;
  }
  if (fromManualIntent) {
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
</script>

<style>
@import "tailwindcss";
</style>
