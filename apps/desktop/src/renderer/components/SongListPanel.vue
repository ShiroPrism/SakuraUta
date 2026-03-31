<template>
  <div class="flex min-h-0 min-w-0 w-full flex-1 flex-col overflow-hidden">
    <!-- Header with count -->
    <div class="mb-3 flex flex-shrink-0 items-center justify-between">
      <span class="text-sm text-[rgba(220,231,255,0.75)]">
        共 {{ songs.length }} 首歌曲
      </span>
      <button
        class="cursor-pointer rounded-full border border-white/30 px-2 py-0.5 text-xs text-white/75 hover:bg-white/10"
        :disabled="isLoading"
        @click="$emit('refresh')"
      >
        刷新
      </button>
    </div>

    <!-- Loading state -->
    <div v-if="isLoading && songs.length === 0" class="flex flex-1 items-center justify-center text-white/60">
      <span>加载中...</span>
    </div>

    <!-- Error state -->
    <div v-else-if="error" class="flex flex-1 items-center justify-center text-red-400">
      <span>{{ error }}</span>
    </div>

    <!-- Empty state -->
    <div v-else-if="songs.length === 0" class="flex flex-1 flex-col items-center justify-center text-white/50">
      <span class="text-4xl">🎵</span>
      <span class="mt-2">暂无歌曲</span>
      <span class="mt-1 text-xs">请在设置中配置音乐文件路径</span>
    </div>

    <!-- Song list -->
    <div v-else class="min-h-0 flex-1 overflow-y-auto pr-1">
      <div class="space-y-1.5">
        <div
          v-for="song in songs"
          :key="song.songId"
          class="group flex cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 transition-colors hover:bg-white/10"
          :class="{ 'bg-white/15 ring-1 ring-white/30': song.songId === playingSongId }"
          @click="$emit('play', song)"
        >
          <!-- Cover thumbnail with native lazy loading -->
          <div class="relative h-12 w-12 flex-shrink-0 overflow-hidden rounded-md bg-white/10">
            <!-- Default icon (always rendered, behind cover) -->
            <div class="absolute inset-0 flex items-center justify-center text-xl text-white/30">
              🎵
            </div>
            <!-- Cover image (loads lazily, covers icon when successful) -->
            <img
              :src="`http://localhost:3001/api/cover-file?songId=${encodeURIComponent(song.songId)}`"
              :alt="song.title"
              class="absolute inset-0 h-full w-full object-cover"
              loading="lazy"
              @error="(e) => (e.target as HTMLImageElement).style.display = 'none'"
            />
          </div>

          <!-- Song info -->
          <div class="min-w-0 flex-1">
            <div
              class="truncate text-sm font-medium text-white"
              :class="{ 'text-sky-300': song.songId === playingSongId }"
            >
              {{ song.title }}
            </div>
            <div class="mt-0.5 truncate text-xs text-white/60">
              {{ song.artist }}
              <span v-if="song.album" class="text-white/40"> · {{ song.album }}</span>
            </div>
          </div>

          <!-- Playing indicator -->
          <div v-if="song.songId === playingSongId" class="flex-shrink-0 text-sky-400">
            <svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor">
              <path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02z"/>
            </svg>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { SongMeta } from '../composables/useSongList.js';

defineProps<{
  songs: SongMeta[];
  isLoading: boolean;
  error: string;
  playingSongId: string;
}>();

defineEmits<{
  play: [song: SongMeta];
  refresh: [];
}>();
</script>
