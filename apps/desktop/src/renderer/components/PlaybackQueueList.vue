<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <p v-if="queueSource.label" class="mb-2 shrink-0 truncate text-xs text-[var(--ok-text-muted)]">
      {{ queueSource.label }}
      <template v-if="queueMode === 'hits' && hitQueueHasMore">
        · 已加载 {{ queue.length }} / {{ hitQueueTotalHits }}
      </template>
    </p>

    <div
      v-if="queue.length === 0"
      class="flex flex-1 flex-col items-center justify-center gap-2 px-[14px] py-6 text-center text-[var(--ok-text-muted)]"
    >
      <ListMusic class="h-7 w-7" aria-hidden="true" />
      <p class="text-sm leading-6">播放队列为空：在搜索结果里点「入队播放」，或从列表点击歌曲开始播放。</p>
    </div>

    <div
      v-else-if="queueMode === 'hits'"
      ref="containerRef"
      class="ok-scroll min-h-0 flex-1 overflow-y-auto"
      @scroll.passive="onQueueScroll"
    >
      <ul class="flex list-none flex-col gap-3">
        <SongHitsCard
          v-for="group in groups"
          :key="group.songId"
          :song-id="group.songId"
          :title="group.title"
          :hits="group.hits"
          :format-time="formatTime"
          :active-hit="group.activeHit"
          :on-hit-click="hitClickFor(group)"
          :on-play-song="playSongFor(group)"
          :set-hit-row-ref="rowRefFor(group)"
          :open-anki-modal="openAnkiModal"
        />
      </ul>

      <div
        v-if="hasMoreEntries || (queueMode === 'hits' && hitQueueHasMore)"
        class="mt-3 flex flex-col items-center gap-1 px-[14px] py-2 text-center"
      >
        <button
          class="cursor-pointer rounded-lg border border-[var(--ok-border)] bg-[var(--ok-surface-2)] px-3 py-1.5 text-xs text-[var(--ok-text-primary)] transition-colors hover:bg-[var(--ok-surface-3)] disabled:cursor-not-allowed disabled:opacity-60"
          :disabled="hitQueueIsLoading"
          @click="showMoreOrLoadMore"
        >
          {{ hitQueueIsLoading ? '加载中…' : '显示更多' }}
        </button>
        <span v-if="hasMoreEntries" class="text-[11px] text-[var(--ok-text-muted)]">
          已显示 {{ visibleQueue.length }} / {{ queue.length }} 条
        </span>
        <span v-else class="text-[11px] text-[var(--ok-text-muted)]">
          已加载 {{ queue.length }} / {{ hitQueueTotalHits }} 条
        </span>
        <span v-if="hitQueueLoadError" class="text-[11px] text-[var(--ok-danger)]">
          {{ hitQueueLoadError }}
        </span>
      </div>
    </div>

    <!-- 命中队列与曲目共用同一份“前缀 + 显示更多”语义；当前项由 queueVisibleCount 强制包含。 -->
    <div v-else class="relative flex min-h-0 flex-1 flex-col">
      <div ref="containerRef" class="ok-scroll min-h-0 flex-1 overflow-y-auto px-1" @scroll.passive="onQueueScroll">
        <div
          class="ml-[15px] mr-[15px] grid grid-cols-[40px_minmax(0,2.4fr)_minmax(0,1.4fr)_64px] gap-3 border-b border-[var(--ok-divider)] px-6 py-2 text-sm font-medium text-[var(--ok-text-muted)]"
        >
          <span>#</span>
          <span>歌曲</span>
          <span>专辑</span>
          <span>时长</span>
        </div>
        <ol class="flex list-none flex-col gap-1 py-1 pb-14">
          <li v-for="(entry, index) in visibleQueue" :key="`${entry.songId}-${index}`">
            <button
              type="button"
              class="playback-queue-track-row relative grid h-[72px] w-full cursor-pointer grid-cols-[40px_minmax(0,2.4fr)_minmax(0,1.4fr)_64px] items-center gap-3 rounded-lg border px-6 text-left shadow-sm transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)]"
              :class="
                index === currentIndex
                  ? 'current-track-row border-[var(--ok-brand-muted)] bg-[var(--ok-current-track-bg)] hover:bg-[var(--ok-current-track-bg-hover)]'
                  : 'border-transparent bg-[var(--ok-surface-1)] hover:bg-[var(--ok-surface-3)]'
              "
              :aria-current="index === currentIndex ? 'true' : undefined"
              @click="playTrackEntry(index)"
            >
              <span
                v-if="index === currentIndex"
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
                    v-if="!failedCoverIds.has(entry.songId)"
                    :src="getSongCoverUrl(entry.songId)"
                    :alt="`${entry.title} cover`"
                    class="absolute inset-0 h-full w-full object-cover"
                    loading="lazy"
                    decoding="async"
                    @error="markCoverFailed(entry.songId)"
                  />
                </span>
                <span class="min-w-0">
                  <span
                    class="flex min-w-0 items-center gap-1 truncate"
                    :class="
                      index === currentIndex
                        ? 'font-semibold text-[var(--ok-brand-text)]'
                        : 'font-medium text-[var(--ok-text-primary)]'
                    "
                  >
                    <Volume2
                      v-if="index === currentIndex"
                      class="h-3.5 w-3.5 flex-shrink-0 text-[var(--ok-brand-text)]"
                      aria-hidden="true"
                    />
                    <span class="truncate">{{ entry.title }}</span>
                  </span>
                  <span class="mt-0.5 block truncate text-sm text-[var(--ok-text-muted)]">{{ entry.artist }}</span>
                </span>
              </span>
              <span class="truncate text-sm text-[var(--ok-text-secondary)]">{{ entry.album || '—' }}</span>
              <span class="text-sm tabular-nums text-[var(--ok-text-secondary)]">
                {{ formatQueueDuration(entry.durationSec) }}
              </span>
            </button>
          </li>
        </ol>

        <div v-if="hasMoreEntries" class="mt-3 flex flex-col items-center gap-1 px-[14px] py-2 pb-16 text-center">
          <button
            class="cursor-pointer rounded-lg border border-[var(--ok-border)] bg-[var(--ok-surface-2)] px-3 py-1.5 text-xs text-[var(--ok-text-primary)] transition-colors hover:bg-[var(--ok-surface-3)]"
            @click="showMore"
          >
            显示更多
          </button>
          <span class="text-[11px] text-[var(--ok-text-muted)]">
            已显示 {{ visibleQueue.length }} / {{ queue.length }} 条
          </span>
        </div>
      </div>

      <button
        v-if="queueMode === 'tracks'"
        type="button"
        class="absolute bottom-3 right-3 z-10 flex h-9 w-9 items-center justify-center rounded-full border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] shadow-[0_4px_12px_rgba(0,0,0,0.28)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-control-hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)] disabled:cursor-not-allowed disabled:border-[var(--ok-border-emphasis)] disabled:text-[var(--ok-text-disabled)] disabled:hover:bg-[var(--ok-control-bg)]"
        :disabled="!canLocateCurrentTrack"
        :aria-label="canLocateCurrentTrack ? '定位当前播放歌曲' : '当前播放歌曲不在播放队列中'"
        :title="canLocateCurrentTrack ? '定位当前播放歌曲' : '当前播放歌曲不在播放队列中'"
        @click="locateCurrentTrack"
      >
        <Crosshair class="h-4 w-4" />
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type ComponentPublicInstance } from 'vue';
import { Crosshair, ListMusic, Music, Volume2 } from '@lucide/vue';
import SongHitsCard from './SongHitsCard.vue';
import type { SearchHitItem } from '@shared/types/search.js';
import type { PlaybackQueueEntry, PlaybackQueueMode, PlaybackQueueSource } from '@shared/types/playbackQueue.js';
import { canLocateQueueTrack, formatQueueDuration } from '../utils/playbackQueue.js';
import {
  INITIAL_QUEUE_ENTRY_LIMIT,
  QUEUE_ENTRY_PAGE,
  queueVisibleCount,
  revealQueuePage
} from '../utils/queuePaging.js';
import { readQueueScroll, writeQueueScroll } from '../utils/queueScrollMemory.js';
import { getSongCoverUrl } from '../utils/coverUrl.js';
import { cancelSmoothScroll, smoothScrollTo } from '../utils/smoothScroll.js';

interface Props {
  /** 自持有的单一活动队列（命中句或曲目快照）。 */
  queue: PlaybackQueueEntry[];
  /** 队列游标。-1 = 无当前项。 */
  currentIndex: number;
  queueMode: PlaybackQueueMode;
  queueSource: PlaybackQueueSource;
  /** 队列整体替换的世代：滚动记忆用它区分新旧队列。 */
  queueRevision: number;
  /** 命中队列：后端结果总数 / 是否还有下一页（用于「已加载 X / Y」）。 */
  hitQueueTotalHits: number;
  hitQueueHasMore: boolean;
  hitQueueIsLoading: boolean;
  hitQueueLoadError: string;
  loadMoreHits: () => Promise<number | null>;
  formatTime: (seconds: number) => string;
  /**
   * 点队列项：命中模式 = 从该行播到曲末；曲目模式 = 从 0 秒播放该曲。
   * 参数是该项在展平队列里的下标。
   */
  onPlayEntry: (index: number) => void;
  /** 命中模式的歌级播放：从 0 秒开始播整曲。曲目模式不渲染该入口。 */
  onPlaySong: (songId: string) => void;
  openAnkiModal: (target: { baseForm: string; reading: string; songId: string; hitTime: number }) => void;
}

const props = defineProps<Props>();

const renderLimit = ref(INITIAL_QUEUE_ENTRY_LIMIT);
const visibleQueue = computed(() =>
  props.queue.slice(0, queueVisibleCount(props.queue.length, props.currentIndex, renderLimit.value))
);
const hasMoreEntries = computed(() => visibleQueue.value.length < props.queue.length);
const showMore = () => {
  renderLimit.value += QUEUE_ENTRY_PAGE;
};

const showMoreOrLoadMore = async () => {
  if (hasMoreEntries.value) {
    showMore();
    return;
  }
  if (props.queueMode !== 'hits' || !props.hitQueueHasMore) {
    return;
  }
  const firstNewIndex = await props.loadMoreHits();
  if (firstNewIndex !== null) {
    showMore();
  }
};

// 当前项越过 DOM 前缀时揭示整页已加载条目，避免看起来像逐条请求。
watch(
  () => props.currentIndex,
  (index) => {
    const nextLimit = revealQueuePage(props.queue.length, index, renderLimit.value);
    if (nextLimit !== renderLimit.value) {
      renderLimit.value = nextLimit;
    }
  },
  { immediate: true }
);

/** 命中队列按歌分组后的卡片；`indices` 与 `hits` 一一对应，保存每行在队列里的展平下标。 */
interface QueueSongGroup {
  songId: string;
  title?: string;
  hits: SearchHitItem[];
  indices: number[];
  activeHit: { songId: string; time: number } | null;
}

const groups = computed<QueueSongGroup[]>(() => {
  const bySong = new Map<string, QueueSongGroup>();
  visibleQueue.value.forEach((entry, flatIndex) => {
    if (entry.mode !== 'hits') {
      return;
    }
    let group = bySong.get(entry.songId);
    if (!group) {
      group = { songId: entry.songId, title: entry.displayTitle, hits: [], indices: [], activeHit: null };
      bySong.set(entry.songId, group);
    }
    group.hits.push(entry);
    group.indices.push(flatIndex);
  });

  const active =
    props.currentIndex >= 0 && props.currentIndex < props.queue.length ? props.queue[props.currentIndex] : null;
  if (active?.mode === 'hits') {
    const group = bySong.get(active.songId);
    if (group) {
      group.activeHit = { songId: active.songId, time: active.time };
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
  suppressScrollForIndex.value = flatIndex;
  props.onPlayEntry(flatIndex);
};

const playTrackEntry = (index: number) => {
  suppressScrollForIndex.value = index;
  props.onPlayEntry(index);
};

const failedCoverIds = ref<Set<string>>(new Set());

const markCoverFailed = (songId: string) => {
  if (failedCoverIds.value.has(songId)) {
    return;
  }
  failedCoverIds.value = new Set([...failedCoverIds.value, songId]);
};

// ── 当前项滚入视野 ────────────────────────────────────────────────────────────
// 两种模式共用同一套纪律：自动变化才居中，用户点击不滚动；-1 中间态不消费抑制。

const containerRef = ref<HTMLElement | null>(null);

// 队列列表没有 KeepAlive：切左栏页签 / 关闭面板都会销毁。按「队列世代 + 模式」记忆
// 滚动与 DOM 渲染上限，重新挂载时同步恢复；队列整体替换时 revision 变化，自然回顶。
const queueScrollKey = computed(() => `${props.queueRevision}:${props.queueMode}`);
let lastScrollKey = '';
const initialScrollSnapshot = readQueueScroll(queueScrollKey.value);
const shouldRestoreInitialScroll = initialScrollSnapshot !== null;

const saveScroll = (key = lastScrollKey) => {
  const element = containerRef.value;
  if (!element || !key) {
    return;
  }
  const existing = readQueueScroll(key);
  // 销毁/切页签时浏览器可能已把 scrollTop 归零；scroll 事件才是权威的最后位置。
  // 若已有正值而当前读到 0，保留旧值，避免把恢复快照覆盖成顶部。
  const scrollTop =
    element.scrollTop === 0 && existing && existing.scrollTop > 0 ? existing.scrollTop : element.scrollTop;
  writeQueueScroll(key, { scrollTop, renderLimit: renderLimit.value });
};

const onQueueScroll = () => {
  const element = containerRef.value;
  if (!element || !lastScrollKey) {
    return;
  }
  writeQueueScroll(lastScrollKey, { scrollTop: element.scrollTop, renderLimit: renderLimit.value });
};

const restoreScroll = (target: number) => {
  const apply = (): boolean => {
    const element = containerRef.value;
    if (!element) {
      return false;
    }
    element.scrollTop = target;
    return Math.abs(element.scrollTop - target) <= 1;
  };
  if (apply()) {
    return;
  }
  const attempt = (index: number) => {
    const delay = RETRY_DELAYS_MS[index];
    if (delay === undefined) {
      return;
    }
    window.setTimeout(() => {
      if (!apply()) {
        attempt(index + 1);
      }
    }, delay);
  };
  attempt(0);
};

watch(
  [() => props.queueRevision, () => props.queueMode],
  () => {
    if (lastScrollKey) {
      saveScroll(lastScrollKey);
    }
    lastScrollKey = queueScrollKey.value;
    const snapshot = readQueueScroll(lastScrollKey);
    const savedLimit = snapshot?.renderLimit ?? INITIAL_QUEUE_ENTRY_LIMIT;
    renderLimit.value = revealQueuePage(
      props.queue.length,
      props.currentIndex,
      Math.max(INITIAL_QUEUE_ENTRY_LIMIT, Math.min(props.queue.length, savedLimit))
    );
    const target = snapshot?.scrollTop ?? 0;
    void nextTick(() => restoreScroll(target));
  },
  { immediate: true }
);

const rowElements = new Map<number, HTMLElement>();
const RETRY_DELAYS_MS = [0, 140, 380];
let retryTimer: number | null = null;

const suppressScrollForIndex = ref<number | null>(null);
const canLocateCurrentTrack = computed(() =>
  canLocateQueueTrack({
    mode: props.queueMode,
    currentIndex: props.currentIndex,
    queueLength: props.queue.length
  })
);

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

const getIndexRow = (flatIndex: number): HTMLElement | null => {
  const container = containerRef.value;
  return (
    rowElements.get(flatIndex) ??
    (container ? container.querySelectorAll<HTMLElement>('ol > li > button')[flatIndex] : null) ??
    null
  );
};

const getCenteredScrollTop = (flatIndex: number): number | null => {
  const container = containerRef.value;
  const row = getIndexRow(flatIndex);
  if (!container || !row || container.clientHeight <= 0) {
    return null;
  }
  const containerRect = container.getBoundingClientRect();
  const rowRect = row.getBoundingClientRect();
  const delta = rowRect.top - containerRect.top - (container.clientHeight - row.clientHeight) / 2;
  const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
  return Math.min(Math.max(0, container.scrollTop + delta), maxScrollTop);
};

const centerIndexOnce = (flatIndex: number): boolean => {
  const container = containerRef.value;
  const targetTop = getCenteredScrollTop(flatIndex);
  if (!container || targetTop === null) {
    return false;
  }
  container.scrollTop = targetTop;
  return true;
};

const scrollActiveIntoView = () => {
  cancelRetries();
  const flatIndex = props.currentIndex;
  if (flatIndex < 0) {
    return;
  }
  const retry = (attempt: number) => {
    const delay = RETRY_DELAYS_MS[attempt];
    if (delay === undefined) {
      return;
    }
    retryTimer = window.setTimeout(() => {
      retryTimer = null;
      if (centerIndexOnce(flatIndex)) {
        return;
      }
      retry(attempt + 1);
    }, delay);
  };
  // 立即尝试一次，与既有的 0 / 140 / 380ms 有界重试口径一致。
  if (centerIndexOnce(flatIndex)) {
    return;
  }
  retry(1);
};

const locateCurrentTrack = () => {
  const container = containerRef.value;
  if (!container || !canLocateCurrentTrack.value) {
    return;
  }
  cancelRetries();
  cancelSmoothScroll(container);
  const targetTop = getCenteredScrollTop(props.currentIndex);
  if (targetTop !== null) {
    smoothScrollTo(container, targetTop);
  }
};

const firstSongId = () => props.queue[0]?.songId ?? '';

// 模式切换可能保持相同条目数，必须把 mode / 首项身份纳入滚动判据。
watch([() => props.queueMode, () => props.queueSource.kind, firstSongId, () => props.queue.length], () => {
  rowElements.clear();
  suppressScrollForIndex.value = null;
});

onMounted(() => {
  if (!shouldRestoreInitialScroll) {
    scrollActiveIntoView();
  }
});
watch(
  [
    () => props.currentIndex,
    () => props.queue,
    () => props.queue.length,
    () => props.queueMode,
    () => props.queueSource.kind,
    firstSongId
  ],
  () => {
    // 游标 -1 = 没有当前项，不是一次真实的选中变化；命中歌级 ▶ 的中间态也会经过它。
    if (props.currentIndex < 0) {
      return;
    }
    const suppressed = suppressScrollForIndex.value !== null && props.currentIndex === suppressScrollForIndex.value;
    suppressScrollForIndex.value = null;
    if (suppressed) {
      return;
    }
    scrollActiveIntoView();
  }
);
onBeforeUnmount(() => {
  saveScroll();
  cancelRetries();
  if (containerRef.value) {
    cancelSmoothScroll(containerRef.value);
  }
});

const hitClickFor = (group: QueueSongGroup) => (hit: SearchHitItem) => playHitOfGroup(hit, group);
const rowRefFor = (group: QueueSongGroup) => (element: Element | ComponentPublicInstance | null, localIndex: number) =>
  registerHitRow(element, group, localIndex);
const playSongFor = (group: QueueSongGroup) => (songId: string) => {
  suppressScrollForIndex.value = group.indices[0] ?? null;
  props.onPlaySong(songId);
};
</script>
