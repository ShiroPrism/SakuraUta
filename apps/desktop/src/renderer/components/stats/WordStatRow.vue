<template>
  <tr
    class="cursor-pointer border-b border-[var(--ok-divider)] transition hover:bg-[var(--ok-chip-hover)]"
    @click="$emit('select', stat.word)"
  >
    <td class="py-2.5 pr-4 text-[var(--ok-text-muted)]">{{ rank }}</td>
    <td class="py-2.5 pr-4 font-medium text-[var(--ok-text-primary)]">{{ stat.word }}</td>
    <td class="py-2.5 pr-4 text-[var(--ok-text-secondary)]">{{ stat.reading }}</td>
    <td class="py-2.5 pr-4">
      <span
        class="inline-block rounded-full bg-[var(--ok-token-pos-bg)] px-2 py-0.5 text-[10px] text-[var(--ok-token-pos-text)]"
      >
        {{ stat.pos }}
      </span>
    </td>
    <td class="py-2.5 pr-4 text-xs text-[var(--ok-token-romaji)]">{{ stat.romaji }}</td>
    <td class="py-2.5 pr-4 text-[var(--ok-text-primary)]">{{ stat.count }}</td>
    <td class="py-2.5">
      <div class="flex items-center gap-2">
        <div class="h-1.5 w-16 overflow-hidden rounded-full bg-[var(--ok-control-bg)]">
          <div
            class="h-full rounded-full bg-[var(--ok-accent)]"
            :style="{ width: `${Math.min(100, stat.percentage * 100)}%` }"
          ></div>
        </div>
        <span class="text-xs text-[var(--ok-text-muted)]">{{ (stat.percentage * 100).toFixed(1) }}%</span>
      </div>
    </td>
  </tr>
</template>

<script setup lang="ts">
import type { WordStat } from '../../types/ui.js';

interface Props {
  rank: number;
  stat: WordStat;
}

defineProps<Props>();

defineEmits<{
  select: [word: string];
}>();
</script>
