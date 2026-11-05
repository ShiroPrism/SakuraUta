<template>
  <!--
    视频播放面板（U2）：上「视频舞台」+ 下「完整字幕列表」。

    本组件是**全应用唯一的视频呈现组件**（红线 1）：搜索页右栏与全屏播放面板右栏共用它，
    不各写一份。它与「命中上下文」是两个概念 —— 它是**播放上下文**的呈现面。

    刻意与音频侧不同的四点（别为「一致」补上）：
    1. 不做注音 / 罗马音（本期范围外）；
    2. 不做时间轴 / 多选 / 复制；工具栏只留一枚**译文显示开关**（ADR-0033
       —— 本条原先写的是「不做工具栏（翻译/罗马音/时间轴/多选/复制）」，被本任务**部分反转**，
       在此原地留痕，不改写历史文档）；
    3. 不做第二套播放控制（播放/暂停/进度留在底栏播放条的既有实现里）；
    4. 点行 = seek 并**保持当前播放/暂停状态**（不设句尾停止点 —— 这里是"跳到这一句"，
       不是"试听这一句"）。
       ⚠️ 与**搜索结果卡片里的命中行**刻意不同：那边点行 = 单句试听、播完自停（ADR-0032）。
       同形不同交互是有意保留的：本列表是定位面，改成播放会同时破坏"暂停态点行仍是暂停态"。
  -->
  <div class="relative flex h-full min-h-0 flex-col overflow-hidden" data-testid="video-playback-panel">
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

      <!-- 非宿主：**不渲染 `<video>`**（避免两个解码上下文），只给占位与「在此播放」 -->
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
         首/末行也能滚到正中；能看见多少行由容器实测高度自然决定（AC5）。
         `select-none`：本区正文**不可选中、不可复制**（R2.2）。只加 CSS，不拦 copy/keydown/
         contextmenu —— 这里没有自定义右键菜单，拦了只会白吃掉系统菜单。
         ⚠️ 例外：两个错误块用 `select-text` 反选回来 —— 报错文本是拿来贴进 issue 的，禁掉
         它只会让排查变难；它们不是"演唱/台词正文"（ADR-0033 决策 3 的第二条例外）。 -->
    <div
      ref="scrollerRef"
      class="ok-scroll mt-2 min-h-0 flex-1 overflow-y-auto rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)] px-4 py-2 select-none"
      data-testid="video-subtitle-scroller"
      @wheel.passive="markManualScroll"
      @pointerdown="markManualScroll"
      @touchstart.passive="markManualScroll"
      @scroll.passive="onScrollerScroll"
    >
      <div
        v-if="videoError"
        class="select-text rounded-[10px] border border-[var(--ok-danger)] bg-[var(--ok-surface-3)] px-4 py-3 text-sm leading-6 text-[var(--ok-danger)]"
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
        class="select-text rounded-[10px] border border-[var(--ok-danger)] bg-[var(--ok-surface-3)] px-4 py-3 text-sm text-[var(--ok-danger)]"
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
          <!-- 译文 span 由右下角的「翻译」pill 控制显隐：关闭时**不渲染**（不是用 opacity 藏起来），
               原文行与行高随之回缩（R1.2）。 -->
          <span
            v-if="showTranslation && entry.translationText"
            class="mt-1 block text-[0.56em] leading-[1.35] text-[var(--ok-text-secondary)]"
          >
            {{ entry.translationText }}
          </span>
        </div>
      </div>
    </div>

    <!-- 右下角「翻译」pill：形制与 `LyricsDisplayPanel` 的音频侧开关**逐字一致**（R1.1）。
         浮层锚在**面板根**（根上已加 `relative`）：`bottom-3` 天然落在下半的字幕区，
         而滚动容器不加 `relative` —— 那样按钮会跟着滚动内容一起跑。
         ⚠️ 渲染条件是「真的有译文可切」而非「有字幕行」：单语字幕（如 NanakoRaws 的 .srt）
         根本没有译文轨，摆一枚点了没反应的 pill 是死 UI（R1.7 的立意）。 -->
    <div v-if="hasTranslation && !isLoading && !error && !videoError" class="absolute right-3 bottom-3 z-20 flex gap-2">
      <button
        class="cursor-pointer rounded-full border px-3 py-1.5 text-xs transition"
        :class="
          showTranslation
            ? 'border-[var(--ok-chip-active-border)] bg-[var(--ok-chip-active-bg)] text-[var(--ok-text-primary)]'
            : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)]'
        "
        @click="toggleTranslation"
      >
        翻译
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
import { VideoOff } from '@lucide/vue';
import { centerRowInScroller } from '../utils/centerRowInScroller.js';
import { cancelSmoothScroll } from '../utils/smoothScroll.js';
import { useScrollRestore } from '../composables/useScrollRestore.js';
import type { LyricsMetadataEntry } from '../composables/useLyricsMetadata.js';

/**
 * 手动滚动之后「听播放的」的延迟。对齐滚动歌词面板（`useLyricsTimeline`）的 850ms 稳定窗 ——
 * 同一手势在同一个应用里应当有同一种时间感，不另造一个新的数。
 */
const MANUAL_SCROLL_SETTLE_MS = 850;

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
  formatTime: (seconds: number) => string;
  canHost: boolean;
  /** 行形制（字号/透明度/位移）复用 `useLyricsDisplay.getLyricLineStyle`，不重写。 */
  getLyricLineStyle: (isActive: boolean) => CSSProperties;
  /** 字幕译文的显示开关（ADR-0033）。**与音频侧 `showLyricTranslation` 刻意独立**。 */
  showTranslation: boolean;
  toggleTranslation: () => void;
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
useScrollRestore(scrollerRef);
/** 当前挂载的 `<video>`（组件只暂存元素引用用于 attach/detach，**不持任何播放状态**）。 */
let videoElement: HTMLVideoElement | null = null;
const rowElements = new Map<number, HTMLElement>();
/** 上下留白 = 容器半高：让首/末行也能滚到正中，且随窗口高度自然变化。 */
const spacerHeight = ref(0);
/** 用户在本列表内手动滚动过 → 在稳定窗内暂停自动跟随（点行或换条目时立即恢复，同 R6）。
 *
 *  ⚠️ 必须是**有时间窗**的意图标记，不能是永久布尔量：永久量会让**一次**手动滚动把整个条目的
 *  跟随关掉（0.32.0 修掉的实机 bug）。形状对齐 `useLyricsTimeline` 的
 *  `hasManualLyricScrollIntent` + 计时器（那里是 320ms 意图窗 / 850ms 稳定窗）。
 *  用 `let` 而非 `ref`：它不进模板，不需要响应式。 */
let hasManualScrollIntent = false;
let manualScrollIntentTimer: number | null = null;
/** 用户**开始**滚走那一刻的"当前行"。窗口结束时若它变了，说明这期间有 seek 把当前位置挪走了。 */
let manualScrollIntentIndexAtArm = -1;
let surfaceObserver: ResizeObserver | null = null;
/** surfaceObserver 回调的 rAF 合帧句柄（R1）：一帧内多次 RO 触发只跑一轮「读→写→居中」。 */
let surfaceRafId: number | null = null;

const cancelSurfaceRaf = () => {
  if (surfaceRafId !== null) {
    cancelAnimationFrame(surfaceRafId);
    surfaceRafId = null;
  }
};

/**
 * 这份字幕里**是否真有译文**。右下角「翻译」pill 的渲染条件用它而不是 `entries.length > 0`：
 * 单语字幕（例如 NanakoRaws 那份 .srt）没有译文轨，摆一枚点了没反应的 pill 是死 UI。
 * 注意它只看数据、不看开关状态 —— 所以关掉译文后 pill 不会跟着消失，还能再点回来。
 */
const hasTranslation = computed(() => props.entries.some((entry) => Boolean(entry.translationText)));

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
  if (index < 0 || hasManualScrollIntent) {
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
  // 读写分离（R1）：先把几何读完，再动响应式 ref —— 不得在写表达式里夹读。
  const nextHeight = container ? Math.round(container.clientHeight / 2) : 0;
  spacerHeight.value = nextHeight;
};

const rowRefFor = (index: number) => (element: Element | ComponentPublicInstance | null) => {
  if (element instanceof HTMLElement) {
    rowElements.set(index, element);
    return;
  }
  rowElements.delete(index);
};

/**
 * 排定「手动滚动稳定窗」的结束：到点清掉意图标记，并在「跟随面 + 在播」时回中当前字幕行。
 *
 * ⚠️ 两个条件缺一不可（design.md D10）：
 * - `follow`：本组件有两个宿主，搜索页右栏那份是**静态定位面**（`follow: false`）——
 *   无条件回中会给它新增一种它从来没有过的追播行为；
 * - `isPlaying`：暂停时用户正在读字幕，别把他拽回去；恢复播放后随下一行自然跟上。
 */
const scheduleFollowResume = () => {
  if (manualScrollIntentTimer !== null) {
    window.clearTimeout(manualScrollIntentTimer);
  }
  manualScrollIntentTimer = window.setTimeout(() => {
    manualScrollIntentTimer = null;
    hasManualScrollIntent = false;
    // 「暂停时用户正在读字幕，别把他拽回去」有一个例外：**这期间当前行被 seek 挪走了**
    // （底栏进度条 / 键盘），那用户读到的那句已经不再是"当前行"，位置是陈旧的，必须补一次回中。
    // 只用 `isPlaying` 当条件会漏掉这条：窗内 `watch(activeIndex)` 被抑制、窗后又因未在播跳过补偿，
    // 于是"行已变、列表还停在旧位置"要等到恢复播放才修好。
    const indexChangedWhileSuppressed = activeIndex.value !== manualScrollIntentIndexAtArm;
    if (props.follow && (props.isPlaying || indexChangedWhileSuppressed)) {
      centerRow(activeIndex.value, 'smooth');
    }
  }, MANUAL_SCROLL_SETTLE_MS);
};

/** 撤销手动滚动意图：点行 = 显式「带我去那儿」；换条目 = 旧意图不再适用于新条目。 */
const resetManualScrollIntent = () => {
  if (manualScrollIntentTimer !== null) {
    window.clearTimeout(manualScrollIntentTimer);
    manualScrollIntentTimer = null;
  }
  hasManualScrollIntent = false;
};

/**
 * 手动滚动：稳定窗内不抢位置，窗口过后自动恢复跟随（R6 / design.md D10）。
 *
 * 与音频歌词面板（`useLyricsTimeline`）是**同一组事件**，但**不复用它的实现** ——
 * 那套与 `requestActiveLyricCenter` 的有界重试绑死，视频列表是另一块独立滚动容器。
 *
 * ⚠️ 时限是必需的那一半：早先这里只有无时限的布尔量，且只在点行 / 换条目两处复位，
 * 于是**滚过一次之后整个条目的自动跟随就永久失效**（实机 bug）。
 */
const markManualScroll = () => {
  // 只在**从干净态开始**这一次手动滚动时记基线：后续的 wheel/scroll 续期不该刷新它，
  // 否则"窗口内当前行变过"会被后到的输入抹掉，暂停态 seek 的补偿就又漏了。
  if (!hasManualScrollIntent) {
    manualScrollIntentIndexAtArm = activeIndex.value;
  }
  hasManualScrollIntent = true;
  // ⚠️ 必须打断在飞的平滑滚动：它每 16ms 改写一次 scrollTop，会把用户的手动滚动拽回去。
  const container = scrollerRef.value;
  if (container) {
    cancelSmoothScroll(container);
  }
  scheduleFollowResume();
};

/** 滚动事件续期：拖滚动条 / 触控板惯性期间不得被拽走。只续「手动意图」引发的滚动。 */
const onScrollerScroll = () => {
  if (!hasManualScrollIntent) {
    return; // 程序化滚动不参与：否则回中触发的 scroll 会自己续期，形成「回不去」的死锁
  }
  scheduleFollowResume();
};

const onRowClick = (time: number) => {
  // 点行 = 跳到该行并**保持**当前播放/暂停状态（不自动改 `paused`，R2.7），且恢复跟随。
  resetManualScrollIntent();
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
    resetManualScrollIntent();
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
  // rAF 合帧（R1）：RO 回调只**调度**，连续触发时后一次覆盖前一次；读（clientHeight）与
  // 写（spacerHeight → nextTick 后的 scrollTop）都收敛到同一帧内的一轮。
  // ⚠️ centerRow 的 nextTick 保留：它依赖 spacer 写入后的 DOM 更新再测量（既有语义，ADR-0032 的
  // 句尾边界与居中结果均不受调度层影响）。
  surfaceObserver = new ResizeObserver(() => {
    cancelSurfaceRaf();
    surfaceRafId = requestAnimationFrame(() => {
      surfaceRafId = null;
      measureSpacer();
      void nextTick(() => {
        centerRow(activeIndex.value, 'instant');
      });
    });
  });
  surfaceObserver.observe(container);
});

onBeforeUnmount(() => {
  surfaceObserver?.disconnect();
  surfaceObserver = null;
  cancelSurfaceRaf();
  rowElements.clear();
  // 稳定窗计时器由本组件拥有，卸载时自行收口（否则回调会对已卸载的容器动手）。
  resetManualScrollIntent();
});
</script>
