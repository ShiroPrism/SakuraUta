<template>
  <div class="flex h-full flex-col p-6">
    <PageHeader title="首页" subtitle="最近播放与快速入口" />

    <div class="mt-6 flex flex-col gap-6">
      <section>
        <h3 class="mb-3 text-lg font-semibold text-[var(--ok-text-primary)]">最近播放</h3>
        <MockBadge />
        <div class="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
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
import PageHeader from '../components/common/PageHeader.vue';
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
