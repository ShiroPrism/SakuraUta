<template>
  <!--
    视频播放面板（U2）：上「视频舞台」+ 下「完整字幕列表」。

    本组件是**全应用唯一的视频呈现组件**（红线 1）：搜索页右栏与全屏播放面板右栏共用它，
    不各写一份。它与「命中上下文」是两个概念 —— 它是**播放上下文**的呈现面。

    刻意与音频侧不同的四点（别为「一致」补上）：
    1. 不做注音 / 罗马音（本期范围外）；
    2. 不做工具栏（翻译/罗马音/时间轴/多选/复制是歌词学习能力）；
    3. 不做第二套播放控制（播放/暂停/进度留在底栏播放条的既有实现里）；
    4. 点行 = seek 并**继续播**（不设句尾停止点 —— 视频是线性媒体）。
  -->
  <div class="flex h-full min-h-0 flex-col overflow-hidden" data-testid="video-playback-panel">
    <!-- 上半「视频舞台」：按原始宽高比**完整**显示（object-contain），高度上限为容器 56%。
         容器本身不绑 src：源与位置归 `useVideoPlayer`（组合根装配的单例），
         宿主只提供元素并注册成 owner。 -->
    <div
      class="relative flex h-[56%] flex-none items-center justify-center overflow-hidden bg-[var(--ok-surface-3)]"
      data-testid="video-stage"
    >
      <video
        v-if="hosting"
        :ref="setVideoElement"
        class="max-h-full max-w-full object-contain"
        data-testid="video-element"
        playsinline
      ></video>

      <!-- 非宿主：**不渲染 `<video>`**（避免两个解码上下文），只给占位与次级入口 -->
      <div
        v-else
        class="flex flex-col items-center justify-center gap-3 px-6 text-center"
        data-testid="video-stage-placeholder"
      >
        <VideoOff :size="28" class="text-[var(--ok-text-muted)]" aria-hidden="true" />
        <p class="text-xs leading-5 text-[var(--ok-text-secondary)]">
          这段视频正在另一处播放（全屏播放面板）。<br />窗口被面板盖住时不会同时解码两份。
        </p>
        <button
          class="cursor-pointer rounded-lg border border-[var(--ok-border)] bg-[var(--ok-surface-2)] px-3 py-1.5 text-xs font-medium text-[var(--ok-text-secondary)] transition-colors hover:border-[var(--ok-border-emphasis)] hover:text-[var(--ok-text-primary)]"
          type="button"
          data-testid="video-take-over"
          @click="takeOverHosting"
        >
          在此播放
        </button>
      </div>

      <!-- 加载态：叠在舞台上，不遮住下半的字幕区 -->
      <div
        v-if="isLoading && hosting"
        class="pointer-events-none absolute inset-0 flex items-center justify-center bg-[color-mix(in_srgb,var(--ok-base)_45%,transparent)]"
      >
        <span class="text-xs text-[var(--ok-text-secondary)]">视频加载中...</span>
      </div>
    </div>

    <!-- 下半「字幕列表」：**完整列表**（不是 ±N 裁剪）+ 上下等高于半容器高的留白，
         首/末行也能滚到正中；能看见多少行由容器实测高度自然决定（AC5）。 -->
    <div
      ref="scrollerRef"
      class="ok-scroll mt-2 min-h-0 flex-1 overflow-y-auto rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)] px-4 py-2"
      data-testid="video-subtitle-scroller"
      @wheel.passive="markManualScroll"
      @pointerdown="markManualScroll"
      @touchstart.passive="markManualScroll"
    >
      <div
        v-if="videoError"
        class="rounded-[10px] border border-[var(--ok-danger)] bg-[var(--ok-surface-3)] px-4 py-3 text-sm leading-6 text-[var(--ok-danger)]"
        data-testid="video-error"
      >
        <p class="font-medium">
          {{ videoDecodeFailed ? '该视频的编码本机无法解码' : '该视频无法播放' }}
        </p>
        <p class="mt-1 break-all text-xs">{{ videoError }}</p>
        <p v-if="videoDecodeFailed" class="mt-1 text-xs text-[var(--ok-text-secondary)]">
          可换用本机能解码的版本（例如 H.264/AVC 的 .mp4），或在有 HEVC 硬解的机器上播放。
        </p>
      </div>

      <div
        v-else-if="error"
        class="rounded-[10px] border border-[var(--ok-danger)] bg-[var(--ok-surface-3)] px-4 py-3 text-sm text-[var(--ok-danger)]"
        data-testid="video-subtitle-error"
      >
        {{ error }}
      </div>

      <div
        v-else-if="isLoading"
        class="grid h-full place-items-center text-sm text-[var(--ok-text-secondary)]"
        data-testid="video-subtitle-loading"
      >
        字幕加载中...
      </div>

      <div
        v-else-if="entries.length === 0"
        class="grid h-full place-items-center text-sm text-[var(--ok-text-secondary)]"
        data-testid="video-subtitle-empty"
      >
        这个视频没有可显示的字幕行。
      </div>

      <div
        v-else
        class="flex flex-col gap-3"
        :style="{ paddingTop: `${spacerHeight}px`, paddingBottom: `${spacerHeight}px` }"
      >
        <!--
          行形制与 `LyricsDisplayPanel` 的活动行**逐字一致**（活动 = font-semibold + brand-text，
          非活动 = text-muted，居中列布局，行样式取自 `useLyricsDisplay.getLyricLineStyle`）。
          原文 + 译文两个 span；**没有**注音与罗马音两个 span。
        -->
        <div
          v-for="(entry, index) in entries"
          :key="`${entry.time}-${index}`"
          :ref="rowRefFor(index)"
          class="flex cursor-pointer flex-col items-center text-center transition-[transform,opacity,filter,color,text-shadow,font-size] duration-[360ms] ease-[cubic-bezier(0.22,1,0.36,1)] will-change-[transform,opacity]"
          :class="index === activeIndex ? 'font-semibold text-[var(--ok-brand-text)]' : 'text-[var(--ok-text-muted)]'"
          :style="getLyricLineStyle(index === activeIndex)"
          :data-testid="index === activeIndex ? 'video-subtitle-active-row' : undefined"
          @click="onRowClick(entry.time)"
        >
          <span class="block">{{ entry.rawText }}</span>
          <span
            v-if="entry.translationText"
            class="mt-1 block text-[0.56em] leading-[1.35] text-[var(--ok-text-secondary)]"
          >
            {{ entry.translationText }}
          </span>
        </div>
      </div>
    </div>

    <!-- 唯一的次级入口（仅搜索页宿主传）：在全屏播放面板中打开。
         面板里不传 —— 它本来就是面板。 -->
    <div v-if="onOpenNowPlaying" class="mt-2 flex justify-end">
      <button
        class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--ok-border)] bg-[var(--ok-surface-2)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--ok-text-secondary)] transition-colors hover:border-[var(--ok-border-emphasis)] hover:text-[var(--ok-text-primary)]"
        type="button"
        @click="onOpenNowPlaying"
      >
        <Maximize2 :size="12" />
        在全屏播放面板中打开
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  type ComponentPublicInstance,
  type CSSProperties
} from 'vue';
import { Maximize2, VideoOff } from '@lucide/vue';
import { centerRowInScroller } from '../utils/centerRowInScroller.js';
import type { LyricsMetadataEntry } from '../composables/useLyricsMetadata.js';

/**
 * 与 `types/ui.ts` 的 `VideoPanelBinding` **结构相同**（SFC 的 `defineProps` 不解析跨文件
 * 导入的根类型，故这里再声明一次）。改字段时必须同时改两处。
 */
interface Props {
  songId: string;
  entries: LyricsMetadataEntry[];
  isLoading: boolean;
  error: string;
  activeTime: number;
  follow: boolean;
  isPlaying: boolean;
  videoError: string | null;
  videoDecodeFailed: boolean;
  attachVideoElement: (element: HTMLVideoElement | null) => void;
  detachVideoElement: (element: HTMLVideoElement | null) => void;
  seekVideo: (time: number) => void;
  toggleVideo: () => void;
  onOpenNowPlaying?: () => void;
  formatTime: (seconds: number) => string;
  canHost: boolean;
  /** 行形制（字号/透明度/位移）复用 `useLyricsDisplay.getLyricLineStyle`，不重写。 */
  getLyricLineStyle: (isActive: boolean) => CSSProperties;
}

const props = defineProps<Props>();

/**
 * 本实例是否提供画面宿主。
 *
 * 初值来自 `canHost`（搜索页宿主 = 面板未打开时才提供；面板宿主 = 一直提供），
 * 并且**始终跟随它**：面板打开时被盖住的搜索页实例会卸载 `<video>`，
 * 让解码上下文只剩一份（这是 T0 里「两个实例共存」的红线处置）。
 *
 * 「在此播放」把它置 true：这是一次**用户显式接管**，
 * 之后不再因为 `canHost` 变化而让位（该按钮只可能在非宿主态被点到）。
 */
const hosting = ref(props.canHost);
let tookOverManually = false;

watch(
  () => props.canHost,
  (canHost) => {
    if (tookOverManually) {
      return;
    }
    hosting.value = canHost;
  }
);

const scrollerRef = ref<HTMLDivElement | null>(null);
/** 当前挂载的 `<video>`（组件只暂存元素引用用于 attach/detach，**不持任何播放状态**）。 */
let videoElement: HTMLVideoElement | null = null;
const rowElements = new Map<number, HTMLElement>();
/** 上下留白 = 容器半高：让首/末行也能滚到正中，且随窗口高度自然变化。 */
const spacerHeight = ref(0);
/** 用户在本列表内手动滚动过 → 暂停自动跟随（点行或换条目时恢复，同 R2.8）。 */
const isFollowingSuppressed = ref(false);
let surfaceObserver: ResizeObserver | null = null;

/** 当前行 = **最后一个** `time ≤ activeTime` 的条目（全应用同一规则，不新造语义）。 */
const activeIndex = computed(() => {
  const entries = props.entries;
  if (entries.length === 0) {
    return -1;
  }

  let index = -1;
  for (let cursor = 0; cursor < entries.length; cursor += 1) {
    if (entries[cursor].time <= props.activeTime) {
      index = cursor;
    } else {
      break;
    }
  }
  // 播放时间早于第一行时仍定在第一行（否则整列没有当前行，用户会以为列表坏了）。
  return index >= 0 ? index : 0;
});

const setVideoElement = (element: Element | ComponentPublicInstance | null) => {
  if (element instanceof HTMLVideoElement) {
    videoElement = element;
    props.attachVideoElement(element);
    return;
  }
  // 卸载：Vue 用 `null` 回调同一函数 ref。只对「我们真的注册过的那个元素」调 detach
  // （组合根侧还会按 owner 身份再挡一次：非 owner 的 detach 是 no-op）。
  if (videoElement) {
    const previous = videoElement;
    videoElement = null;
    props.detachVideoElement(previous);
  }
};

/**
 * 把某行居中。
 *
 * - `'instant'` 用于**首次落位**与搜索页（静态呈现：不该看到列表"滑过去"）；
 * - `'smooth'` 用于全屏面板的跟随滚动。
 */
const centerRow = (index: number, mode: 'instant' | 'smooth') => {
  if (index < 0 || isFollowingSuppressed.value) {
    return;
  }
  const container = scrollerRef.value;
  const row = rowElements.get(index);
  if (!container || !row || container.clientHeight <= 0) {
    return;
  }
  centerRowInScroller(container, row, mode);
};

const measureSpacer = () => {
  const container = scrollerRef.value;
  spacerHeight.value = container ? Math.round(container.clientHeight / 2) : 0;
};

const rowRefFor = (index: number) => (element: Element | ComponentPublicInstance | null) => {
  if (element instanceof HTMLElement) {
    rowElements.set(index, element);
    return;
  }
  rowElements.delete(index);
};

/** 手动滚动：暂停自动跟随（与音频歌词面板同一组事件，但不复用它的实现 ——
 *  那套与 `requestActiveLyricCenter` 的有界重试绑死，视频列表是另一块独立滚动容器）。 */
const markManualScroll = () => {
  isFollowingSuppressed.value = true;
};

const onRowClick = (time: number) => {
  // 点行 = 跳到该行并**保持**当前播放/暂停状态（不自动改 `paused`，R2.7），且恢复跟随。
  isFollowingSuppressed.value = false;
  props.seekVideo(time);
  nextTick(() => {
    centerRow(activeIndex.value, 'instant');
  });
};

/** 「在此播放」：先挂上 `<video>`（模板 ref 回调会完成 owner 注册），再起播当前视频。 */
const takeOverHosting = async () => {
  tookOverManually = true;
  hosting.value = true;
  await nextTick();
  props.toggleVideo();
};

/** 换媒体条目 = 复位跟随（用户先前的滚动意图不再适用于新条目）。 */
watch(
  () => props.songId,
  () => {
    isFollowingSuppressed.value = false;
  }
);

/** 首次落位 / 列表数据到达：瞬时居中。 */
watch(
  () => [props.entries.length, props.songId, props.entries[0]?.time ?? 0] as const,
  async () => {
    measureSpacer();
    await nextTick();
    // 留白高度是反应式的，必须先算再等一拍：否则量到的仍是旧布局下的偏移。
    measureSpacer();
    await nextTick();
    centerRow(activeIndex.value, 'instant');
  },
  { immediate: true }
);

/** 跟随：当前行变化时按 `follow` 指定的方式居中（搜索页 = 瞬时，面板 = 平滑）。 */
watch(activeIndex, (index) => {
  centerRow(index, props.follow ? 'smooth' : 'instant');
});

onMounted(() => {
  const container = scrollerRef.value;
  measureSpacer();

  if (typeof ResizeObserver === 'undefined' || !container) {
    return;
  }
  // 窗口尺寸变化会改变可见行数（AC5）：留白与居中都要跟着重算，否则当前行会偏离中心。
  surfaceObserver = new ResizeObserver(() => {
    measureSpacer();
    void nextTick(() => {
      centerRow(activeIndex.value, 'instant');
    });
  });
  surfaceObserver.observe(container);
});

onBeforeUnmount(() => {
  surfaceObserver?.disconnect();
  surfaceObserver = null;
  rowElements.clear();
});
</script>
