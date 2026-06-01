<template>
  <div class="flex min-h-0 min-w-0 w-full flex-1 flex-col overflow-hidden">
    <!-- Header with count + sort button -->
    <div class="mb-3 flex flex-shrink-0 items-center justify-between">
      <span class="text-sm text-[var(--ok-text-secondary)]">
        共 {{ songs.length }} 首歌曲
      </span>
      <div class="flex items-center gap-2">
        <div class="relative">
          <Search
            class="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ok-text-muted)]"
          />
          <input
            v-model="filterQuery"
            type="text"
            placeholder="按歌名/歌手筛选"
            class="h-6 w-40 rounded-full border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] pl-7 pr-2.5 text-xs text-[var(--ok-text-primary)] placeholder:text-[var(--ok-text-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--colorCurekyunkyun)]"
          />
        </div>

        <!-- Sort button -->
        <div class="relative" ref="sortMenuRef">
          <button
            class="flex cursor-pointer items-center gap-1 rounded-full border border-[var(--ok-control-border)] px-2 py-0.5 text-xs text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)] transition-colors"
            :class="{ 'bg-[var(--ok-control-hover)]': showSortMenu }"
            @click="showSortMenu = !showSortMenu"
            title="排序"
          >
            <ArrowUpDown class="h-3 w-3" />
            <span>{{ currentSortLabel }}</span>
            <ChevronDown
              class="h-3 w-3 transition-transform"
              :class="{ 'rotate-180': showSortMenu }"
            />
          </button>

          <!-- Sort dropdown -->
          <div
            v-if="showSortMenu"
            class="absolute right-0 top-full z-50 mt-1.5 min-w-[160px] overflow-hidden rounded-xl border border-[var(--ok-control-border)] bg-[var(--ok-shell-strong)] shadow-[0_8px_32px_rgba(8,5,18,0.55)] backdrop-blur-sm"
          >
            <div class="p-1">
              <div
                v-for="option in SORT_OPTIONS"
                :key="option.field"
                class="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs text-[var(--ok-text-primary)] hover:bg-[var(--ok-control-hover)] transition-colors"
                :class="{
                  'text-[var(--colorCurekyunkyun)]': sortField === option.field,
                }"
                @click="selectSort(option.field)"
              >
                <div class="flex items-center gap-2">
                  <component
                    :is="option.icon"
                    class="h-3.5 w-3.5 flex-shrink-0"
                  />
                  <span>{{ option.label }}</span>
                </div>
                <div
                  v-if="sortField === option.field"
                  class="flex items-center"
                >
                  <ArrowUp v-if="sortOrder === 'asc'" class="h-3 w-3" />
                  <ArrowDown v-else class="h-3 w-3" />
                </div>
              </div>
            </div>
          </div>
        </div>

        <button
          class="cursor-pointer rounded-full border border-[var(--ok-control-border)] px-2 py-0.5 text-xs text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)]"
          :disabled="isLoading"
          @click="$emit('refresh')"
        >
          刷新
        </button>
      </div>
    </div>

    <!-- Loading state -->
    <div
      v-if="isLoading && songs.length === 0"
      class="flex flex-1 items-center justify-center text-[var(--ok-text-muted)]"
    >
      <span>加载中...</span>
    </div>

    <!-- Error state -->
    <div
      v-else-if="error"
      class="flex flex-1 items-center justify-center text-[rgba(255,181,214,0.9)]"
    >
      <span>{{ error }}</span>
    </div>

    <!-- Empty state -->
    <div
      v-else-if="songs.length === 0"
      class="flex flex-1 flex-col items-center justify-center text-[var(--ok-text-muted)]"
    >
      <Music class="mb-3 h-10 w-10 opacity-40" />
      <span class="mt-2">暂无歌曲</span>
      <span class="mt-1 text-xs">请在设置中配置音乐文件路径</span>
    </div>

    <!-- Song list -->
    <div
      v-else
      ref="listContainerRef"
      class="ok-scroll min-h-0 flex-1 overflow-y-auto pr-1"
      @scroll="onListScroll"
    >
      <div class="space-y-1.5">
        <div
          v-for="song in renderedSongs"
          :key="song.songId"
          class="group relative flex cursor-pointer items-center gap-3 rounded-lg border border-transparent px-2.5 py-2 transition-colors hover:bg-[var(--ok-control-bg)]"
          :class="{
            'border-[rgba(167,78,255,0.32)] bg-[rgba(167,78,255,0.12)] ring-1 ring-[rgba(167,78,255,0.2)]':
              song.songId === playingSongId,
          }"
          @click="$emit('play', song)"
          @mouseenter="startHoverTimer(song)"
          @mouseleave="cancelHoverTimer"
        >
          <!-- Cover thumbnail -->
          <div
            class="relative h-12 w-12 flex-shrink-0 overflow-hidden rounded-md bg-[rgba(255,255,255,0.08)]"
          >
            <!-- Default icon (always rendered, behind cover) -->
            <div
              class="absolute inset-0 flex items-center justify-center text-[var(--ok-text-muted)]"
            >
              <Music class="h-5 w-5 opacity-50" />
            </div>
            <!-- Cover image (loads lazily, covers icon when successful) -->
            <img
              v-if="readyCoverIds.has(song.songId)"
              :src="getCoverSrc(song.songId)"
              :alt="song.title"
              class="absolute inset-0 h-full w-full object-cover"
              loading="lazy"
            />
          </div>

          <!-- Song info -->
          <div class="min-w-0 flex-1">
            <div
              class="truncate text-sm font-medium text-[var(--ok-text-primary)]"
              :class="{
                'text-[var(--colorCurekyunkyun)]':
                  song.songId === playingSongId,
              }"
            >
              {{ song.title }}
            </div>
            <div class="mt-0.5 truncate text-xs text-[var(--ok-text-muted)]">
              {{ song.artist }}
              <span v-if="song.album" class="text-[rgba(216,204,238,0.45)]">
                · {{ song.album }}</span
              >
            </div>
          </div>

          <!-- Playing indicator -->
          <div
            v-if="song.songId === playingSongId"
            class="flex-shrink-0 text-[var(--colorCureidol)]"
          >
            <Volume2 class="h-4 w-4" />
          </div>

          <!-- Hover detail tooltip -->
          <Transition name="tooltip-fade">
            <div
              v-if="tooltipSongId === song.songId"
              class="pointer-events-none absolute right-0 top-full z-50 mt-1.5 w-52 rounded-xl border border-[var(--ok-control-border)] bg-[var(--ok-shell-strong)] p-3 shadow-[0_8px_32px_rgba(8,5,18,0.55)] backdrop-blur-sm"
              @click.stop
            >
              <div class="space-y-2">
                <div
                  class="flex items-center gap-2 text-xs text-[var(--ok-text-secondary)]"
                >
                  <Clock
                    class="h-3.5 w-3.5 flex-shrink-0 text-[var(--ok-text-muted)]"
                  />
                  <span class="text-[var(--ok-text-muted)]">时长</span>
                  <span
                    class="ml-auto font-medium text-[var(--ok-text-primary)]"
                    >{{ formatDuration(song.duration) }}</span
                  >
                </div>
                <div
                  class="flex items-center gap-2 text-xs text-[var(--ok-text-secondary)]"
                >
                  <HardDrive
                    class="h-3.5 w-3.5 flex-shrink-0 text-[var(--ok-text-muted)]"
                  />
                  <span class="text-[var(--ok-text-muted)]">大小</span>
                  <span
                    class="ml-auto font-medium text-[var(--ok-text-primary)]"
                    >{{ formatFileSize(song.fileSize) }}</span
                  >
                </div>
                <div
                  class="flex items-center gap-2 text-xs text-[var(--ok-text-secondary)]"
                >
                  <CalendarDays
                    class="h-3.5 w-3.5 flex-shrink-0 text-[var(--ok-text-muted)]"
                  />
                  <span class="text-[var(--ok-text-muted)]">修改</span>
                  <span
                    class="ml-auto font-medium text-[var(--ok-text-primary)]"
                    >{{ formatDate(song.modifiedAt) }}</span
                  >
                </div>
              </div>
            </div>
          </Transition>
        </div>

        <div v-if="hasMoreSongs" class="flex justify-center pt-1">
          <button
            class="cursor-pointer rounded-full border border-[var(--ok-control-border)] px-3 py-1 text-xs text-[var(--ok-control-text)] transition-colors hover:bg-[var(--ok-control-hover)]"
            @click="loadMoreSongs"
          >
            加载更多（{{ renderedSongs.length }} / {{ filteredSongs.length }}）
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onBeforeUnmount, nextTick } from "vue";
import {
  Music,
  Volume2,
  Search,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  ChevronDown,
  Clock,
  HardDrive,
  CalendarDays,
  User,
  Timer,
  FolderOpen,
} from "lucide-vue-next";
import type { SongMeta } from "../composables/useSongList.js";

// ─── Props & Emits ──────────────────────────────────────────────────────────

const props = defineProps<{
  songs: SongMeta[];
  isLoading: boolean;
  error: string;
  playingSongId: string;
}>();

defineEmits<{
  play: [song: SongMeta];
  refresh: [];
}>();

// ─── Sort ────────────────────────────────────────────────────────────────────

type SortField = "title" | "artist" | "duration" | "fileSize" | "modifiedAt";
type SortOrder = "asc" | "desc";

interface SortOption {
  field: SortField;
  label: string;
  icon: typeof Music;
}

const SORT_OPTIONS: SortOption[] = [
  { field: "title", label: "歌曲名", icon: Music },
  { field: "artist", label: "歌手", icon: User },
  { field: "duration", label: "时长", icon: Timer },
  { field: "fileSize", label: "文件大小", icon: FolderOpen },
  { field: "modifiedAt", label: "修改时间", icon: CalendarDays },
];

const sortField = ref<SortField>("title");
const sortOrder = ref<SortOrder>("asc");
const showSortMenu = ref(false);
const sortMenuRef = ref<HTMLElement | null>(null);
const filterQuery = ref("");

const currentSortLabel = computed(
  () => SORT_OPTIONS.find((o) => o.field === sortField.value)?.label ?? "排序",
);

function selectSort(field: SortField) {
  if (sortField.value === field) {
    sortOrder.value = sortOrder.value === "asc" ? "desc" : "asc";
  } else {
    sortField.value = field;
    sortOrder.value = "asc";
  }
  showSortMenu.value = false;
}

// ─── Sorted Songs ─────────────────────────────────────────────────────────────

function toSortNumber(value: number): number | null {
  if (!Number.isFinite(value) || value <= 0) {
    return null;
  }
  return value;
}

function compareNullableNumber(a: number, b: number, dir: number): number {
  const left = toSortNumber(a);
  const right = toSortNumber(b);

  if (left === null && right === null) {
    return 0;
  }
  if (left === null) {
    return 1;
  }
  if (right === null) {
    return -1;
  }

  return (left - right) * dir;
}

const sortedSongs = computed(() => {
  const list = [...props.songs];
  const field = sortField.value;
  const order = sortOrder.value;
  const dir = order === "asc" ? 1 : -1;

  list.sort((a, b) => {
    let cmp = 0;
    if (field === "title") {
      cmp = a.title.localeCompare(b.title, "ja") * dir;
    } else if (field === "artist") {
      cmp = a.artist.localeCompare(b.artist, "ja") * dir;
    } else if (field === "duration") {
      cmp = compareNullableNumber(a.duration, b.duration, dir);
    } else if (field === "fileSize") {
      cmp = compareNullableNumber(a.fileSize, b.fileSize, dir);
    } else if (field === "modifiedAt") {
      cmp = compareNullableNumber(a.modifiedAt, b.modifiedAt, dir);
    }

    if (cmp !== 0) {
      return cmp;
    }

    return a.title.localeCompare(b.title, "ja");
  });

  return list;
});

function normalizeSearchTokens(input: string): string[] {
  const normalized = input.toLocaleLowerCase("ja").replace(/\s+/g, " ").trim();
  if (!normalized) {
    return [];
  }
  return normalized.split(" ").filter(Boolean);
}

function toSearchableText(song: SongMeta): string {
  return `${song.title} ${song.artist}`.toLocaleLowerCase("ja");
}

const filteredSongs = computed(() => {
  const tokens = normalizeSearchTokens(filterQuery.value);
  if (tokens.length === 0) {
    return sortedSongs.value;
  }

  return sortedSongs.value.filter((song) => {
    const haystack = toSearchableText(song);
    return tokens.every((token) => haystack.includes(token));
  });
});

// ─── Windowed Render ──────────────────────────────────────────────────────────

const INITIAL_VISIBLE_COUNT = 120;
const LOAD_MORE_STEP = 80;
const LOAD_MORE_THRESHOLD_PX = 260;

const listContainerRef = ref<HTMLElement | null>(null);
const visibleCount = ref(INITIAL_VISIBLE_COUNT);

const renderedSongs = computed(() =>
  filteredSongs.value.slice(0, visibleCount.value),
);
const hasMoreSongs = computed(
  () => renderedSongs.value.length < filteredSongs.value.length,
);

function loadMoreSongs() {
  visibleCount.value = Math.min(
    filteredSongs.value.length,
    visibleCount.value + LOAD_MORE_STEP,
  );
}

function onListScroll(event: Event) {
  const target = event.target as HTMLElement;
  const nearBottom =
    target.scrollTop + target.clientHeight >=
    target.scrollHeight - LOAD_MORE_THRESHOLD_PX;
  if (nearBottom) {
    loadMoreSongs();
  }
}

watch(sortedSongs, async () => {
  visibleCount.value = INITIAL_VISIBLE_COUNT;
  coverQueue.length = 0;
  queuedCoverIds.clear();
  activeCoverIds.value = new Set();
  await nextTick();
  if (listContainerRef.value) {
    listContainerRef.value.scrollTop = 0;
  }
});

watch(filterQuery, async () => {
  visibleCount.value = INITIAL_VISIBLE_COUNT;
  await nextTick();
  if (listContainerRef.value) {
    listContainerRef.value.scrollTop = 0;
  }
});

// ─── Cover Queue ──────────────────────────────────────────────────────────────

const MAX_ACTIVE_COVERS = 4;
const coverQueue: string[] = [];
const queuedCoverIds = new Set<string>();
const activeCoverIds = ref(new Set<string>());
const readyCoverIds = ref(new Set<string>());
const failedCoverIds = ref(new Set<string>());
const activeCoverLoads = new Map<string, HTMLImageElement>();

function coverUrl(songId: string): string {
  return `http://localhost:3001/api/cover-file?songId=${encodeURIComponent(songId)}`;
}

function updateCoverSet(
  setRef: { value: Set<string> },
  songId: string,
  add: boolean,
) {
  const next = new Set(setRef.value);
  if (add) {
    next.add(songId);
  } else {
    next.delete(songId);
  }
  setRef.value = next;
}

function processCoverQueue() {
  while (
    activeCoverIds.value.size < MAX_ACTIVE_COVERS &&
    coverQueue.length > 0
  ) {
    const songId = coverQueue.shift();
    if (!songId) {
      continue;
    }

    queuedCoverIds.delete(songId);
    if (readyCoverIds.value.has(songId) || failedCoverIds.value.has(songId)) {
      continue;
    }

    updateCoverSet(activeCoverIds, songId, true);
    const preload = new Image();
    activeCoverLoads.set(songId, preload);
    preload.onload = () => {
      activeCoverLoads.delete(songId);
      settleCover(songId, true);
    };
    preload.onerror = () => {
      activeCoverLoads.delete(songId);
      settleCover(songId, false);
    };
    preload.src = coverUrl(songId);
  }
}

function enqueueCover(songId: string) {
  if (
    readyCoverIds.value.has(songId) ||
    failedCoverIds.value.has(songId) ||
    activeCoverIds.value.has(songId) ||
    queuedCoverIds.has(songId)
  ) {
    return;
  }

  queuedCoverIds.add(songId);
  coverQueue.push(songId);
  processCoverQueue();
}

watch(
  renderedSongs,
  (songs) => {
    for (const song of songs) {
      enqueueCover(song.songId);
    }
  },
  { immediate: true },
);

function settleCover(songId: string, loaded: boolean) {
  const activeLoad = activeCoverLoads.get(songId);
  if (activeLoad) {
    activeLoad.onload = null;
    activeLoad.onerror = null;
    activeCoverLoads.delete(songId);
  }

  if (activeCoverIds.value.has(songId)) {
    updateCoverSet(activeCoverIds, songId, false);
  }

  if (loaded) {
    updateCoverSet(readyCoverIds, songId, true);
  } else {
    updateCoverSet(failedCoverIds, songId, true);
  }

  processCoverQueue();
}

function getCoverSrc(songId: string): string | undefined {
  if (readyCoverIds.value.has(songId)) {
    return coverUrl(songId);
  }
  return undefined;
}

// ─── Hover Tooltip ───────────────────────────────────────────────────────────

const tooltipSongId = ref<string | null>(null);
let hoverTimer: ReturnType<typeof setTimeout> | null = null;

function startHoverTimer(song: SongMeta) {
  cancelHoverTimer();
  hoverTimer = setTimeout(() => {
    tooltipSongId.value = song.songId;
  }, 450);
}

function cancelHoverTimer() {
  if (hoverTimer !== null) {
    clearTimeout(hoverTimer);
    hoverTimer = null;
  }
  tooltipSongId.value = null;
}

// Close sort menu on outside click
function onDocumentClick(e: MouseEvent) {
  if (
    showSortMenu.value &&
    sortMenuRef.value &&
    !sortMenuRef.value.contains(e.target as Node)
  ) {
    showSortMenu.value = false;
  }
}
document.addEventListener("click", onDocumentClick);

onBeforeUnmount(() => {
  document.removeEventListener("click", onDocumentClick);
  if (hoverTimer !== null) clearTimeout(hoverTimer);
  coverQueue.length = 0;
  queuedCoverIds.clear();
  for (const loader of activeCoverLoads.values()) {
    loader.onload = null;
    loader.onerror = null;
  }
  activeCoverLoads.clear();
});

// ─── Formatters ───────────────────────────────────────────────────────────────

function formatDuration(seconds: number): string {
  if (seconds <= 0) return "--:--";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatFileSize(bytes: number): string {
  if (bytes <= 0) return "—";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(ms: number): string {
  if (!ms) return "—";
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
</script>

<style scoped>
.tooltip-fade-enter-active,
.tooltip-fade-leave-active {
  transition:
    opacity 0.15s ease,
    transform 0.15s ease;
}
.tooltip-fade-enter-from,
.tooltip-fade-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
</style>
