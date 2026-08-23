<template>
  <div class="flex h-full flex-col items-center justify-center gap-6 p-8">
    <div
      class="aspect-square w-full max-w-[420px] overflow-hidden rounded-3xl bg-[var(--ok-control-bg)] shadow-[0_24px_60px_rgba(8,5,18,0.45)]"
    >
      <img v-if="coverUrl" :src="coverUrl" class="h-full w-full object-cover" alt="album cover" />
      <div v-else class="flex h-full w-full items-center justify-center text-[var(--ok-text-muted)]">
        <Music :size="80" />
      </div>
    </div>

    <div class="text-center">
      <h2 class="max-w-[520px] truncate text-3xl font-bold text-[var(--ok-text-primary)]" :title="title">
        {{ title }}
      </h2>
      <p class="mt-2 max-w-[520px] truncate text-lg text-[var(--ok-text-secondary)]" :title="artist">
        {{ artist }}
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { Music } from 'lucide-vue-next';

interface Props {
  title: string;
  artist: string;
  coverUrl?: string;
}

defineProps<Props>();
</script>
