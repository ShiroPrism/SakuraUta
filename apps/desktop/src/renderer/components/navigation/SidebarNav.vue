<template>
  <aside
    class="flex h-full w-[220px] flex-shrink-0 flex-col border-r border-[var(--ok-border)] bg-[var(--ok-surface-1)]"
  >
    <div class="flex items-center gap-3 px-5 py-6">
      <div
        class="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--ok-brand)] text-[var(--ok-brand-foreground)]"
      >
        <Music :size="20" />
      </div>
      <div>
        <h1 class="text-base font-bold text-[var(--ok-text-primary)]">Okashi</h1>
        <p class="text-[10px] text-[var(--ok-text-muted)]">音乐で日本語を学ぶ</p>
      </div>
    </div>

    <nav class="flex-1 overflow-y-auto px-3 py-2">
      <ul class="flex flex-col gap-1">
        <li v-for="item in items" :key="item.id">
          <button
            class="flex w-full cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-sm font-medium transition duration-150 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)] disabled:pointer-events-none disabled:text-[var(--ok-text-disabled)]"
            :class="
              currentView === item.id
                ? 'border-[var(--ok-brand-muted)] bg-[var(--ok-chip-active-bg)] text-[var(--ok-text-primary)]'
                : 'border-transparent text-[var(--ok-text-secondary)] hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)] active:bg-[var(--ok-surface-active)]'
            "
            :aria-current="currentView === item.id ? 'page' : undefined"
            @click="onSelect(item.id)"
          >
            <component :is="item.icon" :size="20" />
            <span>{{ item.label }}</span>
          </button>
        </li>
      </ul>
    </nav>

    <div class="border-t border-[var(--ok-divider)] px-5 py-4">
      <p class="text-[10px] text-[var(--ok-text-muted)]">Okashi · UI 重构原型</p>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { Music } from 'lucide-vue-next';
import type { ViewId, SidebarItem } from '../../types/ui.js';

interface Props {
  items: SidebarItem[];
  currentView: ViewId;
}

defineProps<Props>();
const emit = defineEmits<{
  (e: 'select', view: ViewId): void;
}>();

const onSelect = (view: ViewId) => {
  emit('select', view);
};
</script>
