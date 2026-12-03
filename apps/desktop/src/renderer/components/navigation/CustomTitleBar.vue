<template>
  <header
    class="flex h-[38px] flex-shrink-0 select-none items-center justify-between border-b border-[var(--ok-divider)] bg-[var(--ok-surface-1)]"
    data-testid="custom-title-bar"
  >
    <!-- Left: sidebar toggle + fullscreen -->
    <div class="no-drag flex h-full items-center gap-1 px-2">
      <button
        type="button"
        class="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-[var(--ok-text-secondary)] transition hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)] active:bg-[var(--ok-surface-active)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
        :title="sidebarCollapsed ? t('nav.expandSidebar') : t('nav.collapseSidebar')"
        @click="emit('toggle-sidebar')"
      >
        <component :is="sidebarCollapsed ? PanelLeftOpen : PanelLeftClose" :size="16" />
      </button>

      <!--
        全屏。原来这个位置是「音乐 icon」，但它实际是应用菜单（设置/退出）的触发器 ——
        图标语义与功能不符，已整体移除；全屏能力复用 0.25.0 打通的 window-*-fullscreen 通道。
      -->
      <button
        v-if="isElectron"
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

    <!-- Center: draggable title area showing the current page title -->
    <div class="drag flex h-full flex-1 items-center justify-center truncate text-xs text-[var(--ok-text-secondary)]">
      <span>{{ pageTitle || 'SakuraUta' }}</span>
    </div>

    <!-- Right: window controls -->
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
        class="flex h-full w-[46px] cursor-pointer items-center justify-center text-[var(--ok-text-secondary)] transition hover:bg-[var(--ok-danger)] hover:text-[var(--ok-brand-foreground)] active:brightness-90 focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
        :aria-label="t('nav.quitApp')"
        :title="t('nav.quitApp')"
        @click="close"
      >
        <X :size="16" />
      </button>
    </div>
  </header>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { Maximize, Minimize, Minus, Square, Copy, X, PanelLeftOpen, PanelLeftClose } from '@lucide/vue';
import { useWindowControls } from '../../composables/useWindowControls.js';

const { t } = useI18n();

interface Props {
  pageTitle?: string;
  sidebarCollapsed?: boolean;
}

defineProps<Props>();

const emit = defineEmits<{
  'toggle-sidebar': [];
}>();

const { isElectron, isMaximized, isFullScreen, minimize, maximize, toggleFullscreen, close } = useWindowControls();
</script>

<style scoped>
.drag {
  -webkit-app-region: drag;
}

.no-drag {
  -webkit-app-region: no-drag;
}
</style>
