<template>
  <div :class="compact ? '' : 'border-t border-[var(--ok-shell-divider)] pt-[14px]'">
    <div class="grid grid-cols-[52px_1fr_52px] items-center gap-[10px] text-[var(--ok-text-secondary)]">
      <span class="text-sm">{{ currentPlayTimeLabel }}</span>
      <input
        class="w-full accent-[#4060ef]"
        type="range"
        min="0"
        :max="Math.max(1, duration)"
        step="0.01"
        :value="currentPlayTime"
        @input="emit('seek', $event)"
      />
      <span class="text-sm">{{ durationLabel }}</span>
    </div>

    <div class="mt-[10px] flex items-center justify-center gap-4">
      <!-- Playback rate control — left of previous -->
      <div ref="playbackRateControlRef" class="relative">
        <button
          class="min-w-[52px] cursor-pointer rounded-full border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-3 py-2 text-xs text-[var(--ok-control-text)] transition duration-150 hover:bg-[var(--ok-control-hover)]"
          @click="togglePlaybackRatePopover"
          @wheel.prevent="onPlaybackRateWheel"
        >
          {{ playbackRateDisplay }}
        </button>
        <div
          v-if="isPlaybackRatePopoverVisible"
          class="absolute bottom-[calc(100%+10px)] left-1/2 z-40 -translate-x-1/2 rounded-xl border border-[var(--ok-shell-border)] bg-[var(--ok-rebuild-card)] px-2 py-2 shadow-[0_10px_30px_rgba(8,5,18,0.38)]"
        >
          <div class="mb-1 text-center text-xs text-[var(--ok-text-primary)]">{{ playbackRateDisplay }}</div>
          <div class="relative h-28 w-8">
            <input
              class="absolute left-1/2 top-1/2 w-[110px] -translate-x-1/2 -translate-y-1/2 -rotate-90 accent-[#4060ef]"
              type="range"
              min="0.5"
              max="2.0"
              step="0.1"
              :value="playbackRate"
              @input="emit('playback-rate-input', $event)"
              @wheel.prevent="onPlaybackRateWheel"
            />
          </div>
        </div>
      </div>

      <!-- Previous -->
      <button
        class="flex h-[46px] w-[46px] cursor-pointer items-center justify-center rounded-full border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] transition duration-150 hover:bg-[var(--ok-control-hover)] disabled:cursor-not-allowed disabled:opacity-40"
        :disabled="!canPlayPrevious"
        @click="emit('previous')"
      >
        <SkipBack :size="20" />
      </button>

      <!-- Play / Pause -->
      <button
        class="flex h-[54px] w-[54px] cursor-pointer items-center justify-center rounded-full border-none bg-[linear-gradient(135deg,var(--colorCureidol),var(--colorCurekyunkyun))] text-white shadow-[0_12px_28px_rgba(237,45,122,0.34)]"
        @click="emit('toggle-play')"
      >
        <Pause v-if="isPlaying" :size="24" />
        <Play v-else :size="24" />
      </button>

      <!-- Next -->
      <button
        class="flex h-[46px] w-[46px] cursor-pointer items-center justify-center rounded-full border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] transition duration-150 hover:bg-[var(--ok-control-hover)] disabled:cursor-not-allowed disabled:opacity-40"
        :disabled="!canPlayNext"
        @click="emit('next')"
      >
        <SkipForward :size="20" />
      </button>

      <!-- Volume control -->
      <div ref="volumeControlRef" class="relative">
        <button
          class="flex h-[46px] w-[46px] cursor-pointer items-center justify-center rounded-full border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] transition duration-150 hover:bg-[var(--ok-control-hover)]"
          @click="toggleVolumePopover"
          @wheel.prevent="onVolumeWheel"
        >
          <VolumeX v-if="volume <= 0" :size="20" />
          <Volume1 v-else-if="volume < 0.5" :size="20" />
          <Volume2 v-else :size="20" />
        </button>
        <div
          v-if="isVolumePopoverVisible"
          class="absolute bottom-[calc(100%+10px)] left-1/2 z-40 -translate-x-1/2 rounded-xl border border-[var(--ok-shell-border)] bg-[var(--ok-rebuild-card)] px-2 py-2 shadow-[0_10px_30px_rgba(8,5,18,0.38)]"
        >
          <div class="mb-1 text-center text-xs text-[var(--ok-text-primary)]">{{ Math.round(volume * 100) }}%</div>
          <div class="relative h-28 w-8">
            <input
              class="absolute left-1/2 top-1/2 w-[110px] -translate-x-1/2 -translate-y-1/2 -rotate-90 accent-[#4060ef]"
              type="range"
              min="0"
              max="1"
              step="0.01"
              :value="volume"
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
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { Pause, Play, SkipBack, SkipForward, Volume1, Volume2, VolumeX } from 'lucide-vue-next';

interface Props {
  currentPlayTime: number;
  currentPlayTimeLabel: string;
  duration: number;
  durationLabel: string;
  canPlayPrevious: boolean;
  canPlayNext: boolean;
  isPlaying: boolean;
  playbackRateDisplay: string;
  playbackRate: number;
  volume: number;
  compact?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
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
  const newVolume = Math.min(1, Math.max(0, props.volume + delta));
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
