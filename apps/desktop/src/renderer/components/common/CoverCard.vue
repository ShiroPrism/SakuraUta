<template>
  <button
    class="group flex cursor-pointer flex-col gap-2 rounded-xl p-3 text-left transition duration-150 hover:bg-[var(--ok-chip-hover)]"
  >
    <div
      class="aspect-square w-full overflow-hidden rounded-xl bg-[var(--ok-control-bg)] shadow-[0_8px_20px_rgba(8,5,18,0.24)] transition duration-150 group-hover:shadow-[0_12px_28px_rgba(8,5,18,0.32)]"
    >
      <img v-if="coverUrl" :src="coverUrl" class="h-full w-full object-cover" :alt="title" />
      <div v-else class="flex h-full w-full items-center justify-center text-[var(--ok-text-muted)]">
        <Music :size="32" />
      </div>
    </div>
    <div class="min-w-0">
      <p class="truncate text-sm font-medium text-[var(--ok-text-primary)]">{{ title }}</p>
      <p class="truncate text-xs text-[var(--ok-text-secondary)]">{{ subtitle }}</p>
    </div>
  </button>
</template>

<script setup lang="ts">
import { Music } from 'lucide-vue-next';

interface Props {
  title: string;
  subtitle?: string;
  coverUrl?: string;
}

defineProps<Props>();
</script>
