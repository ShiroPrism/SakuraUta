<template>
  <aside
    class="relative z-50 flex h-screen flex-shrink-0 flex-col border-r border-[var(--ok-border)] bg-[var(--ok-surface-1)] transition-[width] duration-[var(--ok-motion-base)] ease-[var(--ok-ease)]"
    :style="{ width: `${collapsed ? SIDEBAR_WIDTH_COLLAPSED : SIDEBAR_WIDTH_EXPANDED}px` }"
  >
    <!-- Logo area: identical layout in both states so the icon never shifts -->
    <div class="flex items-center gap-3 overflow-hidden px-5 py-6">
      <div class="flex h-9 w-9 flex-shrink-0 items-center justify-center">
        <img
          :src="appLogo"
          alt=""
          width="36"
          height="36"
          class="h-9 w-9 select-none object-contain"
          draggable="false"
        />
      </div>
      <div
        class="min-w-0 overflow-hidden transition-[max-width,opacity] duration-[var(--ok-motion-base)] ease-[var(--ok-ease)]"
        :class="collapsed ? 'max-w-0 opacity-0' : 'max-w-[140px] opacity-100'"
      >
        <h1 class="whitespace-nowrap text-base font-bold" style="color: var(--ok-brand)">SakuraUta</h1>
        <p
          class="whitespace-nowrap text-[10px]"
          :style="{ color: currentBrandSlogan.color }"
          :title="currentBrandSlogan.character"
        >
          {{ currentBrandSlogan.slogan }}
        </p>
      </div>
    </div>

    <nav class="flex-1 overflow-y-auto overflow-x-hidden px-3 py-2">
      <ul class="flex flex-col gap-1">
        <li v-for="item in items" :key="item.id">
          <button
            class="flex w-full cursor-pointer items-center gap-3 overflow-hidden rounded-xl border px-3 py-2.5 text-sm font-medium transition duration-[var(--ok-motion-quick)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)] disabled:pointer-events-none disabled:text-[var(--ok-text-disabled)]"
            :class="
              currentView === item.id
                ? 'border-[var(--ok-brand-muted)] bg-[var(--ok-chip-active-bg)] text-[var(--ok-brand)]'
                : 'border-transparent text-[var(--ok-text-secondary)] hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)] active:bg-[var(--ok-surface-active)]'
            "
            :aria-current="currentView === item.id ? 'page' : undefined"
            :title="collapsed ? t(item.labelKey) : undefined"
            @click="onSelect(item.id)"
          >
            <component :is="item.icon" :size="20" class="flex-shrink-0" />
            <span
              class="overflow-hidden whitespace-nowrap transition-[max-width,opacity] duration-[var(--ok-motion-base)] ease-[var(--ok-ease)]"
              :class="collapsed ? 'max-w-0 opacity-0' : 'max-w-[150px] opacity-100'"
              >{{ t(item.labelKey) }}</span
            >
          </button>
        </li>
      </ul>
    </nav>
  </aside>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import appLogo from '../../assets/app-logo.png';
import type { ViewId, SidebarItem } from '../../types/ui.js';
import { SIDEBAR_WIDTH_COLLAPSED, SIDEBAR_WIDTH_EXPANDED } from '../../composables/useAppNavigation.js';
import { STARTUP_BRAND_SLOGAN, type BrandSlogan } from '../../utils/brandSlogan.js';

const { t } = useI18n();

interface Props {
  items: SidebarItem[];
  currentView: ViewId;
  collapsed?: boolean;
  brandSlogan?: BrandSlogan;
}

const props = defineProps<Props>();
const currentBrandSlogan = computed(() => props.brandSlogan ?? STARTUP_BRAND_SLOGAN);
const emit = defineEmits<{
  (e: 'select', view: ViewId): void;
}>();

const onSelect = (view: ViewId) => {
  emit('select', view);
};
</script>
