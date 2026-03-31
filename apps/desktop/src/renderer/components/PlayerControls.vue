<template>
  <div class="border-t border-white/15 pt-[14px]">
    <div class="grid grid-cols-[52px_1fr_52px] items-center gap-[10px] text-[rgba(220,231,255,0.76)]">
      <span class="text-sm">{{ currentPlayTimeLabel }}</span>
      <input
        class="w-full accent-amber-400"
        type="range"
        min="0"
        :max="Math.max(1, duration)"
        step="0.01"
        :value="currentPlayTime"
        @input="emit('seek', $event)"
      />
      <span class="text-sm">{{ durationLabel }}</span>
    </div>

    <div class="mt-[10px] flex items-center justify-center gap-5">
      <button
        class="h-[46px] w-[46px] cursor-pointer rounded-full border border-[rgba(255,255,255,0.22)] bg-[rgba(255,255,255,0.1)] text-xl text-[rgba(233,241,255,0.9)] transition duration-150 disabled:cursor-not-allowed disabled:opacity-40"
        :disabled="!canPlayPrevious"
        @click="emit('previous')"
      >
        ⏮
      </button>
      <button
        class="h-[54px] w-[54px] cursor-pointer rounded-full border-none bg-amber-400 text-2xl shadow-[0_10px_24px_rgba(251,191,36,0.35)]"
        @click="emit('toggle-play')"
      >
        {{ isPlaying ? '⏸' : '▶' }}
      </button>
      <button
        class="h-[46px] w-[46px] cursor-pointer rounded-full border border-[rgba(255,255,255,0.22)] bg-[rgba(255,255,255,0.1)] text-xl text-[rgba(233,241,255,0.9)] transition duration-150 disabled:cursor-not-allowed disabled:opacity-40"
        :disabled="!canPlayNext"
        @click="emit('next')"
      >
        ⏭
      </button>
      <div class="ml-2 flex items-end gap-3 text-[rgba(220,231,255,0.86)]">
        <div ref="playbackRateControlRef" class="relative">
          <button
            class="min-w-[58px] cursor-pointer rounded-full border border-[rgba(255,255,255,0.22)] bg-[rgba(255,255,255,0.1)] px-3 py-2 text-xs text-[rgba(233,241,255,0.9)] transition duration-150"
            @click="togglePlaybackRatePopover"
          >
            {{ playbackRateDisplay }}
          </button>
          <div
            v-if="isPlaybackRatePopoverVisible"
            class="absolute bottom-[calc(100%+10px)] left-1/2 z-40 -translate-x-1/2 rounded-xl border border-white/20 bg-[rgba(24,28,44,0.96)] px-2 py-2 shadow-[0_10px_30px_rgba(0,0,0,0.35)]"
          >
            <div class="mb-1 text-center text-xs text-[rgba(228,236,255,0.95)]">{{ playbackRateDisplay }}</div>
            <div class="relative h-28 w-8">
              <input
                class="absolute left-1/2 top-1/2 w-[110px] -translate-x-1/2 -translate-y-1/2 -rotate-90 accent-amber-400"
                type="range"
                min="0.5"
                max="1.5"
                step="0.1"
                :value="playbackRate"
                @input="emit('playback-rate-input', $event)"
              />
            </div>
          </div>
        </div>

        <div ref="volumeControlRef" class="relative">
          <button
            class="cursor-pointer rounded-full border border-[rgba(255,255,255,0.22)] bg-[rgba(255,255,255,0.1)] px-3 py-2 text-lg leading-none text-[rgba(233,241,255,0.9)] transition duration-150"
            @click="toggleVolumePopover"
          >
            {{ volume <= 0 ? '🔇' : '🔊' }}
          </button>
          <div
            v-if="isVolumePopoverVisible"
            class="absolute bottom-[calc(100%+10px)] left-1/2 z-40 -translate-x-1/2 rounded-xl border border-white/20 bg-[rgba(24,28,44,0.96)] px-2 py-2 shadow-[0_10px_30px_rgba(0,0,0,0.35)]"
          >
            <div class="mb-1 text-center text-xs text-[rgba(228,236,255,0.95)]">{{ Math.round(volume * 100) }}%</div>
            <div class="relative h-28 w-8">
              <input
                class="absolute left-1/2 top-1/2 w-[110px] -translate-x-1/2 -translate-y-1/2 -rotate-90 accent-amber-400"
                type="range"
                min="0"
                max="1"
                step="0.01"
                :value="volume"
                @input="emit('volume-input', $event)"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';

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
}

defineProps<Props>();

const emit = defineEmits<{
  seek: [event: Event];
  previous: [];
  'toggle-play': [];
  next: [];
  'playback-rate-input': [event: Event];
  'volume-input': [event: Event];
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
  if (isPlaybackRatePopoverVisible.value && (!playbackRateControlElement || !playbackRateControlElement.contains(target))) {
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

onMounted(() => {
  document.addEventListener('pointerdown', onGlobalPointerDown);
  document.addEventListener('keydown', onGlobalKeyDown);
});

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onGlobalPointerDown);
  document.removeEventListener('keydown', onGlobalKeyDown);
});
</script>
