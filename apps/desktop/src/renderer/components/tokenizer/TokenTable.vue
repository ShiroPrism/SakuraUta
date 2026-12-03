<template>
  <!-- 单一滚动容器，表头在其内部吸附（与 WordStatsView 同款约定） -->
  <div
    ref="scrollRef"
    class="ok-scroll min-h-0 flex-1 overflow-y-auto rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]"
    @scroll.passive="onScroll"
  >
    <table class="w-full text-left text-sm">
      <caption class="sr-only">
        {{
          t('tokenizer.table.caption')
        }}
      </caption>
      <thead>
        <tr>
          <th
            v-for="column in columns"
            :key="column.key"
            scope="col"
            class="sticky top-0 z-20 bg-[var(--ok-surface-1)] py-2.5 pr-4 text-xs font-medium text-[var(--ok-text-secondary)]"
            :class="[column.class, headerElevationClass]"
          >
            {{ column.label }}
          </th>
        </tr>
      </thead>

      <tbody class="text-[var(--ok-text-primary)]">
        <tr
          v-for="row in rows"
          :key="row.seq"
          tabindex="0"
          class="cursor-pointer border-b border-[var(--ok-divider)] transition-colors duration-[var(--ok-motion-quick)] last:border-b-0 hover:bg-[var(--ok-surface-2)] focus-visible:bg-[var(--ok-surface-2)]"
          @click="(event) => emit('select', row.token, event)"
          @keydown.enter="(event) => emit('select', row.token, event)"
        >
          <td class="py-2.5 pl-4 tabular-nums text-[var(--ok-text-muted)]">{{ row.seq }}</td>
          <td class="py-2.5 pr-4 tabular-nums text-[var(--ok-text-muted)]">{{ row.lineIndex + 1 }}</td>
          <td class="py-2.5 pr-4 font-medium">{{ row.token.surface }}</td>
          <td class="py-2.5 pr-4 text-[var(--ok-text-secondary)]">{{ row.token.base }}</td>
          <td class="py-2.5 pr-4 text-[var(--ok-token-reading)]">{{ row.token.reading || '—' }}</td>
          <td class="py-2.5 pr-4 text-[var(--ok-token-romaji)]">{{ row.token.romaji || '—' }}</td>
          <td class="py-2.5 pr-4">
            <span
              v-if="row.token.pos"
              class="inline-block rounded-full px-2 py-0.5 text-[10px]"
              :class="posCategoryChipClass(row.token.pos)"
            >
              {{ row.token.pos }}
            </span>
            <span v-else class="text-[var(--ok-text-muted)]">—</span>
          </td>
          <td class="py-2.5 pr-4 text-[var(--ok-text-muted)]">
            {{ row.token.lang ? languageLabel(row.token.lang) : '—' }}
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import type { TokenDetail } from '@shared/types/tokenization.js';
import type { TokenTableRow } from '../../composables/useTokenizer.js';
import { posCategoryChipClass } from '../../utils/tokenDisplay.js';
import { languageLabel } from '../../utils/displayLabels.js';
import { useScrollRestore } from '../../composables/useScrollRestore.js';

interface Props {
  rows: TokenTableRow[];
}

defineProps<Props>();

const emit = defineEmits<{
  select: [token: TokenDetail, event: MouseEvent | KeyboardEvent];
}>();

const { t } = useI18n();

interface ColumnDef {
  key: string;
  label: string;
  class?: string;
}

const columns = computed<ColumnDef[]>(() => [
  { key: 'seq', label: t('tokenizer.table.columns.seq'), class: 'w-14 pl-4' },
  { key: 'line', label: t('tokenizer.table.columns.line'), class: 'w-14' },
  { key: 'surface', label: t('tokenizer.table.columns.surface') },
  { key: 'base', label: t('tokenizer.table.columns.base') },
  { key: 'reading', label: t('tokenizer.table.columns.reading') },
  { key: 'romaji', label: t('tokenizer.table.columns.romaji') },
  { key: 'pos', label: t('tokenizer.table.columns.pos') },
  { key: 'lang', label: t('tokenizer.table.columns.lang'), class: 'w-16' }
]);

const scrollRef = ref<HTMLElement | null>(null);
useScrollRestore(scrollRef);
/** 表头压住内容时才加投影，静止时保持平面 */
const isScrolled = ref(false);

const headerElevationClass = computed(() =>
  isScrolled.value
    ? 'shadow-[0_8px_16px_-12px_rgba(0,0,0,0.75),inset_0_-1px_0_var(--ok-border)]'
    : 'shadow-[inset_0_-1px_0_var(--ok-border)]'
);

const onScroll = (): void => {
  const element = scrollRef.value;
  if (!element) {
    return;
  }
  isScrolled.value = element.scrollTop > 0;
};
</script>
