<template>
  <header
    class="flex h-[38px] flex-shrink-0 select-none items-center justify-between border-b border-[var(--ok-shell-border)] bg-[var(--ok-shell-strong)]"
    data-testid="custom-title-bar"
  >
    <!-- Left: app icon + menu -->
    <div class="flex h-full items-center gap-1 px-2 no-drag">
      <div
        ref="menuTriggerRef"
        class="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-[var(--ok-text-secondary)] transition hover:bg-[var(--ok-control-hover)] hover:text-[var(--ok-text-primary)]"
        @click="toggleAppMenu"
      >
        <Music :size="16" />
      </div>

      <div
        v-if="appMenuOpen"
        ref="appMenuRef"
        class="absolute top-9 left-2 z-50 min-w-[140px] rounded-xl border border-[var(--ok-shell-border)] bg-[var(--ok-context-menu-bg)] p-1.5 text-sm text-[var(--ok-text-primary)] shadow-[0_16px_36px_rgba(8,5,18,0.34)]"
      >
        <button
          class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition hover:bg-[var(--ok-control-hover)]"
          @click="navigateToSettings"
        >
          <Settings :size="14" />
          <span>设置</span>
        </button>
        <div class="my-1 h-px bg-[var(--ok-shell-divider)]"></div>
        <button
          class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition hover:bg-[var(--ok-control-hover)]"
          @click="quitApp"
        >
          <X :size="14" />
          <span>退出</span>
        </button>
      </div>
    </div>

    <!-- Center: draggable title area showing the current page title -->
    <div class="drag flex h-full flex-1 items-center justify-center truncate text-xs text-[var(--ok-text-secondary)]">
      <span>{{ pageTitle || 'Okashi' }}</span>
    </div>

    <!-- Right: window controls -->
    <div v-if="isElectron" class="flex h-full items-center no-drag">
      <button
        class="flex h-full w-[46px] cursor-pointer items-center justify-center text-[var(--ok-text-secondary)] transition hover:bg-[var(--ok-control-hover)] hover:text-[var(--ok-text-primary)]"
        @click="minimize"
      >
        <Minus :size="16" />
      </button>
      <button
        class="flex h-full w-[46px] cursor-pointer items-center justify-center text-[var(--ok-text-secondary)] transition hover:bg-[var(--ok-control-hover)] hover:text-[var(--ok-text-primary)]"
        @click="maximize"
      >
        <component :is="isMaximized ? Copy : Square" :size="14" />
      </button>
      <button
        class="flex h-full w-[46px] cursor-pointer items-center justify-center text-[var(--ok-text-secondary)] transition hover:bg-[var(--colorCureidol)] hover:text-white"
        @click="close"
      >
        <X :size="16" />
      </button>
    </div>
  </header>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { onClickOutside } from '@vueuse/core';
import { Music, Minus, Square, Copy, X, Settings } from 'lucide-vue-next';
import { useWindowControls } from '../../composables/useWindowControls.js';

interface Props {
  pageTitle?: string;
}

defineProps<Props>();

const emit = defineEmits<{
  'navigate-settings': [];
}>();

const { isElectron, isMaximized, minimize, maximize, close } = useWindowControls();

const appMenuOpen = ref(false);
const menuTriggerRef = ref<HTMLElement | null>(null);
const appMenuRef = ref<HTMLElement | null>(null);

onClickOutside(
  appMenuRef,
  () => {
    appMenuOpen.value = false;
  },
  { ignore: [menuTriggerRef] }
);

const toggleAppMenu = () => {
  appMenuOpen.value = !appMenuOpen.value;
};

const navigateToSettings = () => {
  appMenuOpen.value = false;
  emit('navigate-settings');
};

const quitApp = async () => {
  appMenuOpen.value = false;
  await close();
};
</script>

<style scoped>
.drag {
  -webkit-app-region: drag;
}

.no-drag {
  -webkit-app-region: no-drag;
}
</style>
