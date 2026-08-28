<template>
  <div class="flex h-full flex-col p-6">
    <div class="flex flex-col gap-4">
      <div class="flex items-center justify-between">
        <MockBadge />
        <button
          class="cursor-pointer rounded-lg bg-[var(--ok-brand)] px-4 py-2 text-sm font-medium text-[var(--ok-brand-foreground)] transition-colors hover:bg-[var(--ok-brand-hover)] active:bg-[var(--ok-brand-active)]"
          @click="$emit('create-playlist')"
        >
          新建播放列表
        </button>
      </div>

      <div class="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        <PlaylistCard
          v-for="playlist in playlists"
          :key="playlist.id"
          :playlist="playlist"
          @click="$emit('select-playlist', playlist.id)"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import PlaylistCard from '../components/playlist/PlaylistCard.vue';
import MockBadge from '../components/common/MockBadge.vue';
import type { Playlist } from '../types/ui.js';

interface Props {
  playlists: Playlist[];
}

defineProps<Props>();

defineEmits<{
  'create-playlist': [];
  'select-playlist': [playlistId: string];
}>();
</script>
