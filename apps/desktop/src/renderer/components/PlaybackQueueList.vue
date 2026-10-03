<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <div
      v-if="queue.length === 0"
      class="flex flex-1 flex-col items-center justify-center gap-2 px-[14px] py-6 text-center text-[var(--ok-text-muted)]"
    >
      <ListMusic class="h-7 w-7" aria-hidden="true" />
      <p class="text-sm leading-6">播放队列为空：在搜索结果里点「入队播放」装载本次搜索的全部命中。</p>
    </div>

    <div v-else ref="containerRef" class="ok-scroll min-h-0 flex-1 overflow-y-auto">
      <ul class="flex list-none flex-col gap-3">
        <SongHitsCard
          v-for="group in groups"
          :key="group.songId"
          :song-id="group.songId"
          :title="group.title"
          :hits="group.hits"
          :format-time="formatTime"
          :active-hit-time="group.activeHitTime"
          :on-hit-click="hitClickFor(group)"
          :on-play-song="playSongFor(group)"
          :set-hit-row-ref="rowRefFor(group)"
          :open-anki-modal="openAnkiModal"
        />
      </ul>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch, type ComponentPublicInstance } from 'vue';
import { ListMusic } from '@lucide/vue';
import SongHitsCard from './SongHitsCard.vue';
import type { QueueEntry, SearchHitItem } from '@shared/types/search.js';

interface Props {
  /** 自持有的播放队列（命中句级，`usePlaybackQueue.playbackQueue`）。 */
  queue: QueueEntry[];
  /** 队列游标（`usePlaybackQueue.currentQueueIndex`）。-1 = 无当前项。 */
  currentIndex: number;
  formatTime: (seconds: number) => string;
  /**
   * 点命中行 = **全局播放该行到曲末**（ADR-0024 D4）。参数是该项在**队列展平数组**里的下标，
   * 直接对应 `usePlaybackQueue.playQueueItem(index)`。
   */
  onPlayEntry: (index: number) => void;
  /** 歌级播放：从 0 秒开始播整曲（标题行右侧的播放按钮）。 */
  onPlaySong: (songId: string) => void;
  openAnkiModal: (target: { baseForm: string; reading: string; songId: string; hitTime: number }) => void;
}

const props = defineProps<Props>();

/** 队列按歌分组后的卡片；`indices` 与 `hits` 一一对应，保存每行在队列里的展平下标。 */
interface QueueSongGroup {
  songId: string;
  /** 远程条目由主进程解析的展示标题（ADR-0042）；本地条目缺省（卡片回落 songId 派生）。 */
  title?: string;
  hits: SearchHitItem[];
  indices: number[];
  /** 该卡内当前正在播放的命中行时间（不属于本卡时为 null）。 */
  activeHitTime: number | null;
}

/**
 * 歌级分组：按 `songId` 首次出现顺序成卡，卡内保序。
 *
 * ⚠️ 不变量：把 `groups` 展平后拿到的 `indices` 必须严格递增（= 0..n-1）。队列由
 * `buildQueueFromResults` 逐歌 `flatMap` 得到（同歌的命中在队列里是连续的），所以该不变量天然成立。
 * 一旦破坏，用户看到的列表顺序会与「下一条」的行走顺序不一致——跳到一个视觉上不相邻的位置。
 */
const groups = computed<QueueSongGroup[]>(() => {
  const bySong = new Map<string, QueueSongGroup>();
  props.queue.forEach((entry, index) => {
    let group = bySong.get(entry.songId);
    if (!group) {
      group = { songId: entry.songId, title: entry.displayTitle, hits: [], indices: [], activeHitTime: null };
      bySong.set(entry.songId, group);
    }
    group.hits.push(entry);
    group.indices.push(index);
  });

  const active =
    props.currentIndex >= 0 && props.currentIndex < props.queue.length ? props.queue[props.currentIndex] : null;
  if (active) {
    const group = bySong.get(active.songId);
    if (group) {
      group.activeHitTime = active.time;
    }
  }

  return [...bySong.values()];
});

const playHitOfGroup = (hit: SearchHitItem, group: QueueSongGroup) => {
  const localIndex = group.hits.findIndex((entry) => entry.time === hit.time);
  const flatIndex = localIndex >= 0 ? group.indices[localIndex] : undefined;
  if (flatIndex === undefined) {
    return;
  }
  // 用户自己点的行：播完不许把列表滚走（见 suppressScrollForIndex 的说明）。
  suppressScrollForIndex.value = flatIndex;
  props.onPlayEntry(flatIndex);
};

// ── 当前命中行滚入视野 ─────────────────────────────────────────────────────────
//
// 与全屏面板的滚动歌词同一套纪律：容器可量（`clientHeight > 0`）才动，且必须有界重试——
// 「播放队列」页签在面板入场动画期间被切到时，容器可能还没有高度，一次性尝试会被静默丢弃。
// 手写 `scrollTop` 而不用 `scrollIntoView`：既不连带滚动祖先，也不会意外引入平滑滚动。
//
// ⚠️ **谁触发滚动**：只有"非用户在本列表内点击"引起的游标/队列变化才滚动（打开页签时的首屏落位、
// 底部播放条的上一条/下一条、将来跟随播放进度自动前进、队列被整体替换）。用户在列表里点命中行或点
// 歌级播放按钮时**一律不滚动**——他正看着那一处，把视图居中只会把他甩到别的地方去。

const containerRef = ref<HTMLElement | null>(null);
const rowElements = new Map<number, HTMLElement>();
const RETRY_DELAYS_MS = [0, 140, 380];
let retryTimer: number | null = null;

/**
 * 被抑制的那一次滚动，记录"用户点击意图对应的展平下标"。
 *
 * 用下标而不是布尔开关：`playResult` 是异步的（等音频就绪后才写游标），布尔开关可能在游标真变化前
 * 就被清掉或残留；比对下标则只抑制"游标真的落到用户点的那一项"这一次，且每次游标变化后都清空，
 * 下一次自动触发照常滚动。
 */
const suppressScrollForIndex = ref<number | null>(null);

const registerHitRow = (
  element: Element | ComponentPublicInstance | null,
  group: QueueSongGroup,
  localIndex: number
) => {
  const flatIndex = group.indices[localIndex];
  if (flatIndex === undefined) {
    return;
  }
  if (element instanceof HTMLElement) {
    rowElements.set(flatIndex, element);
    return;
  }
  rowElements.delete(flatIndex);
};

const cancelRetries = () => {
  if (retryTimer !== null) {
    window.clearTimeout(retryTimer);
    retryTimer = null;
  }
};

const centerIndexOnce = (flatIndex: number): boolean => {
  const container = containerRef.value;
  const row = rowElements.get(flatIndex);
  if (!container || !row || container.clientHeight <= 0) {
    return false;
  }
  // ⚠️ 用 rect 差值算，不用 `row.offsetTop`：滚动容器没有 `position`，`offsetTop` 是相对更外层的
  // 定位祖先（实测差出面板顶栏那一段，居中有约 128px 的系统偏差）。rect 差值与该祖先链无关。
  const containerRect = container.getBoundingClientRect();
  const rowRect = row.getBoundingClientRect();
  const delta = rowRect.top - containerRect.top - (container.clientHeight - row.clientHeight) / 2;
  const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
  // 瞬时定位：直接赋值，不经滚动动画。（首尾两端的行无法居中，由 clamp 退化为贴着边缘。）
  container.scrollTop = Math.min(Math.max(0, container.scrollTop + delta), maxScrollTop);
  return true;
};

const scrollActiveIntoView = () => {
  cancelRetries();
  const flatIndex = props.currentIndex;
  if (flatIndex < 0) {
    return;
  }
  if (centerIndexOnce(flatIndex)) {
    return;
  }

  const remaining = RETRY_DELAYS_MS.slice(1);
  const tryNext = () => {
    retryTimer = null;
    if (centerIndexOnce(flatIndex) || remaining.length === 0) {
      return;
    }
    retryTimer = window.setTimeout(tryNext, remaining.shift() as number);
  };
  retryTimer = window.setTimeout(tryNext, remaining.shift() as number);
};

onMounted(scrollActiveIntoView);
watch([() => props.currentIndex, () => props.queue.length], () => {
  // 游标 -1 = 没有当前项，不是一次真实的选中变化。这一条**必须**在清标记之前挡掉：
  // 歌级播放（▶）走 `playResult` 时游标会先被写成 -1（整曲播放没有命中句身份，
  // `findQueueIndex` 双键失配），紧接着才由 `alignCursorToSongStart` 落到该歌的首条命中。
  // 若在 -1 那次就把抑制标记清掉并滚动，用户点 ▶ 依旧会被甩走视图。
  if (props.currentIndex < 0) {
    return;
  }
  const suppressed = suppressScrollForIndex.value !== null && props.currentIndex === suppressScrollForIndex.value;
  // 命中就吞掉这一次；没命中也要清掉，一次抑制只该吞掉一次滚动。
  suppressScrollForIndex.value = null;
  if (suppressed) {
    return;
  }
  scrollActiveIntoView();
});
onBeforeUnmount(cancelRetries);

/** 给 `SongHitsCard` 的回调按卡片绑定：卡片只知道卡内下标，展平下标由分组持有。 */
const hitClickFor = (group: QueueSongGroup) => (hit: SearchHitItem) => playHitOfGroup(hit, group);
const rowRefFor = (group: QueueSongGroup) => (element: Element | ComponentPublicInstance | null, localIndex: number) =>
  registerHitRow(element, group, localIndex);
const playSongFor = (group: QueueSongGroup) => (songId: string) => {
  // 歌级播放后游标会回落到该歌的第一条命中（`usePlaybackQueue.alignCursorToSongStart`）——同样不滚动。
  suppressScrollForIndex.value = group.indices[0] ?? null;
  props.onPlaySong(songId);
};
</script>
