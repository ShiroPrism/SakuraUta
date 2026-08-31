<template>
  <div class="flex h-full flex-col p-6">
    <div class="flex min-h-0 flex-1">
      <SongListPanel
        :songs="songs"
        :total-file-size="totalFileSize"
        :is-loading="isLoading"
        :error="error"
        :playing-song-id="playingSongId"
        @play="$emit('play', $event)"
        @refresh="$emit('refresh')"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import SongListPanel from '../components/SongListPanel.vue';
import type { SongMeta } from '../composables/useSongList.js';

interface Props {
  songs: SongMeta[];
  totalFileSize: number;
  isLoading: boolean;
  error: string;
  playingSongId: string | null;
}

defineProps<Props>();

defineEmits<{
  play: [song: SongMeta];
  refresh: [];
}>();
</script>
