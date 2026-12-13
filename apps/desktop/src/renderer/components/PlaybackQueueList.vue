<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <p v-if="queueSource.label" class="mb-2 shrink-0 truncate text-xs text-[var(--ok-text-muted)]">
      {{ queueSource.label }}
      <template v-if="queueMode === 'hits' && hitQueueHasMore">
        · {{ t('player.queue.loadedProgress', { loaded: queue.length, total: hitQueueTotalHits }) }}
      </template>
    </p>

    <div
      v-if="queue.length === 0"
      class="flex flex-1 flex-col items-center justify-center gap-1.5 px-[14px] py-6 text-center text-[var(--ok-text-muted)]"
    >
      <ListMusic class="h-7 w-7" aria-hidden="true" />
      <p class="text-sm font-medium text-[var(--ok-text-secondary)]">{{ t('player.queue.emptyTitle') }}</p>
      <p class="text-xs">{{ t('player.queue.emptyHint') }}</p>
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
          :audio-source="group.audioSource"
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
        v-if="hasMoreHitEntries || (queueMode === 'hits' && hitQueueHasMore)"
        class="mt-3 flex flex-col items-center gap-1 px-[14px] py-2 text-center"
      >
        <button
          class="cursor-pointer rounded-lg border border-[var(--ok-border)] bg-[var(--ok-surface-2)] px-3 py-1.5 text-xs text-[var(--ok-text-primary)] transition-colors hover:bg-[var(--ok-surface-3)] disabled:cursor-not-allowed disabled:opacity-60"
          :disabled="hitQueueIsLoading"
          @click="showMoreOrLoadMore"
        >
          {{ hitQueueIsLoading ? t('common.loading') : t('player.queue.showMore') }}
        </button>
        <span v-if="hasMoreHitEntries" class="text-[11px] text-[var(--ok-text-muted)]">
          {{ t('player.queue.shownProgress', { shown: visibleHitsQueue.length, total: queue.length }) }}
        </span>
        <span v-else class="text-[11px] text-[var(--ok-text-muted)]">
          {{ t('player.queue.loadedProgress', { loaded: queue.length, total: hitQueueTotalHits }) }}
        </span>
        <span v-if="hitQueueLoadError" class="text-[11px] text-[var(--ok-danger)]">
          {{ hitQueueLoadError }}
        </span>
      </div>
    </div>

    <!-- 曲目队列 = 本地列表的全量快照：表头固定在滚动容器外 + 固定行高虚拟窗口（与 SongListPanel 同口径）。
         命中队列的 DOM 前缀 + 「显示更多」只服务 hits 分支，曲目队列这里不出现。 -->
    <div v-else class="relative flex min-h-0 flex-1 flex-col">
      <div
        class="ml-[15px] mr-[15px] grid grid-cols-[40px_minmax(0,2.4fr)_minmax(0,1.4fr)_64px] gap-3 border-b border-[var(--ok-divider)] px-6 py-2 text-sm font-medium text-[var(--ok-text-muted)]"
      >
        <span>#</span>
        <span>{{ t('library.columns.title') }}</span>
        <span>{{ t('library.columns.album') }}</span>
        <span>{{ t('library.columns.duration') }}</span>
      </div>

      <div ref="containerRef" class="ok-scroll min-h-0 flex-1 overflow-y-auto px-1" @scroll.passive="onQueueScroll">
        <div class="relative" :style="{ height: `${totalTracksHeight}px` }">
          <div class="absolute inset-x-0 top-0" :style="{ transform: `translateY(${virtualOffset}px)` }">
            <div v-for="{ entry, index } in virtualTracks" :key="`${entry.songId}-${index}`" class="relative mt-1">
              <button
                type="button"
                class="playback-queue-track-row relative grid h-[72px] w-full cursor-pointer grid-cols-[40px_minmax(0,2.4fr)_minmax(0,1.4fr)_64px] items-center gap-3 rounded-lg border px-6 text-left shadow-sm transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)]"
                :class="
                  index === currentIndex
                    ? 'current-track-row border-[var(--ok-brand-muted)] bg-[var(--ok-current-track-bg)] hover:bg-[var(--ok-current-track-bg-hover)]'
                    : 'border-transparent bg-[var(--ok-surface-1)] hover:bg-[var(--ok-surface-3)]'
                "
                :aria-current="index === currentIndex ? 'true' : undefined"
                :aria-label="
                  index === currentIndex
                    ? t('library.rowAction.togglePlay', { title: entry.title, artist: entry.artist })
                    : t('library.rowAction.playTrack', { title: entry.title, artist: entry.artist })
                "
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
                    class="relative h-12 w-12 flex-shrink-0 overflow-hidden rounded-md bg-[var(--ok-control-bg)]"
                    aria-hidden="true"
                  >
                    <span class="absolute inset-0 flex items-center justify-center text-[var(--ok-text-muted)]">
                      <Music class="h-4 w-4" />
                    </span>
                    <img
                      v-if="!failedCoverUrls.has(getTrackCoverUrl(entry))"
                      :key="getTrackCoverUrl(entry)"
                      :src="getTrackCoverUrl(entry)"
                      :alt="entry.title"
                      class="absolute inset-0 h-full w-full object-cover"
                      loading="lazy"
                      decoding="async"
                      @error="markCoverFailed(getTrackCoverUrl(entry))"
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
                    <span class="mt-0.5 flex min-w-0 items-center gap-1.5 text-sm text-[var(--ok-text-muted)]">
                      <AudioSourceBadge :audio-source="entry.audioSource" />
                      <span class="truncate">{{ entry.artist }}</span>
                    </span>
                  </span>
                </span>
                <span class="truncate text-sm text-[var(--ok-text-secondary)]">{{ entry.album || '—' }}</span>
                <span class="text-sm tabular-nums text-[var(--ok-text-secondary)]">
                  {{ formatQueueDuration(entry.durationSec) }}
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <button
        v-if="queueMode === 'tracks'"
        type="button"
        class="cursor-pointer absolute bottom-3 right-3 z-10 flex h-9 w-9 items-center justify-center rounded-full border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] shadow-[0_4px_12px_rgba(0,0,0,0.28)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-control-hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)] disabled:cursor-not-allowed disabled:border-[var(--ok-border-emphasis)] disabled:text-[var(--ok-text-disabled)] disabled:hover:bg-[var(--ok-control-bg)]"
        :disabled="!canLocateCurrentTrack"
        :aria-label="canLocateCurrentTrack ? t('player.queue.locateCurrent') : t('player.queue.locateUnavailable')"
        :title="canLocateCurrentTrack ? t('player.queue.locateCurrent') : t('player.queue.locateUnavailable')"
        @click="locateCurrentTrack"
      >
        <Crosshair class="h-4 w-4" />
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type ComponentPublicInstance } from 'vue';
import { useI18n } from 'vue-i18n';
import { Crosshair, ListMusic, Music, Volume2 } from '@lucide/vue';
import type { SongAudioSourceKind } from '@okashi/core';
import AudioSourceBadge from './AudioSourceBadge.vue';
import SongHitsCard from './SongHitsCard.vue';
import type { SearchHitItem } from '@shared/types/search.js';
import type { AnkiModalTarget } from '@shared/types/anki.js';
import type {
  PlaybackQueueEntry,
  PlaybackQueueMode,
  PlaybackQueueSource,
  TrackQueueEntry
} from '@shared/types/playbackQueue.js';
import { canLocateQueueTrack, formatQueueDuration } from '../utils/playbackQueue.js';
import {
  INITIAL_QUEUE_ENTRY_LIMIT,
  QUEUE_ENTRY_PAGE,
  queueVisibleCount,
  revealQueuePage
} from '../utils/queuePaging.js';
import { readQueueScroll, resolveQueueInitialScroll, writeQueueScroll } from '../utils/queueScrollMemory.js';
import { buildSongCoverVersion, getSongCoverUrl } from '../utils/coverUrl.js';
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
  openAnkiModal: (target: AnkiModalTarget) => void;
}

const props = defineProps<Props>();

const { t } = useI18n();

// ── 命中队列：DOM 前缀 + 整页揭示（只服务 hits）────────────────────────────────
// 曲目队列是本地列表的全量快照，改走下方虚拟窗口，不消费 renderLimit。
const renderLimit = ref(INITIAL_QUEUE_ENTRY_LIMIT);
const visibleHitsQueue = computed(() =>
  props.queue.slice(0, queueVisibleCount(props.queue.length, props.currentIndex, renderLimit.value))
);
const hasMoreHitEntries = computed(() => visibleHitsQueue.value.length < props.queue.length);
const showMoreHits = () => {
  renderLimit.value += QUEUE_ENTRY_PAGE;
};

const showMoreOrLoadMore = async () => {
  if (hasMoreHitEntries.value) {
    showMoreHits();
    return;
  }
  if (props.queueMode !== 'hits' || !props.hitQueueHasMore) {
    return;
  }
  const firstNewIndex = await props.loadMoreHits();
  if (firstNewIndex !== null) {
    showMoreHits();
  }
};

// 当前项越过 DOM 前缀时揭示整页已加载条目，避免看起来像逐条请求。
watch(
  () => props.currentIndex,
  (index) => {
    if (props.queueMode !== 'hits') {
      return;
    }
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
  audioSource?: SongAudioSourceKind;
  hits: SearchHitItem[];
  indices: number[];
  activeHit: { songId: string; time: number } | null;
}

const groups = computed<QueueSongGroup[]>(() => {
  const bySong = new Map<string, QueueSongGroup>();
  visibleHitsQueue.value.forEach((entry, flatIndex) => {
    if (entry.mode !== 'hits') {
      return;
    }
    let group = bySong.get(entry.songId);
    if (!group) {
      group = {
        songId: entry.songId,
        title: entry.displayTitle,
        audioSource: entry.audioSource,
        hits: [],
        indices: [],
        activeHit: null
      };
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

const failedCoverUrls = ref<Set<string>>(new Set());

const getTrackCoverUrl = (entry: TrackQueueEntry): string =>
  getSongCoverUrl(entry.songId, buildSongCoverVersion(entry.modifiedAt, entry.fileSize));

const markCoverFailed = (coverUrl: string) => {
  if (failedCoverUrls.value.has(coverUrl)) {
    return;
  }
  failedCoverUrls.value = new Set([...failedCoverUrls.value, coverUrl]);
};

// ── 当前项滚入视野 ────────────────────────────────────────────────────────────
// 两种模式共用同一套纪律：自动变化才居中，用户点击不滚动；-1 中间态不消费抑制。

const containerRef = ref<HTMLElement | null>(null);

// ── 曲目队列：固定行高虚拟窗口（与 SongListPanel 同口径）──────────────────────
// 行 72px + 包装层 `mt-1`，步长按 80px 计；只挂载视口 ± OVERSCAN_ROWS 行，
// spacer 撑出全量高度、内容层按 start * 80 平移。区间算法内联于此（8 行），
// 不抽共享虚拟列表组件，也不去动稳定的 SongListPanel。
const ROW_HEIGHT = 80;
const OVERSCAN_ROWS = 6;

const scrollTop = ref(0);
const viewportHeight = ref(0);

const virtualRange = computed(() => {
  const firstVisible = Math.floor(scrollTop.value / ROW_HEIGHT);
  const visibleRows = Math.ceil(viewportHeight.value / ROW_HEIGHT);
  const start = Math.max(0, firstVisible - OVERSCAN_ROWS);
  const end = Math.min(props.queue.length, firstVisible + visibleRows + OVERSCAN_ROWS);
  return { start, end };
});

const trackEntries = computed<TrackQueueEntry[]>(() =>
  props.queue.filter((entry): entry is TrackQueueEntry => entry.mode === 'tracks')
);

const virtualTracks = computed(() =>
  trackEntries.value.slice(virtualRange.value.start, virtualRange.value.end).map((entry, offset) => ({
    entry,
    index: virtualRange.value.start + offset
  }))
);
const virtualOffset = computed(() => virtualRange.value.start * ROW_HEIGHT);
const totalTracksHeight = computed(() => props.queue.length * ROW_HEIGHT);

let resizeObserver: ResizeObserver | null = null;
/** 视口同步的 rAF 合帧句柄：RO 一帧内多次触发只跑一轮「读→写」。 */
let viewportRafId: number | null = null;

const cancelViewportRaf = () => {
  if (viewportRafId !== null) {
    cancelAnimationFrame(viewportRafId);
    viewportRafId = null;
  }
};

const observeViewport = (container: HTMLElement | null) => {
  resizeObserver?.disconnect();
  resizeObserver = null;
  cancelViewportRaf();
  if (!container) {
    return;
  }

  const updateViewport = () => {
    // 读段先读完几何，再进写段；值未变则不写，避免拖拽缩放时白白触发一轮虚拟窗口重算。
    const nextHeight = container.clientHeight;
    const nextScrollTop = container.scrollTop;
    if (viewportHeight.value !== nextHeight) {
      viewportHeight.value = nextHeight;
    }
    if (scrollTop.value !== nextScrollTop) {
      scrollTop.value = nextScrollTop;
    }
  };
  // 首测同步执行：容器刚挂上时虚拟窗口要立刻有正确高度；后续 RO 回调只调度，一帧至多一轮。
  updateViewport();
  resizeObserver = new ResizeObserver(() => {
    cancelViewportRaf();
    viewportRafId = requestAnimationFrame(() => {
      viewportRafId = null;
      updateViewport();
    });
  });
  resizeObserver.observe(container);
};

watch(containerRef, observeViewport);

// 队列列表没有 KeepAlive：切左栏页签 / 关闭面板都会销毁。按「队列世代 + 模式」记忆滚动：
// 命中队列连同 DOM 渲染上限 `renderLimit` 一起恢复，曲目队列只恢复 `scrollTop`（虚拟窗口由位置推出，
// 没有 DOM 上限。别再给曲目队列恢复 `renderLimit`）。整队替换换新 key、不沿用旧队列位置：
// 有当前项就定位当前项，没有当前项才回顶（见 `resolveQueueInitialScroll`）。
const queueScrollKey = computed(() => `${props.queueRevision}:${props.queueMode}`);
let lastScrollKey = '';
// 挂载时的落位也只认这一个决策（不再另写「有没有快照」的布尔）：有快照交给 watcher 恢复，
// 回顶不需要居中，只有「无快照 + 有当前项」要在 `onMounted` 先试一次。
const initialScrollDecision = resolveQueueInitialScroll({
  snapshot: readQueueScroll(queueScrollKey.value),
  currentIndex: props.currentIndex
});

const saveScroll = (key = lastScrollKey) => {
  const element = containerRef.value;
  if (!element || !key) {
    return;
  }
  const existing = readQueueScroll(key);
  // 销毁/切页签时浏览器可能已把 scrollTop 归零；scroll 事件才是权威的最后位置。
  // 若已有正值而当前读到 0，保留旧值，避免把恢复快照覆盖成顶部。
  const nextScrollTop =
    element.scrollTop === 0 && existing && existing.scrollTop > 0 ? existing.scrollTop : element.scrollTop;
  writeQueueScroll(key, { scrollTop: nextScrollTop, renderLimit: renderLimit.value });
};

const onQueueScroll = () => {
  const element = containerRef.value;
  if (!element) {
    return;
  }
  scrollTop.value = element.scrollTop;
  if (!lastScrollKey) {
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
    const restored = Math.abs(element.scrollTop - target) <= 1;
    if (restored) {
      scrollTop.value = element.scrollTop;
    }
    return restored;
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
    const initial = resolveQueueInitialScroll({
      snapshot: readQueueScroll(lastScrollKey),
      currentIndex: props.currentIndex
    });
    // renderLimit 只属于命中队列的 DOM 前缀；曲目队列恢复只消费 scrollTop（窗口由位置推出）。
    // 首开 / 整队替换没有快照时，先把前缀揭示到覆盖当前项（currentIndex 数值不变也要揭示），
    // 否则 nextTick 的居中找不到那一行。
    if (props.queueMode === 'hits') {
      const savedLimit = initial.kind === 'snapshot' ? initial.renderLimit : INITIAL_QUEUE_ENTRY_LIMIT;
      renderLimit.value = revealQueuePage(
        props.queue.length,
        props.currentIndex,
        Math.max(INITIAL_QUEUE_ENTRY_LIMIT, Math.min(props.queue.length, savedLimit))
      );
    }
    if (initial.kind === 'snapshot') {
      void nextTick(() => restoreScroll(initial.scrollTop));
      return;
    }
    if (initial.kind === 'top') {
      void nextTick(() => restoreScroll(0));
      return;
    }
    // center：无快照但有当前项（首次打开 / 整队替换）。**不再**调度 restoreScroll(0) —— 它排在
    // onMounted 的居中之后，会把当前项顶回顶部（hits / tracks 都中过这一枪）。改为在前缀 / 虚拟层
    // 上屏后的 nextTick 补一次居中；它与 onMounted、当前项 watcher 的居中幂等，抑制与点击纪律不变。
    void nextTick(() => scrollActiveIntoView());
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

/** 命中队列：由已挂载的 DOM 行反推居中位置（行高不定，且行可能尚未挂载）。 */
const getHitCenteredScrollTop = (flatIndex: number): number | null => {
  const container = containerRef.value;
  const row = rowElements.get(flatIndex) ?? null;
  if (!container || !row || container.clientHeight <= 0) {
    return null;
  }
  const containerRect = container.getBoundingClientRect();
  const rowRect = row.getBoundingClientRect();
  const delta = rowRect.top - containerRect.top - (container.clientHeight - row.clientHeight) / 2;
  const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
  return Math.min(Math.max(0, container.scrollTop + delta), maxScrollTop);
};

/**
 * 曲目队列：行高固定，直接按步长算 `index * ROW_HEIGHT - (clientHeight - ROW_HEIGHT) / 2`。
 * 不依赖行是否已挂载 —— 目标行不在当前虚拟窗口里也能一次定位。
 */
const getTrackCenteredScrollTop = (flatIndex: number): number | null => {
  const container = containerRef.value;
  if (!container || container.clientHeight <= 0) {
    return null;
  }
  const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
  const target = flatIndex * ROW_HEIGHT - (container.clientHeight - ROW_HEIGHT) / 2;
  return Math.min(Math.max(0, target), maxScrollTop);
};

const getCenteredScrollTop = (flatIndex: number): number | null =>
  props.queueMode === 'tracks' ? getTrackCenteredScrollTop(flatIndex) : getHitCenteredScrollTop(flatIndex);

const centerIndexOnce = (flatIndex: number): boolean => {
  const container = containerRef.value;
  const targetTop = getCenteredScrollTop(flatIndex);
  if (!container || targetTop === null) {
    return false;
  }
  container.scrollTop = targetTop;
  scrollTop.value = container.scrollTop;
  return true;
};

const scrollActiveIntoView = () => {
  cancelRetries();
  const flatIndex = props.currentIndex;
  if (flatIndex < 0) {
    return;
  }
  // 曲目队列行高固定：一次数学定位即可，不用等目标行挂载。
  if (props.queueMode === 'tracks') {
    centerIndexOnce(flatIndex);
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
  // 与 watcher 的 center 分支幂等：这里先尝试一次，nextTick 上屏后再补一次（同一决策，无第二套判据）。
  if (initialScrollDecision.kind === 'center') {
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
  resizeObserver?.disconnect();
  resizeObserver = null;
  cancelViewportRaf();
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
