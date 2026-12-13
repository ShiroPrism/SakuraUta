<template>
  <!-- Fixed + teleported in App.vue so the bar stays above the now-playing overlay (z-40). -->
  <footer
    class="fixed bottom-0 left-0 right-0 z-50 flex h-[84px] items-center justify-between gap-4 bg-[var(--ok-surface-2)] px-5 backdrop-blur-[18px]"
  >
    <!--
      顶边框由进度条取代：默认 2px + --ok-border 与原来的 border-t 完全一致，
      播放时从左侧长出品牌色填充，hover/拖动再变粗、变亮并浮出 Thumb。
    -->
    <PlayerProgressBar
      :current-play-time="currentPlayTime"
      :current-play-time-label="currentPlayTimeLabel"
      :duration="duration"
      :duration-label="durationLabel"
      :preview-lines="previewLines"
      :segment-markers="segmentMarkers"
      @seek="$emit('seek', $event)"
    />

    <div class="flex min-w-0 flex-1 items-center gap-3">
      <button
        class="relative h-14 w-14 flex-shrink-0 cursor-pointer overflow-hidden rounded-lg bg-[var(--ok-control-bg)] shadow-[0_4px_12px_rgba(0,0,0,0.24)] transition hover:ring-2 hover:ring-[var(--ok-border-emphasis)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)]"
        :aria-label="isNowPlayingOpen ? t('nav.collapsePlayer') : t('nav.expandPlayer')"
        :aria-expanded="isNowPlayingOpen"
        @pointerenter="isCoverHovered = true"
        @pointerleave="isCoverHovered = false"
        @focus="onCoverFocus"
        @blur="isCoverFocused = false"
        @click="$emit('toggle-now-playing')"
      >
        <div class="flex h-full w-full items-center justify-center text-[var(--ok-text-muted)]">
          <component :is="mediaKind === 'video' ? Video : Music" :size="20" />
        </div>
        <img
          v-if="showCoverImage"
          :key="coverUrl"
          :src="coverUrl"
          class="absolute inset-0 h-full w-full object-cover"
          :class="isCoverLoaded ? 'opacity-100' : 'opacity-0'"
          :alt="title"
          @load="onCoverLoad"
          @error="onCoverError"
        />
        <!-- 悬浮 / 键盘聚焦时浮出「上拉打开 / 下拉收起」提示，两态保持对称。 -->
        <span
          v-if="showCoverHint"
          class="ok-now-playing-hint pointer-events-none absolute inset-0 flex items-center justify-center bg-black/45"
          aria-hidden="true"
        >
          <ChevronDown v-if="isNowPlayingOpen" class="ok-now-playing-hint__icon" :size="24" />
          <ChevronUp v-else class="ok-now-playing-hint__icon" :size="24" />
        </span>
      </button>
      <div class="flex min-w-0 flex-col gap-1.25">
        <!-- 底栏按设计不显示媒体类型徽标；无封面时仍用 Video / Music 图标区分，视频标题最多两行。 -->
        <div class="flex min-w-0 items-start gap-1.5">
          <p
            class="min-w-0 flex-1 text-sm font-semibold leading-5 text-[var(--ok-brand-text)]"
            :class="mediaKind === 'video' ? 'line-clamp-2 whitespace-normal [overflow-wrap:anywhere]' : 'truncate'"
            :title="mediaKind === 'video' ? title : undefined"
          >
            {{ title }}
          </p>
        </div>
        <p
          v-if="isLoading"
          class="flex items-center gap-1.5 truncate text-xs text-[var(--ok-brand-text)]"
          role="status"
          aria-live="polite"
        >
          <Loader2 class="ok-player-loading-spinner flex-shrink-0" :size="12" aria-hidden="true" />
          <span class="truncate">{{ t('player.playback.loadingAudio') }}</span>
        </p>
        <p v-else-if="artist" class="truncate text-xs text-[var(--ok-text-secondary)]">{{ artist }}</p>
      </div>
    </div>

    <div class="flex flex-1 justify-center">
      <PlayerControls
        :current-play-time-label="currentPlayTimeLabel"
        :duration-label="durationLabel"
        :can-play-previous="canPlayPrevious"
        :can-play-next="canPlayNext"
        :is-playing="isPlaying"
        :is-loading="isLoading"
        :playback-rate-display="playbackRateDisplay"
        :playback-rate="playbackRate"
        :volume="volume"
        :queue-mode="queueMode"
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
      <!--
        播放队列只有一个呈现面（全屏面板左栏）：这个按钮只做导航，
        不是抽屉开关——点击打开面板并落在「播放队列」页签。
      -->
      <button
        class="ok-queue-toggle"
        :class="{ 'is-active': isQueueTabActive }"
        type="button"
        :aria-label="t('nav.playbackQueue')"
        @click="$emit('open-queue')"
      >
        <ListMusic :size="20" />
      </button>
    </div>
  </footer>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ChevronDown, ChevronUp, ListMusic, Loader2, Music, Video } from '@lucide/vue';

const { t } = useI18n();
import PlayerControls from '../PlayerControls.vue';
import PlayerProgressBar from '../PlayerProgressBar.vue';
import type { PlaybackQueueMode } from '@shared/types/playbackQueue.js';
import type { MediaBadgeKind } from '../../types/ui.js';
import type { DisplayLyricLine } from '../../types/lyrics.js';
import type { ProgressSegmentMarker } from '../../utils/grammarPanel.js';

interface Props {
  title: string;
  artist: string;
  /** 当前媒体的类型：无封面时用于 Video / Music 占位图标，并决定视频标题两行截断。 */
  mediaKind: MediaBadgeKind;
  coverUrl?: string;
  currentPlayTime: number;
  currentPlayTimeLabel: string;
  duration: number;
  durationLabel: string;
  /** 当前媒体的展示行：音频歌词或视频字幕，仅用于播放进度条原文预览。 */
  previewLines: readonly DisplayLyricLine[];
  /** 段落解析分点坐标：仅本地音频具备 ready 分析时传入。 */
  segmentMarkers?: readonly ProgressSegmentMarker[];
  canPlayPrevious: boolean;
  canPlayNext: boolean;
  isPlaying: boolean;
  isLoading?: boolean;
  playbackRateDisplay: string;
  playbackRate: number;
  volume: number;
  isNowPlayingOpen: boolean;
  /** 面板打开且左栏停在「播放队列」——只驱动高亮，不是开关状态。 */
  isQueueTabActive: boolean;
  queueMode?: PlaybackQueueMode;
}

const props = withDefaults(defineProps<Props>(), {
  isLoading: false
});

const isCoverLoaded = ref(false);
const isCoverFailed = ref(false);
const showCoverImage = computed(() => Boolean(props.coverUrl) && !isCoverFailed.value);

watch(
  () => props.coverUrl,
  () => {
    isCoverLoaded.value = false;
    isCoverFailed.value = false;
  }
);

const onCoverLoad = () => {
  isCoverLoaded.value = true;
  isCoverFailed.value = false;
};

const onCoverError = () => {
  isCoverLoaded.value = false;
  isCoverFailed.value = true;
};

/** 封面悬浮 / 键盘聚焦时才浮出上拉打开或下拉收起提示（打开/关闭两态对称）。 */
const isCoverHovered = ref(false);
const isCoverFocused = ref(false);
const showCoverHint = computed(() => isCoverHovered.value || isCoverFocused.value);

/**
 * 只把「键盘可见焦点」算作提示来源。
 *
 * 鼠标点击封面也会让它获得焦点，而这条焦点在面板打开 → 关闭后仍留在按钮上；
 * 若只看 `focus`，关闭面板后向上箭头会常亮（不再随悬浮消失）。Chromium 对鼠标点击
 * 不匹配 `:focus-visible`，键盘 Tab 才会匹配，正好把两种输入分开。
 */
const onCoverFocus = (event: FocusEvent) => {
  const target = event.currentTarget;
  isCoverFocused.value = target instanceof HTMLElement && target.matches(':focus-visible');
};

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
  'open-queue': [];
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
  color: #fff;
}

.ok-now-playing-hint__icon {
  animation: ok-now-playing-bounce 1.2s ease-in-out infinite;
}

.ok-player-loading-spinner {
  animation: ok-player-loading-spin 0.9s linear infinite;
}

@keyframes ok-player-loading-spin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes ok-now-playing-bounce {
  0%,
  100% {
    transform: translateY(-4px);
  }
  50% {
    transform: translateY(4px);
  }
}

@media (prefers-reduced-motion: reduce) {
  .ok-now-playing-hint__icon,
  .ok-player-loading-spinner {
    animation: none;
  }

  .ok-queue-toggle {
    transition: none;
  }
}
</style>
