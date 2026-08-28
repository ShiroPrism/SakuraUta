<template>
  <!-- Fixed + teleported in App.vue so the bar stays above the now-playing overlay (z-40). -->
  <footer
    class="fixed bottom-0 left-0 right-0 z-50 flex h-[84px] items-center justify-between gap-4 border-t border-[var(--ok-border)] bg-[var(--ok-surface-2)] px-5 backdrop-blur-[18px]"
  >
    <div class="flex min-w-0 flex-1 items-center gap-3">
      <button
        class="relative h-12 w-12 flex-shrink-0 cursor-pointer overflow-hidden rounded-lg bg-[var(--ok-control-bg)] shadow-[0_4px_12px_rgba(0,0,0,0.24)] transition hover:ring-2 hover:ring-[var(--ok-border-emphasis)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)]"
        @click="$emit('toggle-now-playing')"
      >
        <img v-if="coverUrl" :src="coverUrl" class="h-full w-full object-cover" alt="cover" />
        <div v-else class="flex h-full w-full items-center justify-center text-[var(--ok-text-muted)]">
          <Music :size="20" />
        </div>
        <span
          v-if="isNowPlayingOpen"
          class="ok-now-playing-hint pointer-events-none absolute right-1 top-1 inline-flex h-5 w-5 items-center justify-center rounded-full bg-[var(--ok-surface-2)] text-[var(--ok-text-primary)] shadow-[0_2px_6px_rgba(0,0,0,0.34)] backdrop-blur-[6px]"
          aria-hidden="true"
        >
          <ChevronDown :size="14" />
        </span>
      </button>
      <div class="min-w-0">
        <p class="truncate text-sm font-semibold text-[var(--ok-brand-text)]">{{ title }}</p>
        <p class="truncate text-xs text-[var(--ok-text-secondary)]">{{ artist }}</p>
      </div>
    </div>

    <div class="flex flex-1 justify-center">
      <PlayerControls
        :current-play-time="currentPlayTime"
        :current-play-time-label="currentPlayTimeLabel"
        :duration="duration"
        :duration-label="durationLabel"
        :can-play-previous="canPlayPrevious"
        :can-play-next="canPlayNext"
        :is-playing="isPlaying"
        :playback-rate-display="playbackRateDisplay"
        :playback-rate="playbackRate"
        :volume="volume"
        compact
        @seek="$emit('seek', $event)"
        @previous="$emit('previous')"
        @toggle-play="$emit('toggle-play')"
        @next="$emit('next')"
        @playback-rate-input="$emit('playback-rate-input', $event)"
        @volume-input="$emit('volume-input', $event)"
        @playback-rate-change="$emit('playback-rate-change', $event)"
        @volume-change="$emit('volume-change', $event)"
      />
    </div>

    <div class="flex flex-1 items-center justify-end">
      <button
        class="ok-queue-toggle"
        :class="{ 'is-active': isQueuePanelOpen }"
        type="button"
        aria-label="播放队列"
        :aria-pressed="isQueuePanelOpen"
        @click="$emit('toggle-queue-panel')"
      >
        <ListMusic :size="20" />
      </button>
    </div>
  </footer>
</template>

<script setup lang="ts">
import { ChevronDown, ListMusic, Music } from 'lucide-vue-next';
import PlayerControls from '../PlayerControls.vue';

interface Props {
  title: string;
  artist: string;
  coverUrl?: string;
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
  isNowPlayingOpen: boolean;
  isQueuePanelOpen: boolean;
}

defineProps<Props>();

defineEmits<{
  seek: [event: Event];
  previous: [];
  'toggle-play': [];
  next: [];
  'playback-rate-input': [event: Event];
  'volume-input': [event: Event];
  'playback-rate-change': [value: number];
  'volume-change': [value: number];
  'toggle-now-playing': [];
  'toggle-queue-panel': [];
}>();
</script>

<style scoped>
.ok-queue-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 40px;
  width: 40px;
  border-radius: 9999px;
  border: none;
  background: transparent;
  color: var(--ok-text-secondary);
  cursor: pointer;
  transition:
    background-color var(--ok-motion-quick) var(--ok-ease),
    color var(--ok-motion-quick) var(--ok-ease);
}

.ok-queue-toggle:hover {
  background: var(--ok-surface-3);
  color: var(--ok-text-primary);
}

.ok-queue-toggle:active {
  background: var(--ok-surface-active);
}

.ok-queue-toggle.is-active {
  background: var(--ok-brand-subtle);
  color: var(--ok-brand-text);
}

.ok-queue-toggle:focus-visible {
  outline: 2px solid var(--ok-brand);
  outline-offset: 2px;
}

.ok-now-playing-hint {
  animation: ok-now-playing-bounce 1.6s ease-in-out infinite;
}

@keyframes ok-now-playing-bounce {
  0%,
  100% {
    transform: translateY(-2px);
  }
  50% {
    transform: translateY(2px);
  }
}

@media (prefers-reduced-motion: reduce) {
  .ok-now-playing-hint {
    animation: none;
  }

  .ok-queue-toggle {
    transition: none;
  }
}
</style>
