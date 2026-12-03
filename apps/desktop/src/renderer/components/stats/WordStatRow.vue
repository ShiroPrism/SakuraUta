<template>
  <div
    role="row"
    class="grid h-11 min-w-0 cursor-pointer items-center border-b border-[var(--ok-divider)] text-sm text-[var(--ok-text-primary)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-chip-hover)]"
    :style="{ gridTemplateColumns: gridTemplate }"
    @click="$emit('detail', stat, $event)"
  >
    <div role="cell" class="min-w-0 truncate pr-2 pl-4 tabular-nums text-[var(--ok-text-muted)]" :title="String(rank)">
      {{ rank }}
    </div>
    <div role="cell" class="min-w-0 truncate px-2 font-medium text-[var(--ok-text-primary)]" :title="stat.word">
      {{ stat.word }}
    </div>
    <div
      v-if="showReading"
      role="cell"
      class="min-w-0 truncate px-2 text-[var(--ok-text-secondary)]"
      :title="stat.reading"
    >
      {{ stat.reading }}
    </div>
    <div
      v-if="showRomaji"
      role="cell"
      class="min-w-0 truncate px-2 text-xs text-[var(--ok-token-romaji)]"
      :title="stat.romaji"
    >
      {{ stat.romaji }}
    </div>
    <div role="cell" class="min-w-0 px-2">
      <span
        class="inline-block max-w-full truncate rounded-full px-2 py-0.5 align-middle text-[10px]"
        :class="posCategoryChipClass(stat.pos)"
        :title="stat.pos"
      >
        {{ formatPosLabel(stat.pos, stat.lang) }}
      </span>
    </div>
    <div role="cell" class="truncate px-2 tabular-nums text-[var(--ok-text-primary)]">{{ stat.songCount }}</div>
    <div role="cell" class="truncate px-2 tabular-nums text-[var(--ok-text-primary)]">{{ stat.tokenCount }}</div>
    <div role="cell" class="min-w-0 px-2">
      <div class="flex min-w-0 items-center gap-2">
        <div class="h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-[var(--ok-control-bg)]">
          <div
            class="h-full rounded-full bg-[var(--ok-brand)]"
            :style="{ width: `${Math.min(100, stat.percentage * 100)}%` }"
          ></div>
        </div>
        <span class="truncate text-xs tabular-nums text-[var(--ok-text-muted)]">
          {{ (stat.percentage * 100).toFixed(1) }}%
        </span>
      </div>
    </div>
    <div role="cell" class="flex justify-center px-2">
      <button
        type="button"
        :title="t('wordStats.row.searchAction')"
        :aria-label="t('wordStats.row.searchAction')"
        class="inline-grid h-7 w-7 cursor-pointer place-items-center rounded-full bg-[var(--ok-control-bg)] text-[var(--ok-text-secondary)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-control-hover)] hover:text-[var(--ok-text-primary)]"
        @click.stop="$emit('select', stat.word)"
      >
        <Search class="h-3.5 w-3.5" />
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { Search } from '@lucide/vue';
import { formatPosLabel, posCategoryChipClass } from '../../utils/tokenDisplay.js';
import type { WordStat } from '../../types/ui.js';

const { t } = useI18n();

interface Props {
  rank: number;
  stat: WordStat;
  gridTemplate: string;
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
