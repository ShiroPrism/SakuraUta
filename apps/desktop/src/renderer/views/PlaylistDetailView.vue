<template>
  <div class="flex h-full flex-col p-6">
    <PageHeader
      :title="playlist?.name ?? '播放列表'"
      :subtitle="playlist?.description"
      show-back
      @back="$emit('back')"
    />

    <div class="mt-6 flex flex-col gap-4">
      <div class="flex items-center gap-3">
        <MockBadge />
        <p class="text-sm text-[var(--ok-text-secondary)]">共 {{ playlist?.songIds.length ?? 0 }} 首歌曲</p>
      </div>

      <div v-if="playlist && playlist.songIds.length > 0" class="mt-2 flex flex-col gap-2">
        <div
          v-for="(songId, index) in playlist.songIds"
          :key="songId"
          class="flex items-center gap-3 rounded-xl border border-[var(--ok-shell-border)] bg-[var(--ok-control-bg)] px-4 py-3 transition hover:bg-[var(--ok-control-hover)]"
        >
          <span class="w-6 text-center text-sm text-[var(--ok-text-muted)]">{{ index + 1 }}</span>
          <span class="flex-1 truncate text-sm text-[var(--ok-text-primary)]">{{ songId }}</span>
          <button
            class="rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--ok-text-secondary)] transition hover:bg-[var(--ok-chip-active-bg)] hover:text-[var(--ok-text-primary)]"
            @click="$emit('play-song', songId)"
          >
            播放
          </button>
        </div>
      </div>

      <div
        v-else
        class="mt-8 flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--ok-shell-border)] py-12 text-[var(--ok-text-muted)]"
      >
        <p class="text-sm">该播放列表暂无歌曲</p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import PageHeader from '../components/common/PageHeader.vue';
import MockBadge from '../components/common/MockBadge.vue';
import type { Playlist } from '../types/ui.js';

interface Props {
  playlist: Playlist | undefined;
}

defineProps<Props>();

defineEmits<{
  (e: 'back'): void;
  (e: 'play-song', songId: string): void;
}>();
</script>
