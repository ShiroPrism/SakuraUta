<template>
  <header
    class="ok-np-chrome flex h-[38px] flex-shrink-0 select-none items-center border-b border-[var(--ok-divider)] bg-[var(--ok-surface-1)]"
    :data-revealed="revealed ? 'true' : 'false'"
    :inert="revealed ? undefined : true"
    data-testid="now-playing-title-bar"
  >
    <!-- Left: view-mode control. 28px icon button, matching the app title bar's left cluster. -->
    <div v-if="isElectron" class="no-drag flex h-full items-center gap-1 px-2">
      <button
        type="button"
        class="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-[var(--ok-text-secondary)] transition hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)] active:bg-[var(--ok-surface-active)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
        :aria-label="t('nav.fullscreen')"
        :aria-pressed="isFullScreen"
        :title="isFullScreen ? t('nav.exitFullscreen') : t('nav.enterFullscreen')"
        @click="toggleFullscreen"
      >
        <component :is="isFullScreen ? Minimize : Maximize" :size="16" />
      </button>
    </div>

    <!-- Center: track identity + window drag region (the panel covers the app title bar, so
         dragging the window is only possible from here while the panel is open). -->
    <div class="drag flex h-full min-w-0 flex-1 items-center justify-center gap-1.5 px-3">
      <template v-if="title">
        <AudioSourceBadge v-if="mediaKind !== 'video'" :audio-source="audioSource" />
        <span class="truncate text-xs font-medium text-[var(--ok-brand-text)]">{{ title }}</span>
        <template v-if="artist">
          <span class="text-xs text-[var(--ok-text-muted)]" aria-hidden="true">&middot;</span>
          <span class="truncate text-xs text-[var(--ok-text-muted)]">{{ artist }}</span>
        </template>
      </template>
    </div>

    <!-- Right: window controls. Same geometry, order and hover treatment as the app title bar,
         so 「最右侧 = 关闭」的肌肉记忆不需要重新学。 -->
    <div v-if="isElectron" class="no-drag flex h-full items-center">
      <button
        type="button"
        class="flex h-full w-[46px] cursor-pointer items-center justify-center text-[var(--ok-text-secondary)] transition hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)] active:bg-[var(--ok-surface-active)] focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
        :aria-label="t('nav.minimize')"
        :title="t('nav.minimize')"
        @click="minimize"
      >
        <Minus :size="16" />
      </button>
      <button
        type="button"
        class="flex h-full w-[46px] cursor-pointer items-center justify-center text-[var(--ok-text-secondary)] transition hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)] active:bg-[var(--ok-surface-active)] focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
        :aria-label="t('nav.maximize')"
        :aria-pressed="isMaximized"
        :title="isMaximized ? t('nav.restoreWindow') : t('nav.maximize')"
        @click="maximize"
      >
        <component :is="isMaximized ? Copy : Square" :size="14" />
      </button>
      <button
        type="button"
        class="flex h-full w-[46px] cursor-pointer items-center justify-center text-[var(--ok-text-secondary)] transition hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)] active:bg-[var(--ok-surface-active)] focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
        :aria-label="t('nav.collapsePlayer')"
        :title="t('nav.collapsePlayer')"
        @click="emit('close')"
      >
        <X :size="16" />
      </button>
    </div>
  </header>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { Maximize, Minimize, Minus, Square, Copy, X } from '@lucide/vue';
import type { SongAudioSourceKind } from '@okashi/core';
import AudioSourceBadge from './AudioSourceBadge.vue';
import { useWindowControls } from '../composables/useWindowControls.js';
import type { MediaBadgeKind } from '../types/ui.js';

interface Props {
  /**
   * 由 `NowPlayingOverlay` 控制的入场闸门：面板入场动画播完之前保持 false。
   * 时长口径归面板所有（它才是持有那段动画的组件），这里只消费结果。
   */
  revealed: boolean;
  title: string;
  /** 空字符串 = 标题单行布局，不渲染分隔点与歌手。 */
  artist: string;
  /** 当前媒体的类型（仅用于区分音频/视频以控制外链音源徽标，标题栏不渲染媒体类型徽标）。 */
  mediaKind: MediaBadgeKind;
  /** 当前音频的来源类型；仅外链音源时渲染 YT 徽标。 */
  audioSource?: SongAudioSourceKind;
}

defineProps<Props>();

const emit = defineEmits<{
  close: [];
}>();

const { isElectron, isMaximized, isFullScreen, minimize, maximize, toggleFullscreen } = useWindowControls();
const { t } = useI18n();
</script>

<style scoped>
.ok-np-chrome {
  transition: opacity var(--ok-motion-base) var(--ok-ease);
}

.ok-np-chrome[data-revealed='false'] {
  opacity: 0;
  /* `inert` 已经挡住指针与焦点，这里再挡一次，避免把可交互性押在 inert 的支持度上。 */
  pointer-events: none;
}

.drag {
  -webkit-app-region: drag;
}

.no-drag {
  -webkit-app-region: no-drag;
}
</style>
