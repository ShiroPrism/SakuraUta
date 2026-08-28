<template>
  <div class="flex h-full flex-col p-6">
    <div class="flex flex-col gap-6">
      <section>
        <h3 class="mb-3 text-lg font-semibold text-[var(--ok-text-primary)]">最近播放</h3>
        <MockBadge />
        <p v-if="recentlyPlayed.length === 0" class="mt-3 text-sm text-[var(--ok-text-muted)]">
          暂无播放记录，去搜词页找一首歌开始听吧。
        </p>
        <div v-else class="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          <CoverCard
            v-for="item in recentlyPlayed"
            :key="item.songId + item.playedAt"
            :title="item.title"
            :subtitle="item.artist"
            :cover-url="item.coverUrl"
            @click="$emit('play-song', item.songId)"
          />
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import CoverCard from '../components/common/CoverCard.vue';
import MockBadge from '../components/common/MockBadge.vue';
import type { RecentlyPlayedItem } from '../types/ui.js';

interface Props {
  recentlyPlayed: RecentlyPlayedItem[];
}

defineProps<Props>();

defineEmits<{
  'play-song': [songId: string];
}>();
</script>
