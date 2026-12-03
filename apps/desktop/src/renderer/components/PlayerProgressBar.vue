<template>
  <!--
    Full-bleed 顶部进度条：贴在底部播放条的最上沿，同时承担「顶边框」与「播放进度」两种职责。
    默认态刻意与 `--ok-border` 同色同高，视觉上就是原来那条顶边框；hover/拖动时才变粗、变亮并浮出 Thumb。
  -->
  <div
    ref="rootRef"
    class="ok-progress"
    :class="{ 'is-dragging': isDragging }"
    role="slider"
    tabindex="0"
    :aria-label="t('player.progress.sliderAria')"
    :aria-valuemin="0"
    :aria-valuemax="Math.max(1, duration)"
    :aria-valuenow="currentPlayTime"
    :aria-valuetext="`${currentPlayTimeLabel} / ${durationLabel}`"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerleave="onPointerLeave"
    @pointerup="onPointerUp"
    @pointercancel="onPointerCancel"
    @keydown="onKeyDown"
  >
    <div class="ok-progress__track">
      <div class="ok-progress__fill" :style="{ width: `${progressPercent}%` }"></div>
    </div>

    <div v-if="visibleMarkers.length > 0" class="ok-progress__markers" aria-hidden="true">
      <span
        v-for="marker in visibleMarkers"
        :key="marker.blockId"
        class="ok-progress__marker"
        :class="{
          'is-passed': marker.percent <= progressPercent,
          'is-snapped': snappedMarkerBlockId === marker.blockId
        }"
        :style="{ left: `${marker.percent}%` }"
        :data-segment-ordinal="marker.ordinal"
      ></span>
    </div>

    <!--
      圆点是**根节点的直接子元素**，不是条体的子元素。
      条体的高度会在 hover/拖动时变化，若圆点挂在条体内，它的位置就必然（哪怕在数学上刚好抵消）
      依赖一个每帧都在变的盒子；挂在根节点上则只依赖一个永不变化的静态盒子，位移来源被彻底切断。
    -->
    <div class="ok-progress__thumb" :style="{ left: `${progressPercent}%` }"></div>

    <!-- 悬浮/拖动提示：时间与当前媒体原文共用这一个气泡（aria-valuetext 仍是时间，故对 AT 隐藏） -->
    <Transition name="ok-progress-preview">
      <div
        v-if="previewLabel !== null"
        ref="previewRef"
        class="ok-progress__preview"
        :style="{ left: `${previewLeft}px` }"
        aria-hidden="true"
      >
        <div class="ok-progress__preview-head">
          <span class="ok-progress__preview-dot"></span>
          <span class="ok-progress__preview-time text-[var(--ok-text-secondary)]">{{ previewLabel }}</span>
          <span v-if="previewSegmentLabel !== null" class="ok-progress__preview-segment text-[var(--ok-brand-text)]">
            · {{ previewSegmentLabel }}
          </span>
        </div>
        <span v-if="previewText !== null" class="ok-progress__preview-text text-[var(--ok-text-primary)]">
          {{ previewText }}
        </span>
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { formatTime } from '../utils/playbackTime.js';
import { findDisplayLineTextAtOrBefore } from '../utils/lyricLines.js';
import {
  findNearestProgressMarkerWithinPx,
  findProgressSegmentAtTime,
  resolveVisibleProgressMarkers,
  type ProgressSegmentMarker
} from '../utils/grammarPanel.js';
import type { DisplayLyricLine } from '../types/lyrics.js';

interface Props {
  currentPlayTime: number;
  currentPlayTimeLabel: string;
  duration: number;
  durationLabel: string;
  /** 当前媒体的展示行：音频歌词或视频字幕，只供指针位置预览原文。 */
  previewLines: readonly DisplayLyricLine[];
  /** 段落解析分段坐标：仅本地音频具备 ready 分析时传入。 */
  segmentMarkers?: readonly ProgressSegmentMarker[];
}

const props = defineProps<Props>();

const { t } = useI18n();

const emit = defineEmits<{
  seek: [event: Event];
}>();

const MARKER_SNAP_RADIUS_PX = 6;

// 命中区比可见进度条高得多（14px vs 2px）：2px 的指针目标太小，
// 而 14px 仍完全落在播放条内容区之上（封面按钮上沿在 y=18），不会抢走其它控件的点击。
const rootRef = ref<HTMLDivElement | null>(null);
// hover 态交给 CSS `:hover` 表达（纯表现层，不参与逻辑）；JS 只持有拖动标志，
// 保证「按住后指针移出条体」时条体不会缩回去。
const isDragging = ref(false);

// ── 悬浮/拖动提示 ──

const previewLeft = ref(0);
const previewLabel = ref<string | null>(null);
const previewSegmentLabel = ref<string | null>(null);
const previewText = ref<string | null>(null);
const previewRatio = ref<number | null>(null);
const previewAnchorLeft = ref(0);
const snappedMarkerBlockId = ref<string | null>(null);
const previewRef = ref<HTMLDivElement | null>(null);

const visibleMarkers = computed(() => resolveVisibleProgressMarkers(props.segmentMarkers ?? [], props.duration));

// 气泡宽度随原文变化，左右边界必须按实际量得的宽度计算，不能再用固定中心留白。
const PREVIEW_EDGE_GAP = 16;
let previewLayoutScheduled = false;

const clearPreview = () => {
  previewLabel.value = null;
  previewSegmentLabel.value = null;
  previewText.value = null;
  previewRatio.value = null;
  previewAnchorLeft.value = 0;
  snappedMarkerBlockId.value = null;
};

const schedulePreviewLayout = () => {
  if (previewLayoutScheduled) {
    return;
  }
  previewLayoutScheduled = true;
  void nextTick(() => {
    previewLayoutScheduled = false;
    const root = rootRef.value;
    const bubble = previewRef.value;
    if (!root || !bubble || previewLabel.value === null) {
      return;
    }

    const rootWidth = root.getBoundingClientRect().width;
    const bubbleWidth = bubble.getBoundingClientRect().width;
    if (rootWidth <= 0 || bubbleWidth <= 0) {
      return;
    }

    // 超宽气泡（CSS 已封顶）没有可移动空间时固定在窗口中心，避免边界公式反相后溢出。
    const minLeft = Math.min(rootWidth / 2, bubbleWidth / 2 + PREVIEW_EDGE_GAP);
    const maxLeft = Math.max(rootWidth / 2, rootWidth - bubbleWidth / 2 - PREVIEW_EDGE_GAP);
    previewLeft.value = Math.min(Math.max(previewAnchorLeft.value, minLeft), maxLeft);
  });
};

const onViewportResize = () => {
  schedulePreviewLayout();
};

window.addEventListener('resize', onViewportResize);
onBeforeUnmount(() => {
  window.removeEventListener('resize', onViewportResize);
});

const progressPercent = computed(() => {
  // 无时长（未开始播放 / 元数据未就绪）时不给任何填充。
  // 这条线现在横贯整个窗口的顶边，残留的填充会被读成「正在播放」，比原来陷在播放条中间的小轨道危险得多。
  if (props.duration <= 0) {
    return 0;
  }
  const ratio = Math.max(0, Math.min(1, props.currentPlayTime / props.duration));
  return ratio * 100;
});

// 命中区与可见轨道等宽，直接用根节点量即可。一次换算同时供 seek 与时间提示使用。
const resolvePointer = (clientX: number) => {
  const root = rootRef.value;
  if (!root) {
    return null;
  }
  const rect = root.getBoundingClientRect();
  if (rect.width <= 0) {
    return null;
  }
  const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  return {
    ratio,
    left: clientX - rect.left,
    width: rect.width
  };
};

const emitSeekAtClientX = (clientX: number) => {
  const hit = resolvePointer(clientX);
  if (!hit) {
    return;
  }
  // 合成一个与 useAudioPlayer.onSeek 兼容的事件负载（它只读 event.target.value）
  emit('seek', { target: { value: hit.ratio * Math.max(1, props.duration) } } as unknown as Event);
};

const renderPreview = () => {
  // 没有曲目就没有"坐标"可报，不显示空提示
  const ratio = previewRatio.value;
  if (ratio === null) {
    return;
  }
  if (props.duration <= 0) {
    clearPreview();
    return;
  }
  const rootWidth = rootRef.value?.getBoundingClientRect().width ?? 0;
  const snapped =
    !isDragging.value && rootWidth > 0
      ? findNearestProgressMarkerWithinPx(
          visibleMarkers.value,
          previewAnchorLeft.value,
          rootWidth,
          MARKER_SNAP_RADIUS_PX
        )
      : null;
  snappedMarkerBlockId.value = snapped?.blockId ?? null;
  if (snapped) {
    previewAnchorLeft.value = (snapped.percent / 100) * rootWidth;
    previewLeft.value = previewAnchorLeft.value;
    previewLabel.value = formatTime(snapped.startSec);
    previewSegmentLabel.value = t('player.progress.segmentOrdinal', { ordinal: snapped.ordinal });
    previewText.value = findDisplayLineTextAtOrBefore(props.previewLines, snapped.startSec);
    schedulePreviewLayout();
    return;
  }
  const previewTime = ratio * props.duration;
  previewLabel.value = formatTime(previewTime);
  const segment = findProgressSegmentAtTime(props.segmentMarkers ?? [], previewTime);
  previewSegmentLabel.value = segment ? t('player.progress.segmentOrdinal', { ordinal: segment.ordinal }) : null;
  previewText.value = findDisplayLineTextAtOrBefore(props.previewLines, previewTime);
  schedulePreviewLayout();
};

const updatePreview = (clientX: number) => {
  if (props.duration <= 0) {
    clearPreview();
    return;
  }
  const hit = resolvePointer(clientX);
  if (!hit) {
    return;
  }
  previewRatio.value = hit.ratio;
  previewAnchorLeft.value = hit.left;
  previewLeft.value = hit.left;
  renderPreview();
};

const onPointerDown = (event: PointerEvent) => {
  if (event.button !== 0) {
    return;
  }
  const hit = resolvePointer(event.clientX);
  const snapped = hit
    ? findNearestProgressMarkerWithinPx(visibleMarkers.value, hit.left, hit.width, MARKER_SNAP_RADIUS_PX)
    : null;
  isDragging.value = true;
  rootRef.value?.setPointerCapture?.(event.pointerId);
  if (snapped && hit && props.duration > 0) {
    previewRatio.value = Math.max(0, Math.min(1, snapped.startSec / props.duration));
    previewAnchorLeft.value = (snapped.percent / 100) * hit.width;
    previewLeft.value = previewAnchorLeft.value;
    snappedMarkerBlockId.value = snapped.blockId;
    previewLabel.value = formatTime(snapped.startSec);
    previewSegmentLabel.value = t('player.progress.segmentOrdinal', { ordinal: snapped.ordinal });
    previewText.value = findDisplayLineTextAtOrBefore(props.previewLines, snapped.startSec);
    schedulePreviewLayout();
    emit('seek', { target: { value: snapped.startSec } } as unknown as Event);
    return;
  }
  updatePreview(event.clientX);
  emitSeekAtClientX(event.clientX);
};

const onPointerMove = (event: PointerEvent) => {
  updatePreview(event.clientX);
  if (isDragging.value) {
    emitSeekAtClientX(event.clientX);
  }
};

const onPointerLeave = () => {
  // 拖动中不收起：指针被捕获，可能只是短暂滑出条体
  if (!isDragging.value) {
    clearPreview();
  }
};

const onPointerUp = (event: PointerEvent) => {
  if (!isDragging.value) {
    return;
  }
  isDragging.value = false;
  rootRef.value?.releasePointerCapture?.(event.pointerId);
  // 结束拖动即收起提示；下一次 hover 移动会按新指针位置重新打开。
  clearPreview();
};

const onPointerCancel = (event: PointerEvent) => {
  const root = rootRef.value;
  if (root?.hasPointerCapture?.(event.pointerId)) {
    root.releasePointerCapture(event.pointerId);
  }
  isDragging.value = false;
  clearPreview();
};

const onKeyDown = (event: KeyboardEvent) => {
  const step = event.shiftKey ? 5 : 1;
  let nextTime = props.currentPlayTime;
  if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
    nextTime = Math.min(props.duration, nextTime + step);
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
    nextTime = Math.max(0, nextTime - step);
  } else if (event.key === 'Home') {
    nextTime = 0;
  } else if (event.key === 'End') {
    nextTime = Math.max(0, props.duration);
  } else {
    return;
  }
  event.preventDefault();
  emit('seek', { target: { value: nextTime } } as unknown as Event);
};

// 媒体切换或时长更新时，指针可能仍停在原地；用最后一个比例重新求值，避免残留上一媒体的文本。
watch([() => props.duration, () => props.previewLines], renderPreview);
watch(() => props.segmentMarkers, renderPreview);
</script>

<style scoped>
.ok-progress {
  /* 条体的中轴线：静息 2px 条体贴着根节点上沿，故轴线在其下方 1px。
     条体与圆点都以这条**静态**轴线为基准 —— 任何一侧的高度变化都传不到另一侧。 */
  --ok-bar-axis: 1px;

  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 14px;
  cursor: pointer;
  outline: none;
  touch-action: none;
  z-index: 2;
}

/*
  可见的「边框」本体：默认态与 --ok-border 完全一致。

  垂直定位用 **height + margin-top 这一对**（margin-top = -height/2），而不是 height + transform：
  - `height` 是主线程的布局属性，而长度型 `transform` 会被交给合成器插值 —— 两个线程各自的
    时钟/帧边界不同步，过渡期间两者「抵消」会失准。实测（8ms 采样、133 帧）旧写法的条体中心
    在过渡中会在 875.59 ~ 876.00 之间摆动（最大偏差 0.41px），肉眼看就是一条细线在轻微上下抖；
  - 换成 height + margin-top 后两者都在同一次布局里按同一个缓动进度求值，
    任意时刻严格满足 margin-top = -height/2，即「绕 1px 轴线对称」被精确保持。
*/
.ok-progress__track {
  position: absolute;
  top: var(--ok-bar-axis);
  left: 0;
  right: 0;
  height: 2px;
  margin-top: -1px;
  background: var(--ok-border);
  transition:
    height var(--ok-motion-base) var(--ok-ease),
    margin-top var(--ok-motion-base) var(--ok-ease),
    background-color var(--ok-motion-base) var(--ok-ease);
}

.ok-progress:hover .ok-progress__track,
.ok-progress.is-dragging .ok-progress__track,
.ok-progress:focus-visible .ok-progress__track {
  height: 5px;
  margin-top: -2.5px;
  background: var(--ok-border-strong);
}

.ok-progress.is-dragging .ok-progress__track {
  height: 7px;
  margin-top: -3.5px;
}

.ok-progress__fill {
  position: absolute;
  top: 0;
  left: 0;
  height: 100%;
  width: 0;
  /* 左端贴窗口左沿 → 不留圆角；右端为播放头，保留圆帽 */
  border-radius: 0 9999px 9999px 0;
  background: var(--ok-brand);
  pointer-events: none;
  box-shadow: 0 0 14px -1px transparent;
  transition:
    background-color var(--ok-motion-base) var(--ok-ease),
    box-shadow var(--ok-motion-base) var(--ok-ease);
}

.ok-progress:hover .ok-progress__fill,
.ok-progress.is-dragging .ok-progress__fill {
  background: var(--ok-brand-hover);
  box-shadow: 0 0 14px -1px var(--ok-progress-halo);
}

.ok-progress__markers {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 1;
}

.ok-progress__marker {
  position: absolute;
  top: var(--ok-bar-axis);
  width: 2px;
  height: 6px;
  border-radius: 9999px;
  transform: translate(-50%, -50%);
  background: var(--ok-text-muted);
  box-shadow: 0 0 0 1px var(--ok-surface-2);
  opacity: 0.85;
  transition:
    width var(--ok-motion-quick) var(--ok-ease),
    height var(--ok-motion-quick) var(--ok-ease),
    background-color var(--ok-motion-quick) var(--ok-ease),
    opacity var(--ok-motion-quick) var(--ok-ease);
}

.ok-progress__marker.is-passed {
  background: var(--ok-brand-foreground);
  opacity: 0.9;
}

.ok-progress:hover .ok-progress__marker,
.ok-progress.is-dragging .ok-progress__marker,
.ok-progress:focus-visible .ok-progress__marker {
  width: 3px;
  height: 9px;
  opacity: 1;
  background: var(--ok-text-secondary);
}

.ok-progress:hover .ok-progress__marker.is-passed,
.ok-progress.is-dragging .ok-progress__marker.is-passed,
.ok-progress:focus-visible .ok-progress__marker.is-passed {
  background: var(--ok-brand-foreground);
}

.ok-progress__marker.is-snapped,
.ok-progress:hover .ok-progress__marker.is-snapped,
.ok-progress:focus-visible .ok-progress__marker.is-snapped {
  width: 4px;
  height: 11px;
  background: var(--ok-brand);
  opacity: 1;
}

/*
  Thumb 锚在根节点的**静态轴线**上（top: 1px = 静息 2px 条体的中心），
  与条体当前高度完全无关 —— 静息 / hover / 拖动三态的 y 是同一个常量。
  垂直居中于该轴线，水平方向以进度百分比为 left。
  （条体上方是主内容区而非窗口边缘，所以圆点的上半不会被裁掉。）
*/
.ok-progress__thumb {
  position: absolute;
  top: var(--ok-bar-axis);
  z-index: 2;
  width: 12px;
  height: 12px;
  border-radius: 9999px;
  background: var(--ok-brand);
  transform: translate(-50%, -50%);
  pointer-events: none;
  opacity: 0;
  transition:
    opacity var(--ok-motion-quick) var(--ok-ease),
    width var(--ok-motion-base) var(--ok-ease),
    height var(--ok-motion-base) var(--ok-ease),
    background-color var(--ok-motion-quick) var(--ok-ease);
}

.ok-progress:hover .ok-progress__thumb,
.ok-progress.is-dragging .ok-progress__thumb,
.ok-progress:focus-visible .ok-progress__thumb {
  opacity: 1;
}

/*
  键盘焦点指示刻意落在「播放头」而不是条体上：
  条体横贯整个窗口且贴着上沿，无论把描边画在条上还是条下，都会退化成一条贯穿全屏的横线，
  看起来像渲染毛刺；带边界的圆点才是能读懂的焦点环。
  （role="slider" 会被 Chrome 判为键盘可操作元素，鼠标拖完也会保持 :focus-visible，
   所以这里同时是「刚拖过的播放头」的落点。）
*/
.ok-progress:focus-visible .ok-progress__thumb {
  outline: 2px solid var(--ok-brand);
  outline-offset: 2px;
}

.ok-progress.is-dragging .ok-progress__thumb {
  width: 14px;
  height: 14px;
  background: var(--ok-brand-active);
}

/*
  悬浮/拖动提示：一张紧凑的章节标记，而不是第二个歌词面板。
  用 surface-2 + 强边框从底栏的 surface-2 背景里分离；品牌只落在指针圆点这一处，
  时间降为标签、歌词承担唯一主阅读层级。原 Time Hint 阴影保留，避免引入第二种浮层语言。
*/
.ok-progress__preview {
  position: absolute;
  bottom: 20px;
  transform: translateX(-50%);
  z-index: 3;
  box-sizing: border-box;
  width: max-content;
  max-width: min(420px, calc(100vw - 32px));
  padding: 8px 12px 9px;
  border-radius: 8px;
  border: 1px solid var(--ok-border-strong);
  background: var(--ok-surface-2);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.28);
  color: var(--ok-text-primary);
  text-align: left;
  pointer-events: none;
}

.ok-progress__preview-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.ok-progress__preview-dot {
  width: 5px;
  height: 5px;
  flex-shrink: 0;
  border-radius: 9999px;
  background: var(--ok-brand);
}

.ok-progress__preview-time {
  flex-shrink: 0;
  font-size: 11px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  line-height: 1.4;
  letter-spacing: 0.01em;
  white-space: nowrap;
}

.ok-progress__preview-segment {
  flex-shrink: 0;
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1.4;
  white-space: nowrap;
}

.ok-progress__preview-text {
  display: -webkit-box;
  margin-top: 3px;
  overflow: hidden;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.5;
  overflow-wrap: anywhere;
  white-space: normal;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.ok-progress-preview-enter-active,
.ok-progress-preview-leave-active {
  transition:
    opacity var(--ok-motion-quick) var(--ok-ease),
    transform var(--ok-motion-quick) var(--ok-ease);
}

.ok-progress-preview-enter-from,
.ok-progress-preview-leave-to {
  opacity: 0;
  transform: translateX(-50%) translateY(3px);
}

@media (prefers-reduced-motion: reduce) {
  .ok-progress__track,
  .ok-progress__fill,
  .ok-progress__marker,
  .ok-progress__thumb {
    transition: none;
  }

  .ok-progress-preview-enter-active,
  .ok-progress-preview-leave-active {
    transition: none;
  }
}
</style>
