<template>
  <div class="song-list-panel relative flex min-h-0 min-w-0 w-full flex-1 flex-col overflow-hidden">
    <!-- 工具行与下方歌曲行共用左右 24px 内边距；纵向统一 py-2，不再用外边距制造间隔。 -->
    <div class="flex flex-shrink-0 items-center justify-between gap-3 px-6 py-2">
      <span class="min-w-0 truncate text-sm text-[var(--ok-text-secondary)]">
        <template v-if="isRemote">{{ songs.length }} 首歌曲</template>
        <template v-else>{{ songs.length }} 首歌曲 · {{ formatFileSize(totalFileSize) }}</template>
      </span>
      <div class="flex shrink-0 items-center gap-2">
        <div class="relative">
          <Search
            class="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ok-text-muted)]"
          />
          <input
            v-model="filterQuery"
            type="text"
            placeholder="按歌名/歌手筛选"
            class="h-6 w-40 rounded-full border border-[var(--ok-border)] bg-[var(--ok-control-bg)] pl-7 pr-2.5 text-xs text-[var(--ok-text-primary)] placeholder:text-[var(--ok-text-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--ok-brand-text)]"
          />
        </div>

        <div ref="sortMenuRef" class="relative">
          <button
            type="button"
            class="flex cursor-pointer items-center gap-1 rounded-full border border-[var(--ok-control-border)] px-2 py-0.5 text-xs text-[var(--ok-control-text)] transition-colors hover:bg-[var(--ok-control-hover)]"
            :class="{ 'bg-[var(--ok-control-hover)]': showSortMenu }"
            title="排序"
            @click="showSortMenu = !showSortMenu"
          >
            <ArrowUpDown class="h-3 w-3" />
            <!-- 标签占**固定宽度**的槽：让两侧图标的位置不随文案变化（`auto` 宽度会让整簇左移）。
                 ⚠️ 52px 不是随手取的：实测 4 个汉字的排序项自然宽度正好 48px，槽宽若取 48 就是
                 **零余量**，换个字体栈/DPI 就会冒出省略号（本组件「歌曲」页共用）。52px 留 4px 余量。 -->
            <span class="w-[52px] truncate text-left">{{ currentSortLabel }}</span>
            <ChevronDown class="h-3 w-3 transition-transform" :class="{ 'rotate-180': showSortMenu }" />
          </button>

          <div
            v-if="showSortMenu"
            class="absolute right-0 top-full z-50 mt-1.5 min-w-[160px] overflow-hidden rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)] shadow-[0_8px_32px_rgba(0,0,0,0.55)]"
          >
            <div class="p-1">
              <button
                v-for="option in activeSortOptions"
                :key="option.field"
                type="button"
                class="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs transition-colors hover:bg-[var(--ok-control-hover)]"
                :class="sortField === option.field ? 'text-[var(--ok-brand-text)]' : 'text-[var(--ok-text-primary)]'"
                @click="selectSort(option.field)"
              >
                <span class="flex items-center gap-2">
                  <component :is="option.icon" class="h-3.5 w-3.5 flex-shrink-0" />
                  <span>{{ option.label }}</span>
                </span>
                <span v-if="sortField === option.field" class="flex items-center">
                  <ArrowUp v-if="sortOrder === 'asc'" class="h-3 w-3" />
                  <ArrowDown v-else class="h-3 w-3" />
                </span>
              </button>
            </div>
          </div>
        </div>

        <!-- 「刷新」只服务曲库列表（重取 /api/songs）。在线歌单的远程变体不提供它 ——
             其曲目由歌单页头部「同步」驱动，列表这里不重复暴露刷新。 -->
        <button
          v-if="!isRemote"
          type="button"
          class="cursor-pointer rounded-full border border-[var(--ok-control-border)] px-2 py-0.5 text-xs text-[var(--ok-control-text)] transition-colors hover:bg-[var(--ok-control-hover)] disabled:cursor-not-allowed disabled:text-[var(--ok-text-disabled)]"
          :disabled="isLoading"
          @click="$emit('refresh')"
        >
          刷新
        </button>
      </div>
    </div>

    <div
      v-if="isLoading && songs.length === 0"
      class="flex flex-1 items-center justify-center text-[var(--ok-text-muted)]"
    >
      <span>加载中...</span>
    </div>

    <div v-else-if="error" class="flex flex-1 items-center justify-center text-[var(--ok-danger)]">
      <span>{{ error }}</span>
    </div>

    <div
      v-else-if="songs.length === 0"
      class="flex flex-1 flex-col items-center justify-center text-[var(--ok-text-muted)]"
    >
      <Music class="mb-3 h-10 w-10 opacity-60" />
      <span class="mt-2">暂无歌曲</span>
      <span class="mt-1 text-xs">{{ emptyHintText }}</span>
    </div>

    <div v-else class="flex min-h-0 flex-1 flex-col">
      <!-- 表格排版契约（「歌曲」页 / 「文件夹」页共用）：
           ① 字号：表头 14、行号/标题 16（**继承 body 基准**——别补 text-base，撞名史见 globals.css）、辅助列 14；
           ② 行卡片横向内边距 24px（`px-6`，表头同值）；卡片外的留白 = 滚动条槽（ok-scroll 的 `stable both-edges`，
              thin ≈10.5px）+ 列表容器 px-1（4px）≈ 14.5px ⇒ 表头 ml/mr 取 15px 对齐行文字。容器 `px-1` 与表头
              `ml-[15px]` 是**一对**，只改一边会让表头与行文字错位（mr-[15px] 是同一口径的既有写法）；
           ③ 数值列（时长 / 大小）左对齐，**表头与数值同左**；`大小` 列宽 60px 贴住内容（常见值 50.4–58px）——
              定宽列留太多空档会把右缘留白撑大（曾达 42.4px vs 左缘 10.8px）；该单元格 `whitespace-nowrap`，
              极端的 4 位 MB 值（1000+ MB）溢出到列外空档（仍在卡片内）而**不是换行**。
           ④ `variant='remote'`（在线歌单）在「时长」后追加「歌词 / 音频 / 缓存」三列 + 行尾操作列
              （列网格见 `GRID_REMOTE`）。三列状态从 `SongListRow.remote` 读（展示态映射在歌单视图完成），
              行尾「下载」由歌单页经 `#row-action` 插槽注入 —— 共享组件只提供格子，不引入远程领域类型。 -->
      <div
        class="song-grid ml-[15px] mr-[15px] grid gap-3 border-b border-[var(--ok-divider)] px-6 py-2 text-sm font-medium text-[var(--ok-text-muted)]"
        :class="[gridCols, { 'remote-grid': isRemote }]"
      >
        <span>#</span>
        <span>歌曲</span>
        <span :class="{ 'album-col': isRemote }">专辑</span>
        <span>时长</span>
        <template v-if="isRemote">
          <span class="text-center">歌词</span>
          <span class="text-center">音频</span>
          <span class="cache-col text-center">缓存</span>
          <span></span>
        </template>
        <span v-else>大小</span>
      </div>

      <div ref="listContainerRef" class="ok-scroll min-h-0 flex-1 overflow-y-auto px-1" @scroll="onListScroll">
        <div class="relative" :style="{ height: `${totalListHeight}px` }">
          <div class="absolute inset-x-0 top-0" :style="{ transform: `translateY(${virtualOffset}px)` }">
            <!-- 行 = 包装层（定位行尾操作）+ 整行 `<button>`（点行播放）。远程变体的「下载」是
                 `button` 的**兄弟**（绝对定位覆盖最后一列），不是嵌套 button —— 嵌套交互元素是无效 HTML，
                 且会被 a11y 审计拦下；兄弟关系也让点下载不会冒泡成「播放」。 -->
            <div v-for="{ song, index } in virtualSongs" :key="`${song.songId}-${index}`" class="relative mt-1">
              <button
                type="button"
                class="song-grid relative grid h-[72px] w-full cursor-pointer items-center gap-3 rounded-lg border px-6 text-left shadow-sm transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)]"
                :class="[
                  gridCols,
                  { 'remote-grid': isRemote },
                  song.songId === playingSongId
                    ? 'current-track-row border-[var(--ok-brand-muted)] bg-[var(--ok-current-track-bg)] hover:bg-[var(--ok-current-track-bg-hover)]'
                    : 'border-transparent bg-[var(--ok-surface-1)] hover:bg-[var(--ok-surface-3)]'
                ]"
                :aria-label="`播放 ${song.title} - ${song.artist}`"
                :aria-current="song.songId === playingSongId ? 'true' : undefined"
                @click="emitPlay(song)"
              >
                <span
                  v-if="song.songId === playingSongId"
                  data-current-track-marker
                  aria-hidden="true"
                  class="pointer-events-none absolute bottom-2 left-0 top-2 w-[3px] rounded-full bg-[var(--ok-brand)]"
                ></span>
                <span class="tabular-nums text-[var(--ok-text-muted)]">{{ index + 1 }}</span>

                <span class="flex min-w-0 items-center gap-3">
                  <span
                    class="relative h-10 w-10 flex-shrink-0 overflow-hidden rounded-md bg-[var(--ok-control-bg)]"
                    aria-hidden="true"
                  >
                    <span class="absolute inset-0 flex items-center justify-center text-[var(--ok-text-muted)]">
                      <Music class="h-4 w-4" />
                    </span>
                    <img
                      v-if="readyCoverIds.has(song.songId)"
                      :src="getCoverSrc(song.songId)"
                      :alt="`${song.title} cover`"
                      class="absolute inset-0 h-full w-full object-cover"
                    />
                  </span>
                  <span class="min-w-0">
                    <span
                      class="flex min-w-0 items-center gap-1 truncate"
                      :class="
                        song.songId === playingSongId
                          ? 'font-semibold text-[var(--ok-brand-text)]'
                          : 'font-medium text-[var(--ok-text-primary)]'
                      "
                    >
                      <Volume2
                        v-if="song.songId === playingSongId"
                        class="h-3.5 w-3.5 flex-shrink-0"
                        aria-label="正在播放"
                      />
                      <span class="truncate">{{ song.title }}</span>
                    </span>
                    <span class="mt-0.5 block truncate text-sm text-[var(--ok-text-muted)]">{{ song.artist }}</span>
                  </span>
                </span>

                <span class="truncate text-sm text-[var(--ok-text-secondary)]" :class="{ 'album-col': isRemote }">{{
                  song.album || '—'
                }}</span>
                <span class="text-sm tabular-nums text-[var(--ok-text-secondary)]">
                  {{ formatDuration(song.duration) }}
                </span>

                <template v-if="isRemote">
                  <!-- 歌词状态：ok = 已收时间轴；untimed = 无时间轴；missing = 无歌词。非颜色单载（图标 + 文案）。 -->
                  <span class="flex items-center justify-center gap-1 text-sm">
                    <template v-if="song.remote?.lyric === 'ok'">
                      <Check class="h-3.5 w-3.5 text-[var(--ok-brand-text)]" aria-hidden="true" />
                      <span class="sr-only">已收歌词</span>
                    </template>
                    <template v-else-if="song.remote?.lyric === 'untimed'">
                      <Minus class="h-3.5 w-3.5 text-[var(--ok-text-muted)]" aria-hidden="true" />
                      <span class="text-xs text-[var(--ok-text-muted)]">无时间轴</span>
                    </template>
                    <template v-else>
                      <X class="h-3.5 w-3.5 text-[var(--ok-danger)]" aria-hidden="true" />
                      <span class="sr-only">无歌词</span>
                    </template>
                  </span>
                  <span class="text-center text-sm" :class="remoteAudioClass(song)">{{ remoteAudioLabel(song) }}</span>
                  <span class="cache-col text-center text-sm" :class="remoteCacheClass(song)">{{
                    remoteCacheLabel(song)
                  }}</span>
                  <!-- 操作列占位（真实按钮是下面绝对定位的兄弟，覆盖这一列） -->
                  <span aria-hidden="true"></span>
                </template>
                <span v-else class="whitespace-nowrap text-sm tabular-nums text-[var(--ok-text-secondary)]">
                  {{ formatFileSize(song.fileSize) }}
                </span>
              </button>

              <!-- 行尾操作（远程变体）：覆盖网格最后一列（52px），与 `px-6` 右内边距对齐。 -->
              <span
                v-if="isRemote"
                class="remote-row-action absolute inset-y-1 right-6 flex w-[52px] items-center justify-center"
              >
                <slot name="row-action" :song="song" :index="index" />
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <button
      type="button"
      class="absolute bottom-3 right-3 z-10 flex h-9 w-9 items-center justify-center rounded-full border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] shadow-[0_4px_12px_rgba(0,0,0,0.28)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-control-hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)] disabled:cursor-not-allowed disabled:border-[var(--ok-border-emphasis)] disabled:text-[var(--ok-text-disabled)] disabled:hover:bg-[var(--ok-control-bg)]"
      :disabled="!canLocatePlayingSong"
      :aria-label="canLocatePlayingSong ? '定位当前播放歌曲' : '当前播放歌曲不在筛选结果中'"
      :title="canLocatePlayingSong ? '定位当前播放歌曲' : '当前播放歌曲不在筛选结果中'"
      @click="locatePlayingSong"
    >
      <Crosshair class="h-4 w-4" />
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CalendarDays,
  Check,
  ChevronDown,
  Crosshair,
  FolderOpen,
  FolderTree,
  ListOrdered,
  Minus,
  Music,
  Search,
  Timer,
  User,
  Volume2,
  X
} from '@lucide/vue';
import type { SongListRow } from '../composables/useSongList.js';
import type { SongListPlayPayload } from '../utils/playbackQueue.js';
import { cancelSmoothScroll, smoothScrollTo } from '../utils/smoothScroll.js';
import { getSongCoverUrl } from '../utils/coverUrl.js';

interface Props {
  songs: SongListRow[];
  totalFileSize: number;
  isLoading: boolean;
  error: string;
  playingSongId: string | null;
  /**
   * 空态副文案（可选）。缺省时沿用既有文案 —— 「歌曲」页的表现一字不变。
   * 文件夹视图用它区分「库里一首歌都没有」与「这个目录下没有歌」（prd AC6）。
   */
  emptyHint?: string;
  /** 初始排序字段（可选）。缺省 `'default'`（默认排序 = 列表原始顺序）。 */
  initialSortField?: SortField;
  /**
   * 列表**上下文**的身份（可选）：值变化时视口回顶（「文件夹」页传选中目录 id → 切目录回顶）。
   * ⚠️ 视口回顶**刻意不挂钩 `songs` 数组的引用** —— 后台刷新（曲库版本事件 → `refreshSongs`、
   * 手动「刷新」、启动期 enrich/backfill 完成）也会换新引用，按引用回顶会让滚动中的用户
   * 被"莫名其妙"弹回顶部（change-log/0.41.2 修的 bug）。
   */
  contextKey?: string;
  /**
   * 列表变体（可选）。缺省 `'library'` = 「歌曲」页 / 「文件夹」页的曲库列表，行为一字不变。
   *
   * `'remote'` = 在线歌单的远程曲目列表（ADR-0042）：列追加「歌词 / 音频 / 缓存」三列 +
   * 行尾 `#row-action` 插槽（歌单页注入逐曲「下载」按钮），排序项收窄到对远程有意义的
   * 歌曲名 / 歌手 / 时长，行内曲目状态从 `SongListRow.remote` 读。虚拟滚动 / 筛选 / 定位 /
   * `contextKey` 回顶全链两份变体共用 —— 不另立第二实现。
   */
  variant?: 'library' | 'remote';
}

const props = defineProps<Props>();

const emit = defineEmits<{
  play: [payload: SongListPlayPayload];
  refresh: [];
}>();

type SortField = 'default' | 'title' | 'artist' | 'duration' | 'fileSize' | 'modifiedAt' | 'path';
type SortOrder = 'asc' | 'desc';

interface SortOption {
  field: SortField;
  label: string;
  icon: typeof Music;
}

const SORT_OPTIONS: SortOption[] = [
  // 「默认排序」= **不本地排序**，沿用列表的原始顺序：曲库/文件夹是后端按 `first_seen_at`（首次入库）
  // 升序返回的顺序，歌单是创作者顺序（`remote_playlist_tracks.position`）。它是三页的**初始**排序项。
  { field: 'default', label: '默认排序', icon: ListOrdered },
  { field: 'title', label: '歌曲名', icon: Music },
  { field: 'artist', label: '歌手', icon: User },
  { field: 'duration', label: '时长', icon: Timer },
  { field: 'fileSize', label: '文件大小', icon: FolderOpen },
  { field: 'modifiedAt', label: '修改时间', icon: CalendarDays },
  { field: 'path', label: '文件路径', icon: FolderTree }
];

const DEFAULT_EMPTY_HINT = '请在设置中配置音乐文件路径';

/** 远程变体（在线歌单）的排序项白名单：只留对远程曲目有意义的字段（大小/修改时间/路径无意义）。 */
const REMOTE_SORT_FIELDS: SortField[] = ['default', 'title', 'artist', 'duration'];

const isRemote = computed(() => props.variant === 'remote');

const activeSortOptions = computed(() =>
  isRemote.value ? SORT_OPTIONS.filter((option) => REMOTE_SORT_FIELDS.includes(option.field)) : SORT_OPTIONS
);

// 两种变体的列网格。`library` = 既有「歌曲」/「文件夹」列；`remote` 在其后追加
// 「歌词 / 音频 / 缓存」三列 + 行尾操作列（`#row-action` 插槽）。字面量必须留在源码里（Tailwind 扫描）。
const GRID_LIBRARY = 'grid-cols-[40px_minmax(0,2.4fr)_minmax(0,1.4fr)_64px_60px]';
const GRID_REMOTE = 'grid-cols-[40px_minmax(0,2.4fr)_minmax(0,1.4fr)_64px_76px_60px_64px_52px]';
const gridCols = computed(() => (isRemote.value ? GRID_REMOTE : GRID_LIBRARY));

/** 远程音频列文案 / 配色（与旧歌单详情的口径一致：本地 / 在线 / 不可取源）。 */
const remoteAudioLabel = (row: SongListRow): string => {
  const audio = row.remote?.audio;
  if (audio === 'local') return '本地';
  return audio === 'online' ? '在线' : '—';
};
const remoteAudioClass = (row: SongListRow): string => {
  const audio = row.remote?.audio;
  if (audio === 'local') return 'text-[var(--ok-text-secondary)]';
  return audio === 'online' ? 'text-[var(--ok-brand-text)]' : 'text-[var(--ok-text-disabled)]';
};

/** 远程缓存列文案 / 配色（cached / caching / none）。 */
const remoteCacheLabel = (row: SongListRow): string => {
  const cache = row.remote?.cache;
  if (cache === 'cached') return '已缓存';
  return cache === 'caching' ? '缓存中' : '—';
};
const remoteCacheClass = (row: SongListRow): string => {
  const cache = row.remote?.cache;
  if (cache === 'cached') return 'text-[var(--ok-text-secondary)]';
  return cache === 'caching' ? 'text-[var(--ok-brand-text)]' : 'text-[var(--ok-text-disabled)]';
};

const ROW_HEIGHT = 80;
const OVERSCAN_ROWS = 6;
const MAX_ACTIVE_COVERS = 4;

// 初值 = 可选 prop 覆盖（缺省 'default' = 默认排序 / 原始顺序）。只影响初始值，后续用户点排序项照旧走 selectSort。
const sortField = ref<SortField>(props.initialSortField ?? 'default');
const sortOrder = ref<SortOrder>('asc');
const showSortMenu = ref(false);
const sortMenuRef = ref<HTMLElement | null>(null);
const filterQuery = ref('');
const listContainerRef = ref<HTMLElement | null>(null);
const scrollTop = ref(0);
const viewportHeight = ref(0);

const currentSortLabel = computed(
  () => SORT_OPTIONS.find((option) => option.field === sortField.value)?.label ?? '排序'
);

const emptyHintText = computed(() => props.emptyHint ?? DEFAULT_EMPTY_HINT);

/**
 * 点击行时把**此刻的可见列表快照**原样带出。
 *
 * 筛选与排序状态归本组件所有；组合根只有原始 `songs`，重新筛选会造出第二份
 * 筛选实现。浅拷贝保证后续筛选/排序重算不会改写已装载队列的数组身份。
 */
function emitPlay(song: SongListRow) {
  emit('play', { song, visibleSongs: [...filteredSongs.value] });
}

function selectSort(field: SortField) {
  if (sortField.value === field) {
    sortOrder.value = sortOrder.value === 'asc' ? 'desc' : 'asc';
  } else {
    sortField.value = field;
    sortOrder.value = 'asc';
  }
}

function toSortNumber(value: number): number | null {
  return Number.isFinite(value) && value > 0 ? value : null;
}

function compareNullableNumber(a: number, b: number, direction: number): number {
  const left = toSortNumber(a);
  const right = toSortNumber(b);
  if (left === null && right === null) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return (left - right) * direction;
}

/** 码点序（`<` / `>` 比较），用于「文件路径」：与后端 `ORDER BY song_id ASC` 的 BINARY 同序。 */
function compareCodePoints(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

const sortedSongs = computed(() => {
  const list = [...props.songs];
  const field = sortField.value;
  const direction = sortOrder.value === 'asc' ? 1 : -1;

  // 「默认排序」不做字段比较：升序 = 原始顺序（后端已按首次入库 / 创作者顺序返回）；降序 = 原始顺序倒置
  // （曲库即「后入库的在前」）。
  if (field === 'default') {
    return direction === 1 ? list : list.reverse();
  }

  list.sort((a, b) => {
    // 「文件路径」= `songId` 的**码点序**：`songId` 恒等于音频文件相对路径（去扩展名，
    // scanner 的配对要求），且后端本来就是这条序（BINARY）。这里用 `localeCompare`
    // 会与后端同数据不同序。
    const comparison =
      field === 'title'
        ? a.title.localeCompare(b.title, 'ja') * direction
        : field === 'artist'
          ? a.artist.localeCompare(b.artist, 'ja') * direction
          : field === 'path'
            ? compareCodePoints(a.songId, b.songId) * direction
            : compareNullableNumber(a[field], b[field], direction);
    return comparison || a.title.localeCompare(b.title, 'ja');
  });

  return list;
});

function normalizeSearchTokens(input: string): string[] {
  const normalized = input.toLocaleLowerCase('ja').replace(/\s+/g, ' ').trim();
  return normalized ? normalized.split(' ').filter(Boolean) : [];
}

const filteredSongs = computed(() => {
  const tokens = normalizeSearchTokens(filterQuery.value);
  if (tokens.length === 0) return sortedSongs.value;

  return sortedSongs.value.filter((song) => {
    const searchableText = `${song.title} ${song.artist}`.toLocaleLowerCase('ja');
    return tokens.every((token) => searchableText.includes(token));
  });
});

const virtualRange = computed(() => {
  const firstVisible = Math.floor(scrollTop.value / ROW_HEIGHT);
  const visibleRows = Math.ceil(viewportHeight.value / ROW_HEIGHT);
  const start = Math.max(0, firstVisible - OVERSCAN_ROWS);
  const end = Math.min(filteredSongs.value.length, firstVisible + visibleRows + OVERSCAN_ROWS);
  return { start, end };
});

const virtualSongs = computed(() =>
  filteredSongs.value.slice(virtualRange.value.start, virtualRange.value.end).map((song, offset) => ({
    song,
    index: virtualRange.value.start + offset
  }))
);
const virtualOffset = computed(() => virtualRange.value.start * ROW_HEIGHT);
const totalListHeight = computed(() => filteredSongs.value.length * ROW_HEIGHT);
const playingSongIndex = computed(() => filteredSongs.value.findIndex((song) => song.songId === props.playingSongId));
const canLocatePlayingSong = computed(() => playingSongIndex.value >= 0);

function onListScroll(event: Event) {
  scrollTop.value = (event.target as HTMLElement).scrollTop;
}

function locatePlayingSong() {
  const container = listContainerRef.value;
  if (!container || playingSongIndex.value < 0) return;

  const targetTop = playingSongIndex.value * ROW_HEIGHT - (container.clientHeight - ROW_HEIGHT) / 2;
  smoothScrollTo(container, targetTop);
  if (locateTimer !== null) {
    window.clearTimeout(locateTimer);
  }
  locateTimer = window.setTimeout(() => {
    scrollTop.value = container.scrollTop;
    void nextTick(() => queueRenderedCovers());
  }, 336);
}

let resizeObserver: ResizeObserver | null = null;
let locateTimer: number | null = null;
/** 视口同步的 rAF 合帧句柄（R1）：RO 一帧内多次触发只跑一轮「读→写」。 */
let viewportRafId: number | null = null;

function cancelViewportRaf() {
  if (viewportRafId !== null) {
    cancelAnimationFrame(viewportRafId);
    viewportRafId = null;
  }
}

function observeViewport(container: HTMLElement | null) {
  resizeObserver?.disconnect();
  resizeObserver = null;
  cancelViewportRaf();
  if (!container) return;

  const updateViewport = () => {
    // 读段：先把几何一次读完，再进写段（R1 读写分离）。
    const nextHeight = container.clientHeight;
    const nextScrollTop = container.scrollTop;
    // 写段：值未变则不写 —— 拖拽缩放时 RO 可能反复回调而视口并未变化，
    // 冗余写会白白触发一轮 Vue 更新（虚拟列表窗口 computed 全链重算）。
    if (viewportHeight.value !== nextHeight) {
      viewportHeight.value = nextHeight;
    }
    if (scrollTop.value !== nextScrollTop) {
      scrollTop.value = nextScrollTop;
    }
  };
  // 首测同步执行（容器刚挂上，虚拟列表要立刻有正确的窗口）；后续 RO 回调只**调度**，
  // 连续触发时后一次覆盖前一次，一帧至多一轮。窗口计算逻辑本身不动。
  updateViewport();
  resizeObserver = new ResizeObserver(() => {
    cancelViewportRaf();
    viewportRafId = requestAnimationFrame(() => {
      viewportRafId = null;
      updateViewport();
    });
  });
  resizeObserver.observe(container);
}

function resetVirtualViewport() {
  scrollTop.value = 0;
  resetCoverQueue();
  void nextTick(() => {
    if (listContainerRef.value) {
      listContainerRef.value.scrollTop = 0;
      viewportHeight.value = listContainerRef.value.clientHeight;
    }
  });
}

watch(listContainerRef, observeViewport);
// 视口回顶的触发源只有「列表状态 / 上下文」这三类，**不含数据数组的引用变化**：
// 后台刷新（曲库版本事件、启动期 enrich/backfill 完成、手动刷新）都会换 `songs` 引用，
// 挂钩引用就等于"任何刷新都把滚动弹回顶部"（0.41.2 修的 bug）。
watch([filterQuery, sortField, sortOrder], resetVirtualViewport);
watch(() => props.contextKey, resetVirtualViewport);

const coverQueue: string[] = [];
const queuedCoverIds = new Set<string>();
const activeCoverIds = ref(new Set<string>());
const readyCoverIds = ref(new Set<string>());
const failedCoverIds = ref(new Set<string>());
const activeCoverLoads = new Map<string, HTMLImageElement>();

function updateCoverSet(setRef: { value: Set<string> }, songId: string, add: boolean) {
  const next = new Set(setRef.value);
  if (add) {
    next.add(songId);
  } else {
    next.delete(songId);
  }
  setRef.value = next;
}

function resetCoverQueue() {
  coverQueue.length = 0;
  queuedCoverIds.clear();
  for (const loader of activeCoverLoads.values()) {
    loader.onload = null;
    loader.onerror = null;
    loader.src = '';
  }
  activeCoverLoads.clear();
  activeCoverIds.value = new Set();
}

function settleCover(songId: string, loaded: boolean) {
  const loader = activeCoverLoads.get(songId);
  if (loader) {
    loader.onload = null;
    loader.onerror = null;
    activeCoverLoads.delete(songId);
  }
  updateCoverSet(activeCoverIds, songId, false);
  updateCoverSet(loaded ? readyCoverIds : failedCoverIds, songId, true);
  processCoverQueue();
}

function processCoverQueue() {
  while (activeCoverIds.value.size < MAX_ACTIVE_COVERS && coverQueue.length > 0) {
    const songId = coverQueue.shift();
    if (!songId) continue;
    queuedCoverIds.delete(songId);
    if (readyCoverIds.value.has(songId) || failedCoverIds.value.has(songId) || activeCoverIds.value.has(songId))
      continue;

    updateCoverSet(activeCoverIds, songId, true);
    const preload = new Image();
    activeCoverLoads.set(songId, preload);
    preload.onload = () => settleCover(songId, true);
    preload.onerror = () => settleCover(songId, false);
    preload.src = getSongCoverUrl(songId);
  }
}

function enqueueCover(song: SongListRow) {
  const { songId } = song;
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

function queueRenderedCovers() {
  for (const { song } of virtualSongs.value) {
    enqueueCover(song);
  }
}

watch(
  virtualSongs,
  () => {
    void nextTick(() => queueRenderedCovers());
  },
  { immediate: true }
);

function getCoverSrc(songId: string): string | undefined {
  return readyCoverIds.value.has(songId) ? getSongCoverUrl(songId) : undefined;
}

function onDocumentClick(event: MouseEvent) {
  if (showSortMenu.value && sortMenuRef.value && !sortMenuRef.value.contains(event.target as Node)) {
    showSortMenu.value = false;
  }
}

document.addEventListener('click', onDocumentClick);

onBeforeUnmount(() => {
  document.removeEventListener('click', onDocumentClick);
  resizeObserver?.disconnect();
  cancelViewportRaf();
  if (locateTimer !== null) {
    window.clearTimeout(locateTimer);
  }
  if (listContainerRef.value) {
    cancelSmoothScroll(listContainerRef.value);
  }
  resetCoverQueue();
});

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '--:--';
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = Math.floor(seconds % 60);
  return `${minutes}:${String(remainingSeconds).padStart(2, '0')}`;
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const unitIndex = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** unitIndex;
  return unitIndex === 0 ? `${Math.round(value)} ${units[unitIndex]}` : `${value.toFixed(1)} ${units[unitIndex]}`;
}
</script>

<style scoped>
/* 在线歌单在最小窗口里没有足够横向空间容纳远程变体的全部状态列：
   保留歌名 / 时长 / 歌词 / 音频 / 下载，收起专辑与缓存两列，避免列互相重叠。 */
.song-list-panel {
  container-type: inline-size;
}

@container (max-width: 620px) {
  .song-list-panel .remote-grid {
    grid-template-columns: 40px minmax(0, 1fr) 52px 64px 56px 44px;
    gap: 8px;
  }

  .song-list-panel .remote-grid .album-col,
  .song-list-panel .remote-grid .cache-col {
    display: none;
  }

  .song-list-panel .remote-row-action {
    width: 44px;
  }
}
</style>
