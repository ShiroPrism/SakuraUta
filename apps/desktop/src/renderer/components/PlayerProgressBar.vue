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
    aria-label="播放进度"
    :aria-valuemin="0"
    :aria-valuemax="Math.max(1, duration)"
    :aria-valuenow="currentPlayTime"
    :aria-valuetext="`${currentPlayTimeLabel} / ${durationLabel}`"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerleave="onPointerLeave"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
    @keydown="onKeyDown"
  >
    <div class="ok-progress__track">
      <div class="ok-progress__fill" :style="{ width: `${progressPercent}%` }"></div>
    </div>

    <!--
      圆点是**根节点的直接子元素**，不是条体的子元素。
      条体的高度会在 hover/拖动时变化，若圆点挂在条体内，它的位置就必然（哪怕在数学上刚好抵消）
      依赖一个每帧都在变的盒子；挂在根节点上则只依赖一个永不变化的静态盒子，位移来源被彻底切断。
    -->
    <div class="ok-progress__thumb" :style="{ left: `${progressPercent}%` }"></div>

    <!-- 悬浮时间提示：跟随指针横向移动，浮在播放条上方（aria-valuetext 已承载同一信息，故对 AT 隐藏） -->
    <Transition name="ok-progress-preview">
      <div
        v-if="previewLabel !== null"
        class="ok-progress__preview"
        :style="{ left: `${previewLeft}px` }"
        aria-hidden="true"
      >
        {{ previewLabel }}
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { formatTime } from '../utils/playbackTime.js';

interface Props {
  currentPlayTime: number;
  currentPlayTimeLabel: string;
  duration: number;
  durationLabel: string;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  seek: [event: Event];
}>();

// 命中区比可见进度条高得多（14px vs 2px）：2px 的指针目标太小，
// 而 14px 仍完全落在播放条内容区之上（封面按钮上沿在 y=18），不会抢走其它控件的点击。
const rootRef = ref<HTMLDivElement | null>(null);
// hover 态交给 CSS `:hover` 表达（纯表现层，不参与逻辑）；JS 只持有拖动标志，
// 保证「按住后指针移出条体」时条体不会缩回去。
const isDragging = ref(false);

// ── 悬浮时间提示 ──

const previewLeft = ref(0);
const previewLabel = ref<string | null>(null);

// 提示宽度随内容变化（`1:23` / `1:23:45`），取一个够用的保守值夹住左右两端，避免溢出窗口。
const PREVIEW_EDGE_MARGIN = 40;

const clearPreview = () => {
  previewLabel.value = null;
};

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
  const maxLeft = Math.max(rect.width - PREVIEW_EDGE_MARGIN, PREVIEW_EDGE_MARGIN);
  return {
    ratio,
    left: Math.min(Math.max(clientX - rect.left, PREVIEW_EDGE_MARGIN), maxLeft)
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

const updatePreview = (clientX: number) => {
  // 没有曲目就没有"坐标"可报，不显示空提示
  if (props.duration <= 0) {
    clearPreview();
    return;
  }
  const hit = resolvePointer(clientX);
  if (!hit) {
    return;
  }
  previewLeft.value = hit.left;
  previewLabel.value = formatTime(hit.ratio * props.duration);
};

const onPointerDown = (event: PointerEvent) => {
  if (event.button !== 0) {
    return;
  }
  isDragging.value = true;
  rootRef.value?.setPointerCapture?.(event.pointerId);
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
  // 拖到条体左右之外松手时不再有 pointerleave 可等，就地收起提示
  const root = rootRef.value;
  if (root) {
    const rect = root.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right) {
      clearPreview();
    }
  }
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

/*
  Thumb 锚在根节点的**静态轴线**上（top: 1px = 静息 2px 条体的中心），
  与条体当前高度完全无关 —— 静息 / hover / 拖动三态的 y 是同一个常量。
  垂直居中于该轴线，水平方向以进度百分比为 left。
  （条体上方是主内容区而非窗口边缘，所以圆点的上半不会被裁掉。）
*/
.ok-progress__thumb {
  position: absolute;
  top: var(--ok-bar-axis);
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

/* 悬浮时间提示：浮在播放条上沿之上（bottom: 14px 为命中区高度，再加 6px 间隙），跟随指针横向移动 */
.ok-progress__preview {
  position: absolute;
  bottom: 20px;
  transform: translateX(-50%);
  z-index: 3;
  padding: 3px 8px;
  border-radius: 6px;
  border: 1px solid var(--ok-border);
  background: var(--ok-surface-3);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.28);
  color: var(--ok-text-primary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  line-height: 1.4;
  white-space: nowrap;
  pointer-events: none;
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
  transform: translateX(-50%) translateY(4px);
}

@media (prefers-reduced-motion: reduce) {
  .ok-progress__track,
  .ok-progress__fill,
  .ok-progress__thumb {
    transition: none;
  }

  .ok-progress-preview-enter-active,
  .ok-progress-preview-leave-active {
    transition: none;
  }
}
</style>
