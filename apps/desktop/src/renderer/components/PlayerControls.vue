<template>
  <div class="ok-player-controls" :class="{ 'is-compact': compact }">
    <!-- Top row: 时间戳 + 进度条 -->
    <div class="ok-player-controls__progress-row">
      <span class="ok-player-controls__time">{{ currentPlayTimeLabel }}</span>
      <div
        ref="progressTrackRef"
        class="ok-player-controls__track"
        :class="{ 'is-hover': isProgressHover, 'is-dragging': isProgressDragging }"
        role="slider"
        tabindex="0"
        :aria-valuemin="0"
        :aria-valuemax="Math.max(1, duration)"
        :aria-valuenow="currentPlayTime"
        :aria-valuetext="currentPlayTimeLabel"
        @pointerenter="onProgressPointerEnter"
        @pointerleave="onProgressPointerLeave"
        @pointerdown="onProgressPointerDown"
        @pointermove="onProgressPointerMove"
        @pointerup="onProgressPointerUp"
        @pointercancel="onProgressPointerUp"
        @keydown="onProgressKeyDown"
      >
        <div class="ok-player-controls__track-fill" :style="{ width: `${progressPercent}%` }"></div>
        <div class="ok-player-controls__track-thumb" :style="{ left: `${progressPercent}%` }"></div>
      </div>
      <span class="ok-player-controls__time">{{ durationLabel }}</span>
    </div>

    <!-- Bottom row: 中部控件 -->
    <div class="ok-player-controls__buttons-row">
      <button class="ok-player-controls__icon-btn" type="button" aria-label="随机播放">
        <Shuffle :size="16" />
      </button>
      <button
        class="ok-player-controls__icon-btn"
        type="button"
        aria-label="上一首"
        :disabled="!canPlayPrevious"
        @click="emit('previous')"
      >
        <SkipBack :size="20" />
      </button>
      <button
        class="ok-player-controls__play-btn"
        type="button"
        :aria-label="isPlaying ? '暂停' : '播放'"
        @click="emit('toggle-play')"
      >
        <Pause v-if="isPlaying" :size="26" />
        <Play v-else :size="26" />
      </button>
      <button
        class="ok-player-controls__icon-btn"
        type="button"
        aria-label="下一首"
        :disabled="!canPlayNext"
        @click="emit('next')"
      >
        <SkipForward :size="20" />
      </button>
      <button class="ok-player-controls__icon-btn" type="button" aria-label="单曲循环">
        <Repeat :size="16" />
      </button>
      <span class="ok-player-controls__floating-time">{{ currentPlayTimeLabel }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { Pause, Play, Repeat, Shuffle, SkipBack, SkipForward } from 'lucide-vue-next';

interface Props {
  currentPlayTime: number;
  currentPlayTimeLabel: string;
  duration: number;
  durationLabel: string;
  canPlayPrevious: boolean;
  canPlayNext: boolean;
  isPlaying: boolean;
  playbackRateDisplay?: string;
  playbackRate?: number;
  volume: number;
  compact?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  playbackRateDisplay: '1.0x',
  playbackRate: 1,
  compact: false
});

const emit = defineEmits<{
  seek: [event: Event];
  previous: [];
  'toggle-play': [];
  next: [];
  'playback-rate-input': [event: Event];
  'volume-input': [event: Event];
  'playback-rate-change': [value: number];
  'volume-change': [value: number];
}>();

const progressTrackRef = ref<HTMLDivElement | null>(null);
const isProgressHover = ref(false);
const isProgressDragging = ref(false);

const progressPercent = computed(() => {
  const safeDuration = Math.max(1, props.duration);
  const ratio = Math.max(0, Math.min(1, props.currentPlayTime / safeDuration));
  return ratio * 100;
});

const onProgressPointerEnter = () => {
  isProgressHover.value = true;
};

const onProgressPointerLeave = () => {
  if (!isProgressDragging.value) {
    isProgressHover.value = false;
  }
};

const emitSeekAtClientX = (clientX: number) => {
  const track = progressTrackRef.value;
  if (!track) {
    return;
  }
  const rect = track.getBoundingClientRect();
  if (rect.width <= 0) {
    return;
  }
  const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  const nextTime = ratio * Math.max(1, props.duration);
  // Synthesize an event-like payload compatible with useAudioPlayer.onSeek
  emit('seek', { target: { value: nextTime } } as unknown as Event);
};

const onProgressPointerDown = (event: PointerEvent) => {
  if (event.button !== 0) {
    return;
  }
  isProgressDragging.value = true;
  progressTrackRef.value?.setPointerCapture?.(event.pointerId);
  emitSeekAtClientX(event.clientX);
};

const onProgressPointerMove = (event: PointerEvent) => {
  if (!isProgressDragging.value) {
    return;
  }
  emitSeekAtClientX(event.clientX);
};

const onProgressPointerUp = (event: PointerEvent) => {
  if (!isProgressDragging.value) {
    return;
  }
  isProgressDragging.value = false;
  isProgressHover.value = false;
  progressTrackRef.value?.releasePointerCapture?.(event.pointerId);
};

const onProgressKeyDown = (event: KeyboardEvent) => {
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
.ok-player-controls {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 100%;
  color: var(--ok-text-secondary);
  user-select: none;
}

.ok-player-controls.is-compact {
  padding-top: 0;
}

.ok-player-controls__progress-row {
  display: grid;
  grid-template-columns: 52px 1fr 52px;
  align-items: center;
  gap: 10px;
}

.ok-player-controls__time {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--ok-text-secondary);
  text-align: center;
}

.ok-player-controls__track {
  position: relative;
  height: 4px;
  border-radius: 9999px;
  background: var(--ok-control-bg);
  cursor: pointer;
  outline: none;
  transition: height 140ms ease;
  touch-action: none;
}

.ok-player-controls__track.is-hover,
.ok-player-controls__track.is-dragging,
.ok-player-controls__track:focus-visible {
  height: 6px;
}

.ok-player-controls__track-fill {
  position: absolute;
  left: 0;
  top: 0;
  height: 100%;
  width: 0;
  border-radius: inherit;
  background: linear-gradient(90deg, var(--colorCurewink), var(--colorCurekyunkyun));
  pointer-events: none;
}

.ok-player-controls__track-thumb {
  position: absolute;
  top: 50%;
  width: 12px;
  height: 12px;
  border-radius: 9999px;
  background: var(--colorCurewink);
  box-shadow: 0 0 0 2px color-mix(in oklab, var(--colorCurewink), transparent 60%);
  transform: translate(-50%, -50%);
  pointer-events: none;
  opacity: 0;
  transition:
    opacity 140ms ease,
    width 140ms ease,
    height 140ms ease;
}

.ok-player-controls__track.is-hover .ok-player-controls__track-thumb,
.ok-player-controls__track.is-dragging .ok-player-controls__track-thumb,
.ok-player-controls__track:focus-visible .ok-player-controls__track-thumb {
  opacity: 1;
}

.ok-player-controls__track.is-dragging .ok-player-controls__track-thumb {
  width: 14px;
  height: 14px;
}

.ok-player-controls__buttons-row {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 20px;
}

.ok-player-controls__icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 36px;
  width: 36px;
  border-radius: 9999px;
  border: 1px solid var(--ok-control-border);
  background: var(--ok-control-bg);
  color: var(--ok-control-text);
  cursor: pointer;
  transition:
    background-color 150ms ease,
    transform 100ms ease;
}

.ok-player-controls__icon-btn:hover:not(:disabled) {
  background: var(--ok-control-hover);
}

.ok-player-controls__icon-btn:active:not(:disabled) {
  transform: scale(0.94);
}

.ok-player-controls__icon-btn:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}

.ok-player-controls__play-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 54px;
  width: 54px;
  border-radius: 9999px;
  border: none;
  background: linear-gradient(135deg, var(--colorCureidol), var(--colorCurekyunkyun));
  color: #fff;
  cursor: pointer;
  box-shadow: 0 12px 28px rgba(237, 45, 122, 0.34);
  transition:
    transform 100ms ease,
    box-shadow 200ms ease;
}

.ok-player-controls__play-btn:hover {
  box-shadow: 0 16px 36px rgba(237, 45, 122, 0.42);
}

.ok-player-controls__play-btn:active {
  transform: scale(0.96);
}

.ok-player-controls__floating-time {
  margin-left: auto;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--ok-text-secondary);
  padding: 2px 8px;
  border-radius: 6px;
  background: color-mix(in oklab, var(--ok-control-bg), transparent 30%);
}

@media (prefers-reduced-motion: reduce) {
  .ok-player-controls__track,
  .ok-player-controls__track-thumb,
  .ok-player-controls__play-btn,
  .ok-player-controls__icon-btn {
    transition: none;
  }
}
</style>
