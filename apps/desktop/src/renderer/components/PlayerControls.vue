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

    <!-- Bottom row: 中部控件（倍速 | 随机 | 上一首 | 播放 | 下一首 | 单曲循环 | 音量） -->
    <div class="ok-player-controls__buttons-row">
      <!-- Playback rate control — button row left end -->
      <div ref="playbackRateControlRef" class="ok-player-controls__anchored">
        <button
          class="ok-player-controls__rate-btn"
          :class="{ 'is-open': isPlaybackRatePopoverVisible }"
          type="button"
          aria-label="播放倍速"
          :aria-expanded="isPlaybackRatePopoverVisible"
          @click="togglePlaybackRatePopover"
          @wheel.prevent="onPlaybackRateWheel"
        >
          {{ playbackRateDisplay }}
        </button>
        <div v-if="isPlaybackRatePopoverVisible" class="ok-player-controls__popover">
          <div class="ok-player-controls__popover-value">{{ playbackRateDisplay }}</div>
          <div class="ok-player-controls__popover-slider">
            <input
              class="ok-player-controls__range"
              type="range"
              min="0.5"
              max="2.0"
              step="0.1"
              :value="playbackRate"
              aria-label="播放倍速滑杆"
              @input="emit('playback-rate-input', $event)"
              @wheel.prevent="onPlaybackRateWheel"
            />
          </div>
        </div>
      </div>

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

      <!-- Volume control — button row right end -->
      <div ref="volumeControlRef" class="ok-player-controls__anchored">
        <button
          class="ok-player-controls__icon-btn"
          :class="{ 'is-open': isVolumePopoverVisible }"
          type="button"
          aria-label="音量"
          :aria-expanded="isVolumePopoverVisible"
          @click="toggleVolumePopover"
          @wheel.prevent="onVolumeWheel"
        >
          <VolumeX v-if="volume <= 0" :size="18" />
          <Volume1 v-else-if="volume < 0.5" :size="18" />
          <Volume2 v-else :size="18" />
        </button>
        <div v-if="isVolumePopoverVisible" class="ok-player-controls__popover">
          <div class="ok-player-controls__popover-value">{{ Math.round(volume * 100) }}%</div>
          <div class="ok-player-controls__popover-slider">
            <input
              class="ok-player-controls__range"
              type="range"
              min="0"
              max="1"
              step="0.01"
              :value="volume"
              aria-label="音量滑杆"
              @input="emit('volume-input', $event)"
              @wheel.prevent="onVolumeWheel"
            />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { Pause, Play, Repeat, Shuffle, SkipBack, SkipForward, Volume1, Volume2, VolumeX } from 'lucide-vue-next';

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

// ── Playback rate / volume popovers ──

const isVolumePopoverVisible = ref(false);
const isPlaybackRatePopoverVisible = ref(false);
const volumeControlRef = ref<HTMLElement | null>(null);
const playbackRateControlRef = ref<HTMLElement | null>(null);

const closePopovers = () => {
  isVolumePopoverVisible.value = false;
  isPlaybackRatePopoverVisible.value = false;
};

const onGlobalPointerDown = (event: PointerEvent) => {
  const target = event.target;
  if (!(target instanceof Node)) {
    closePopovers();
    return;
  }

  const volumeControlElement = volumeControlRef.value;
  if (isVolumePopoverVisible.value && (!volumeControlElement || !volumeControlElement.contains(target))) {
    isVolumePopoverVisible.value = false;
  }

  const playbackRateControlElement = playbackRateControlRef.value;
  if (
    isPlaybackRatePopoverVisible.value &&
    (!playbackRateControlElement || !playbackRateControlElement.contains(target))
  ) {
    isPlaybackRatePopoverVisible.value = false;
  }
};

// One Escape closes every open popover at once (no layered arbitration).
const onGlobalKeyDown = (event: KeyboardEvent) => {
  if (event.key === 'Escape') {
    closePopovers();
  }
};

const toggleVolumePopover = () => {
  isVolumePopoverVisible.value = !isVolumePopoverVisible.value;
  if (isVolumePopoverVisible.value) {
    isPlaybackRatePopoverVisible.value = false;
  }
};

const togglePlaybackRatePopover = () => {
  isPlaybackRatePopoverVisible.value = !isPlaybackRatePopoverVisible.value;
  if (isPlaybackRatePopoverVisible.value) {
    isVolumePopoverVisible.value = false;
  }
};

const onVolumeWheel = (event: WheelEvent) => {
  const delta = event.deltaY < 0 ? 0.05 : -0.05;
  const newVolume = Math.min(1, Math.max(0, Math.round((props.volume + delta) * 100) / 100));
  emit('volume-change', newVolume);
};

const onPlaybackRateWheel = (event: WheelEvent) => {
  const delta = event.deltaY < 0 ? 0.1 : -0.1;
  const newRate = Math.min(2.0, Math.max(0.5, Math.round((props.playbackRate + delta) * 10) / 10));
  emit('playback-rate-change', newRate);
};

onMounted(() => {
  document.addEventListener('pointerdown', onGlobalPointerDown);
  document.addEventListener('keydown', onGlobalKeyDown);
});

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onGlobalPointerDown);
  document.removeEventListener('keydown', onGlobalKeyDown);
});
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
  background: var(--ok-surface-3);
  cursor: pointer;
  outline: none;
  transition: height var(--ok-motion-quick) var(--ok-ease);
  touch-action: none;
}

.ok-player-controls__track.is-hover,
.ok-player-controls__track.is-dragging,
.ok-player-controls__track:focus-visible {
  height: 6px;
}

.ok-player-controls__track:focus-visible {
  outline: 2px solid var(--ok-brand);
  outline-offset: 3px;
}

.ok-player-controls__track-fill {
  position: absolute;
  left: 0;
  top: 0;
  height: 100%;
  width: 0;
  border-radius: inherit;
  background: var(--ok-brand);
  pointer-events: none;
}

.ok-player-controls__track-thumb {
  position: absolute;
  top: 50%;
  width: 12px;
  height: 12px;
  border-radius: 9999px;
  background: var(--ok-brand);
  transform: translate(-50%, -50%);
  pointer-events: none;
  opacity: 0;
  transition:
    opacity var(--ok-motion-quick) var(--ok-ease),
    width var(--ok-motion-quick) var(--ok-ease),
    height var(--ok-motion-quick) var(--ok-ease);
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
  gap: 12px;
}

.ok-player-controls__anchored {
  position: relative;
}

.ok-player-controls__icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 36px;
  width: 36px;
  border-radius: 9999px;
  border: none;
  background: transparent;
  color: var(--ok-text-secondary);
  cursor: pointer;
  transition:
    background-color var(--ok-motion-quick) var(--ok-ease),
    color var(--ok-motion-quick) var(--ok-ease),
    transform var(--ok-motion-quick) var(--ok-ease);
}

.ok-player-controls__icon-btn:hover:not(:disabled):not(.is-open) {
  background: var(--ok-surface-3);
  color: var(--ok-text-primary);
}

.ok-player-controls__icon-btn.is-open {
  background: var(--ok-brand-subtle);
  color: var(--ok-brand-text);
}

/* Toggled-on state hook (e.g. shuffle/repeat once wired): brand icon only. */
.ok-player-controls__icon-btn.is-active {
  color: var(--ok-brand-text);
}

.ok-player-controls__icon-btn:active:not(:disabled) {
  background: var(--ok-surface-active);
  transform: scale(0.94);
}

.ok-player-controls__icon-btn:focus-visible {
  outline: 2px solid var(--ok-brand);
  outline-offset: 2px;
}

.ok-player-controls__icon-btn:disabled {
  color: var(--ok-text-disabled);
  cursor: not-allowed;
}

.ok-player-controls__rate-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 52px;
  height: 36px;
  padding: 0 12px;
  border-radius: 9999px;
  border: 1px solid var(--ok-border);
  background: transparent;
  color: var(--ok-text-secondary);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  transition:
    background-color var(--ok-motion-quick) var(--ok-ease),
    border-color var(--ok-motion-quick) var(--ok-ease),
    color var(--ok-motion-quick) var(--ok-ease);
}

.ok-player-controls__rate-btn:hover {
  background: var(--ok-surface-3);
  color: var(--ok-text-primary);
}

.ok-player-controls__rate-btn.is-open {
  background: var(--ok-brand-subtle);
  border-color: var(--ok-brand-text);
  color: var(--ok-brand-text);
}

.ok-player-controls__rate-btn:active {
  background: var(--ok-surface-active);
}

.ok-player-controls__rate-btn:focus-visible {
  outline: 2px solid var(--ok-brand);
  outline-offset: 2px;
}

.ok-player-controls__play-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 54px;
  width: 54px;
  border-radius: 9999px;
  border: none;
  background: var(--ok-brand);
  color: var(--ok-brand-foreground);
  cursor: pointer;
  transition:
    background-color var(--ok-motion-quick) var(--ok-ease),
    transform var(--ok-motion-quick) var(--ok-ease);
}

.ok-player-controls__play-btn:hover:not(:disabled) {
  background: var(--ok-brand-hover);
}

.ok-player-controls__play-btn:active:not(:disabled) {
  background: var(--ok-brand-active);
  transform: scale(0.96);
}

.ok-player-controls__play-btn:focus-visible {
  outline: 2px solid var(--ok-brand);
  outline-offset: 3px;
}

.ok-player-controls__play-btn:disabled {
  background: var(--ok-surface-3);
  color: var(--ok-text-disabled);
  cursor: not-allowed;
}

.ok-player-controls__popover {
  position: absolute;
  bottom: calc(100% + 10px);
  left: 50%;
  transform: translateX(-50%);
  z-index: 40;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 10px 8px;
  border-radius: 10px;
  border: 1px solid var(--ok-border);
  background: var(--ok-surface-2);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
}

.ok-player-controls__popover-value {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--ok-text-primary);
}

.ok-player-controls__popover-slider {
  position: relative;
  height: 112px;
  width: 32px;
}

.ok-player-controls__range {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 110px;
  transform: translate(-50%, -50%) rotate(-90deg);
  accent-color: var(--ok-brand);
  cursor: pointer;
}

@media (prefers-reduced-motion: reduce) {
  .ok-player-controls__track,
  .ok-player-controls__track-thumb,
  .ok-player-controls__play-btn,
  .ok-player-controls__icon-btn,
  .ok-player-controls__rate-btn {
    transition: none;
  }
}
</style>
