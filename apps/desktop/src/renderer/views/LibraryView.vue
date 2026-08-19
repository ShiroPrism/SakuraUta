<template>
  <div class="flex h-full flex-col p-6">
    <PageHeader title="歌曲库" subtitle="本地音乐与缓存的在线音乐" />

    <div class="mt-5 min-h-0 flex-1">
      <SongListPanel
        :songs="songs"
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
import PageHeader from '../components/common/PageHeader.vue';
import SongListPanel from '../components/SongListPanel.vue';

interface SongItem {
  songId: string;
  audioPath: string;
  fileSize: number;
  modifiedAt: number;
  duration?: number;
}

interface Props {
  songs: SongItem[];
  isLoading: boolean;
  error: string;
  playingSongId: string | null;
}

defineProps<Props>();

defineEmits<{
  play: [song: SongItem];
  refresh: [];
}>();
</script>
