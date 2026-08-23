<template>
  <div class="flex h-full flex-col p-6">
    <div>
      <button
        class="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-text-secondary)] transition hover:bg-[var(--ok-control-hover)] hover:text-[var(--ok-text-primary)]"
        aria-label="返回"
        @click="$emit('back')"
      >
        <ArrowLeft :size="16" />
      </button>
    </div>

    <div class="mt-4 flex min-h-0 flex-1 flex-col gap-4">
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
import { ArrowLeft } from 'lucide-vue-next';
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
