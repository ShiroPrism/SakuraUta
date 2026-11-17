<template>
  <tr
    class="cursor-pointer border-b border-[var(--ok-divider)] transition hover:bg-[var(--ok-chip-hover)]"
    @click="$emit('detail', stat, $event)"
  >
    <td class="py-2.5 pr-4 pl-4 tabular-nums text-[var(--ok-text-muted)]">{{ rank }}</td>
    <td class="py-2.5 pr-4 font-medium text-[var(--ok-text-primary)]">{{ stat.word }}</td>
    <td v-if="showReading" class="py-2.5 pr-4 text-[var(--ok-text-secondary)]">{{ stat.reading }}</td>
    <td v-if="showRomaji" class="py-2.5 pr-4 text-xs text-[var(--ok-token-romaji)]">{{ stat.romaji }}</td>
    <td class="py-2.5 pr-4">
      <span class="inline-block rounded-full px-2 py-0.5 text-[10px]" :class="posCategoryChipClass(stat.pos)">
        {{ stat.pos }}
      </span>
    </td>
    <td class="py-2.5 pr-4 tabular-nums text-[var(--ok-text-primary)]">{{ stat.songCount }}</td>
    <td class="py-2.5 pr-4 tabular-nums text-[var(--ok-text-primary)]">{{ stat.tokenCount }}</td>
    <td class="py-2.5 pr-4">
      <div class="flex items-center gap-2">
        <div class="h-1.5 w-16 overflow-hidden rounded-full bg-[var(--ok-control-bg)]">
          <div
            class="h-full rounded-full bg-[var(--ok-brand)]"
            :style="{ width: `${Math.min(100, stat.percentage * 100)}%` }"
          ></div>
        </div>
        <span class="text-xs tabular-nums text-[var(--ok-text-muted)]">{{ (stat.percentage * 100).toFixed(1) }}%</span>
      </div>
    </td>
    <td class="py-2.5 text-center">
      <button
        type="button"
        title="搜词"
        aria-label="搜词"
        class="inline-grid h-7 w-7 cursor-pointer place-items-center rounded-full bg-[var(--ok-control-bg)] text-[var(--ok-text-secondary)] transition hover:bg-[var(--ok-control-hover)] hover:text-[var(--ok-text-primary)]"
        @click.stop="$emit('select', stat.word)"
      >
        <Search class="h-3.5 w-3.5" />
      </button>
    </td>
  </tr>
</template>

<script setup lang="ts">
import { Search } from '@lucide/vue';
import { posCategoryChipClass } from '../../utils/tokenDisplay.js';
import type { WordStat } from '../../types/ui.js';

interface Props {
  rank: number;
  stat: WordStat;
  showReading?: boolean;
  showRomaji?: boolean;
}

withDefaults(defineProps<Props>(), {
  showReading: true,
  showRomaji: true
});

defineEmits<{
  select: [word: string];
  detail: [stat: WordStat, event: MouseEvent];
}>();
</script>
