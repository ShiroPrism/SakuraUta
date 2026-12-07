<template>
  <div class="ok-player-controls">
    <!-- 播放倍速 —— 左侧。按钮常驻；其上方浮层随悬浮/聚焦出现 -->
    <div
      ref="playbackRateControlRef"
      class="ok-player-controls__anchored"
      @pointerenter="isPlaybackRateHovered = true"
      @pointerleave="isPlaybackRateHovered = false"
      @focusin="isPlaybackRateFocused = true"
      @focusout="onPlaybackRateFocusOut"
      @wheel.prevent="onPlaybackRateWheel"
    >
      <button
        class="ok-player-controls__rate-btn"
        :class="{ 'is-open': isPlaybackRatePopoverVisible }"
        type="button"
        :aria-label="t('player.controls.playbackRateAria')"
        :aria-expanded="isPlaybackRatePopoverVisible"
        @mousedown.prevent
        @click="togglePlaybackRate"
      >
        {{ playbackRateDisplay }}
      </button>
      <Transition name="ok-popover">
        <div v-if="isPlaybackRatePopoverVisible" class="ok-player-controls__popover">
          <div class="ok-player-controls__popover-card">
            <div class="ok-player-controls__popover-value">{{ playbackRateDisplay }}</div>
            <div class="ok-player-controls__popover-slider">
              <input
                class="ok-player-controls__range"
                type="range"
                min="0.5"
                max="2.0"
                step="0.1"
                :value="playbackRate"
                :aria-label="t('player.controls.playbackRateSliderAria')"
                @input="emit('playback-rate-input', $event)"
              />
            </div>
          </div>
        </div>
      </Transition>
    </div>

    <!-- 已播放时长：分列传送带两侧，与顶部进度条的读数方向一致 -->
    <span class="ok-player-controls__time is-elapsed">{{ currentPlayTimeLabel }}</span>

    <div class="ok-player-controls__transport">
      <button
        class="ok-player-controls__icon-btn"
        type="button"
        :aria-label="queueMode === 'hits' ? t('player.controls.prevLine') : t('player.controls.prevTrack')"
        :title="queueMode === 'hits' ? t('player.controls.prevLine') : t('player.controls.prevTrack')"
        :disabled="!canPlayPrevious"
        @click="emit('previous')"
      >
        <SkipBack :size="20" />
      </button>
      <button
        class="ok-player-controls__play-btn"
        type="button"
        :aria-label="
          isLoading ? t('player.controls.loading') : isPlaying ? t('player.controls.pause') : t('player.controls.play')
        "
        :title="isLoading ? t('player.controls.loading') : undefined"
        :aria-busy="isLoading"
        @click="emit('toggle-play')"
      >
        <Loader2 v-if="isLoading" class="ok-player-controls__spinner" :size="24" />
        <Pause v-else-if="isPlaying" :size="26" />
        <Play v-else :size="26" />
      </button>
      <button
        class="ok-player-controls__icon-btn"
        type="button"
        :aria-label="queueMode === 'hits' ? t('player.controls.nextLine') : t('player.controls.nextTrack')"
        :title="queueMode === 'hits' ? t('player.controls.nextLine') : t('player.controls.nextTrack')"
        :disabled="!canPlayNext"
        @click="emit('next')"
      >
        <SkipForward :size="20" />
      </button>
    </div>

    <!-- 总时长 -->
    <span class="ok-player-controls__time is-duration">{{ durationLabel }}</span>

    <!-- 音量 —— 右侧。按钮常驻；其上方浮层随悬浮/聚焦出现 -->
    <div
      ref="volumeControlRef"
      class="ok-player-controls__anchored"
      @pointerenter="isVolumeHovered = true"
      @pointerleave="isVolumeHovered = false"
      @focusin="isVolumeFocused = true"
      @focusout="onVolumeFocusOut"
      @wheel.prevent="onVolumeWheel"
    >
      <button
        class="ok-player-controls__icon-btn"
        :class="{ 'is-open': isVolumePopoverVisible }"
        type="button"
        :aria-label="volume <= 0 ? t('player.controls.unmute') : t('player.controls.mute')"
        :title="volume <= 0 ? t('player.controls.unmute') : t('player.controls.mute')"
        @mousedown.prevent
        @click="toggleMute"
      >
        <VolumeX v-if="volume <= 0" :size="18" />
        <Volume1 v-else-if="volume < 0.5" :size="18" />
        <Volume2 v-else :size="18" />
      </button>
      <Transition name="ok-popover">
        <div v-if="isVolumePopoverVisible" class="ok-player-controls__popover">
          <div class="ok-player-controls__popover-card">
            <div class="ok-player-controls__popover-value">{{ Math.round(volume * 100) }}%</div>
            <div class="ok-player-controls__popover-slider">
              <input
                class="ok-player-controls__range"
                type="range"
                min="0"
                max="1"
                step="0.01"
                :value="volume"
                :aria-label="t('player.controls.volumeSliderAria')"
                @input="emit('volume-input', $event)"
              />
            </div>
          </div>
        </div>
      </Transition>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { Loader2, Pause, Play, SkipBack, SkipForward, Volume1, Volume2, VolumeX } from '@lucide/vue';
import type { PlaybackQueueMode } from '@shared/types/playbackQueue.js';

interface Props {
  currentPlayTimeLabel: string;
  durationLabel: string;
  canPlayPrevious: boolean;
  canPlayNext: boolean;
  isPlaying: boolean;
  isLoading?: boolean;
  playbackRateDisplay?: string;
  playbackRate?: number;
  volume: number;
  queueMode?: PlaybackQueueMode;
}

const props = withDefaults(defineProps<Props>(), {
  isLoading: false,
  playbackRateDisplay: '1.0x',
  playbackRate: 1,
  queueMode: 'tracks'
});

const { t } = useI18n();

const emit = defineEmits<{
  previous: [];
  'toggle-play': [];
  next: [];
  'playback-rate-input': [event: Event];
  'volume-input': [event: Event];
  'playback-rate-change': [value: number];
  'volume-change': [value: number];
}>();

// ── 倍速 / 音量浮层 ──
//
// 触发器（图标按钮）**常驻可见**；上方那块可滚轮调节的浮层随「悬浮到该区域」出现。
// 两种开启来源：指针（鼠标用户）与键盘焦点（Tab 到按钮即展开，再 Tab 进滑杆）。
// 浮层是悬浮区的 DOM 子元素，所以指针从按钮移进浮层时不会 leave —— 配合 Popover 的透明桥接层，
// 「按钮 → 浮层」是一条连续的命中路径，不会中途闪掉。
//
// 触发器上的 `@mousedown.prevent`：不让鼠标点击把焦点留给自己。否则点一下就 focus，
// 浮层会被焦点钉住、鼠标移开也不收（键盘焦点仍可正常进入，只是不经由鼠标）。
const isVolumeHovered = ref(false);
const isVolumeFocused = ref(false);
const isPlaybackRateHovered = ref(false);
const isPlaybackRateFocused = ref(false);

const isVolumePopoverVisible = computed(() => isVolumeHovered.value || isVolumeFocused.value);
const isPlaybackRatePopoverVisible = computed(() => isPlaybackRateHovered.value || isPlaybackRateFocused.value);

/**
 * 音量图标点击 = 静音 / 取消静音。
 *
 * 静音前的非零音量要记住（滑杆 / 滚轮降到 0 也算），取消静音时回到它；
 * 从未有过非零音量时给一个 80% 的合理默认。音量仍是全局唯一主控（ADR-0031），
 * 这里只发 `volume-change`，不另存第二份状态。
 */
const lastNonZeroVolume = ref(props.volume > 0 ? props.volume : 0.8);
watch(
  () => props.volume,
  (value) => {
    if (value > 0) {
      lastNonZeroVolume.value = value;
    }
  }
);

const toggleMute = () => {
  emit('volume-change', props.volume > 0 ? 0 : lastNonZeroVolume.value);
};

/**
 * 倍速按钮点击 = 恢复 1.0x / 切回上次调整过的非 1.0x 倍速。
 *
 * 从未调整过非 1.0x 倍速时点击保持 1.0x 不变；
 * 倍速仍是全局唯一主控，这里只发 `playback-rate-change`，不另存第二份状态。
 */
const isNonDefaultPlaybackRate = (value: number) => Math.abs(value - 1) > 1e-6;
const lastNonDefaultPlaybackRate = ref<number | null>(
  isNonDefaultPlaybackRate(props.playbackRate) ? props.playbackRate : null
);
watch(
  () => props.playbackRate,
  (value) => {
    if (isNonDefaultPlaybackRate(value)) {
      lastNonDefaultPlaybackRate.value = value;
    }
  }
);

const togglePlaybackRate = () => {
  if (isNonDefaultPlaybackRate(props.playbackRate)) {
    emit('playback-rate-change', 1);
    return;
  }
  if (lastNonDefaultPlaybackRate.value !== null) {
    emit('playback-rate-change', lastNonDefaultPlaybackRate.value);
  }
};

const volumeControlRef = ref<HTMLElement | null>(null);
const playbackRateControlRef = ref<HTMLElement | null>(null);

const containsNode = (root: HTMLElement | null, node: EventTarget | null) =>
  root !== null && node instanceof Node && root.contains(node);

// 焦点在同一悬浮区内平移（按钮 → 滑杆）不算离开，否则浮层会在两次 Tab 之间被卸载。
const onPlaybackRateFocusOut = (event: FocusEvent) => {
  if (containsNode(playbackRateControlRef.value, event.relatedTarget)) {
    return;
  }
  isPlaybackRateFocused.value = false;
};

const onVolumeFocusOut = (event: FocusEvent) => {
  if (containsNode(volumeControlRef.value, event.relatedTarget)) {
    return;
  }
  isVolumeFocused.value = false;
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

// Escape 是键盘用户的收尾动作：让焦点离开悬浮区，浮层随之收起（指针若还停在那里则维持展开）。
const onGlobalKeyDown = (event: KeyboardEvent) => {
  if (event.key !== 'Escape') {
    return;
  }
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) {
    return;
  }
  if (containsNode(playbackRateControlRef.value, active) || containsNode(volumeControlRef.value, active)) {
    active.blur();
  }
};

onMounted(() => {
  document.addEventListener('keydown', onGlobalKeyDown);
});

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onGlobalKeyDown);
});
</script>

<style scoped>
.ok-player-controls {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 14px;
  width: 100%;
  color: var(--ok-text-secondary);
  user-select: none;
}

.ok-player-controls__transport {
  display: flex;
  align-items: center;
  gap: 12px;
}

/* 等宽 + tabular-nums：秒数跳动时传送带不会左右漂移 */
.ok-player-controls__time {
  min-width: 44px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  text-align: center;
  color: var(--ok-text-muted);
}

.ok-player-controls__time.is-elapsed {
  color: var(--ok-text-secondary);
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

/* Toggled-on state hook: brand icon only. */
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

/*
  浮层外壳是**透明桥接层**：底边贴住按钮上沿（bottom: 100%），再用 padding-bottom 造出 10px 视觉间隙。
  间隙必须落在浮层自己的盒子里，否则指针从按钮走向浮层时会先离开悬浮区，
  浮层会在到达之前就收起 —— 表现为"一往上移就闪掉、够不到滑杆"。
*/
.ok-player-controls__popover {
  position: absolute;
  bottom: 100%;
  left: 50%;
  transform: translateX(-50%);
  z-index: 40;
  padding-bottom: 10px;
}

.ok-player-controls__popover-card {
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

.ok-popover-enter-active,
.ok-popover-leave-active {
  transition:
    opacity var(--ok-motion-quick) var(--ok-ease),
    transform var(--ok-motion-quick) var(--ok-ease);
}

.ok-popover-enter-from,
.ok-popover-leave-to {
  opacity: 0;
  transform: translateX(-50%) translateY(4px);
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

.ok-player-controls__spinner {
  animation: ok-player-controls-spin 0.9s linear infinite;
}

@keyframes ok-player-controls-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .ok-player-controls__spinner {
    animation: none;
  }

  .ok-player-controls__play-btn,
  .ok-player-controls__icon-btn,
  .ok-player-controls__rate-btn {
    transition: none;
  }

  .ok-popover-enter-active,
  .ok-popover-leave-active {
    transition: none;
  }
}
</style>
