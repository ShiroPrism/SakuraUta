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
  <div
    ref="panelRootRef"
    class="relative flex h-full min-h-0 flex-col overflow-hidden"
    data-testid="video-playback-panel"
  >
    <!-- 上半「视频舞台」：本组件只提供**插槽**，`<video>` 元素归 `useVideoPlayer`（全应用唯一一份）。
         尺寸按素材真实宽高比计算（零内部留白），高度上限 56%；窗口尺寸变化时重算。
         宿主切换（搜索页右栏 ↔ 全屏面板）只是把同一个元素搬进优先级更高的插槽 —— 不重载。 -->
    <div
      :ref="setStageElement"
      class="relative flex flex-none items-center justify-center self-center overflow-hidden bg-[var(--ok-surface-3)]"
      :style="stageStyle"
      data-testid="video-stage"
    >
      <!-- 加载态：叠在舞台上，不遮住下半的字幕区 -->
      <div
        v-if="isLoading"
        class="pointer-events-none absolute inset-0 flex items-center justify-center bg-[color-mix(in_srgb,var(--ok-base)_45%,transparent)]"
      >
        <span class="text-xs text-[var(--ok-text-secondary)]">{{ t('player.video.loadingVideo') }}</span>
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
          {{ videoDecodeFailed ? t('player.video.decodeFailedTitle') : t('player.video.unplayableTitle') }}
        </p>
        <p class="mt-1 break-all text-xs">{{ videoError }}</p>
        <p v-if="videoDecodeFailed" class="mt-1 text-xs text-[var(--ok-text-secondary)]">
          {{ t('player.video.decodeHint') }}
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
        {{ t('player.video.loadingSubtitles') }}
      </div>

      <div
        v-else-if="entries.length === 0"
        class="grid h-full place-items-center text-sm text-[var(--ok-text-secondary)]"
        data-testid="video-subtitle-empty"
      >
        {{ t('player.video.emptySubtitles') }}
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
          <span class="block whitespace-pre-line">{{ entry.rawText }}</span>
          <!-- 译文 span 由右下角的「翻译」pill 控制显隐：关闭时**不渲染**（不是用 opacity 藏起来），
               原文行与行高随之回缩（R1.2）。 -->
          <span
            v-if="showTranslation && entry.translationText"
            class="mt-1 block whitespace-pre-line text-[0.56em] leading-[1.35] text-[var(--ok-text-secondary)]"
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
        {{ t('player.video.translationToggle') }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  computed,
  nextTick,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  ref,
  watch,
  type ComponentPublicInstance,
  type CSSProperties
} from 'vue';
import { useI18n } from 'vue-i18n';
import { centerRowInScroller } from '../utils/centerRowInScroller.js';
import { cancelSmoothScroll } from '../utils/smoothScroll.js';
import { useScrollRestore } from '../composables/useScrollRestore.js';
import type { LyricsMetadataEntry } from '../composables/useLyricsMetadata.js';
import { computeVideoStageBox, DEFAULT_VIDEO_ASPECT_RATIO } from '../utils/videoStageBox.js';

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
  seekVideo: (time: number) => void;
  formatTime: (seconds: number) => string;
  /**
   * 舞台插槽注册（全应用唯一的 `<video>` 的搬运面）。`priority` 高者持有元素：
   * 全屏面板 2 > 搜索页 1，所以面板打开时元素被搬过去、关闭后搬回来，均不重载。
   */
  registerVideoStage: (element: HTMLElement, priority: number) => () => void;
  stagePriority: number;
  /** 当前条目已知的宽高比；`null` = 元数据未就绪（按 16:9 兜底）。 */
  aspectRatio: number | null;
  /** 行形制（字号/透明度/位移）复用 `useLyricsDisplay.getLyricLineStyle`，不重写。 */
  getLyricLineStyle: (isActive: boolean) => CSSProperties;
  /** 字幕译文的显示开关（ADR-0033）。**与音频侧 `showLyricTranslation` 刻意独立**。 */
  showTranslation: boolean;
  toggleTranslation: () => void;
}

const props = defineProps<Props>();

const { t } = useI18n();

const panelRootRef = ref<HTMLElement | null>(null);
const stageRootRef = ref<HTMLElement | null>(null);
/** 面板可用区域（根容器实测尺寸）：舞台盒按它 + 宽高比计算，字幕吃剩余空间。 */
const stageSurface = ref({ width: 0, height: 0 });
let unregisterStage: (() => void) | null = null;

const releaseStage = () => {
  if (unregisterStage) {
    unregisterStage();
    unregisterStage = null;
  }
};

/**
 * 舞台尺寸：宽度吃满可用宽度；高度超过 56% 上限时按比例收窄宽度（竖屏视频得到窄盒子）。
 * 量不到尺寸的首帧退回「宽度 100% + aspect-ratio」，避免盒子塌成 0。
 */
const stageStyle = computed<CSSProperties>(() => {
  const { width, height } = stageSurface.value;
  const ratio =
    props.aspectRatio !== null && Number.isFinite(props.aspectRatio) && props.aspectRatio > 0
      ? props.aspectRatio
      : DEFAULT_VIDEO_ASPECT_RATIO;
  if (width <= 0 || height <= 0) {
    return { width: '100%', aspectRatio: String(ratio) };
  }
  const box = computeVideoStageBox({
    availableWidth: width,
    availableHeight: height,
    aspectRatio: props.aspectRatio
  });
  return { width: `${box.width}px`, height: `${box.height}px` };
});

const measureStageSurface = () => {
  const element = panelRootRef.value;
  // 读写分离：先把几何读完，再写响应式 ref。
  const nextSize = element ? { width: element.clientWidth, height: element.clientHeight } : { width: 0, height: 0 };
  if (nextSize.width !== stageSurface.value.width || nextSize.height !== stageSurface.value.height) {
    stageSurface.value = nextSize;
  }
};

/** 注册 / 注销舞台插槽。元素由 `useVideoPlayer` 持有，这里只交出容器。 */
const setStageElement = (element: Element | ComponentPublicInstance | null) => {
  if (element instanceof HTMLElement) {
    stageRootRef.value = element;
    releaseStage();
    unregisterStage = props.registerVideoStage(element, props.stagePriority);
    return;
  }
  releaseStage();
  stageRootRef.value = null;
};

const scrollerRef = ref<HTMLDivElement | null>(null);
useScrollRestore(scrollerRef);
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

let panelObserver: ResizeObserver | null = null;

onMounted(() => {
  const container = scrollerRef.value;
  measureSpacer();
  measureStageSurface();

  if (typeof ResizeObserver === 'undefined') {
    return;
  }

  // 舞台盒按面板实测尺寸 + 素材宽高比计算：窗口缩放 / 面板尺寸变化都要重算。
  if (panelRootRef.value) {
    panelObserver = new ResizeObserver(() => {
      measureStageSurface();
    });
    panelObserver.observe(panelRootRef.value);
  }

  if (!container) {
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

/**
 * KeepAlive 缓存（SearchView）里的舞台：视图片离场时子树会被搬进离屏容器，
 * 元素不能跟着进缓存 —— 注销插槽让 `<video>` 回到 Dock 或全屏面板，回来时再注册。
 */
onActivated(() => {
  if (!unregisterStage && stageRootRef.value) {
    unregisterStage = props.registerVideoStage(stageRootRef.value, props.stagePriority);
  }
});

onDeactivated(() => {
  releaseStage();
});

onBeforeUnmount(() => {
  surfaceObserver?.disconnect();
  surfaceObserver = null;
  panelObserver?.disconnect();
  panelObserver = null;
  cancelSurfaceRaf();
  rowElements.clear();
  // 稳定窗计时器由本组件拥有，卸载时自行收口（否则回调会对已卸载的容器动手）。
  resetManualScrollIntent();
  // 元素要在舞台被 Vue 摘掉之前搬走（函数 ref 的 null 回调也会走到这里，重复注销是安全的）。
  releaseStage();
});
</script>
