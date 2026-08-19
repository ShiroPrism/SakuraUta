<template>
  <div class="flex h-full flex-col p-6">
    <PageHeader :title="`${kana} 开头的单词`" subtitle="点击单词查看出现的歌曲" show-back @back="$emit('back')" />

    <div class="mt-6 flex min-h-0 flex-1 flex-col gap-4">
      <MockBadge />
      <div class="min-h-0 flex-1 overflow-y-auto">
        <div class="flex flex-col gap-2">
          <button
            v-for="word in words"
            :key="word.word"
            class="flex cursor-pointer items-center justify-between rounded-xl border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-4 py-3 text-left transition hover:bg-[var(--ok-control-hover)]"
            @click="$emit('select-word', word)"
          >
            <div>
              <p class="font-medium text-[var(--ok-text-primary)]">{{ word.word }}</p>
              <p class="text-xs text-[var(--ok-text-secondary)]">{{ word.reading }}</p>
            </div>
            <span class="text-xs text-[var(--ok-text-muted)]">{{ word.songIds.length }} 首歌</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import PageHeader from '../components/common/PageHeader.vue';
import MockBadge from '../components/common/MockBadge.vue';
import type { GojuuonWord } from '../types/ui.js';

interface Props {
  kana: string;
  words: GojuuonWord[];
}

defineProps<Props>();

defineEmits<{
  back: [];
  'select-word': [word: GojuuonWord];
}>();
</script>
