<template>
  <div class="flex h-full flex-col p-6">
    <PageHeader title="歌词统计" subtitle="日语单词在歌词中出现次数与占比" />

    <div class="mt-6 flex min-h-0 flex-1 flex-col gap-4">
      <div class="flex items-center justify-between">
        <MockBadge />
        <select
          :value="scope"
          class="rounded-lg border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-3 py-1.5 text-sm text-[var(--ok-text-primary)]"
          @change="$emit('update:scope', ($event.target as HTMLSelectElement).value)"
        >
          <option value="library">整个曲库</option>
          <option value="playlist">当前播放列表</option>
        </select>
      </div>

      <div
        class="min-h-0 flex-1 overflow-y-auto rounded-xl border border-[var(--ok-shell-border)] bg-[var(--ok-shell-strong)] p-4"
      >
        <table class="w-full text-left text-sm">
          <thead class="sticky top-0 bg-[var(--ok-shell-strong)] text-[var(--ok-text-secondary)]">
            <tr>
              <th class="pb-2 font-medium">#</th>
              <th class="pb-2 font-medium">单词</th>
              <th class="pb-2 font-medium">读音</th>
              <th class="pb-2 font-medium">次数</th>
              <th class="pb-2 font-medium">占比</th>
            </tr>
          </thead>
          <tbody class="text-[var(--ok-text-primary)]">
            <WordStatRow v-for="(stat, index) in stats" :key="stat.word" :rank="index + 1" :stat="stat" />
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import PageHeader from '../components/common/PageHeader.vue';
import WordStatRow from '../components/stats/WordStatRow.vue';
import MockBadge from '../components/common/MockBadge.vue';
import type { WordStat } from '../types/ui.js';

interface Props {
  stats: WordStat[];
  scope: string;
}

defineProps<Props>();

defineEmits<{
  'update:scope': [value: string];
}>();
</script>
