<template>
  <div class="flex h-full flex-col p-6">
    <PageHeader title="播放列表" subtitle="管理你的日语学习歌单" />

    <div class="mt-6 flex flex-col gap-4">
      <div class="flex items-center justify-between">
        <MockBadge />
        <button
          class="cursor-pointer rounded-lg bg-[var(--colorCureidol)] px-4 py-2 text-sm font-medium text-white transition hover:opacity-90"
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
import PageHeader from '../components/common/PageHeader.vue';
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
