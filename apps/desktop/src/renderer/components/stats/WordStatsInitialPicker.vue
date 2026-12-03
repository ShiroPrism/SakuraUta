<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <Button
        ref="triggerRef"
        variant="secondary"
        class="border-[var(--ok-border-strong)] font-normal data-[state=open]:bg-[var(--ok-surface-3)]"
        :aria-expanded="open"
        aria-haspopup="dialog"
        :aria-label="t('wordStats.initialPicker.ariaPrefix', { selected: selectedLabel })"
      >
        <CaseSensitive class="size-3.5 shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
        <span class="min-w-[2.5em] text-left">{{ triggerLabel }}</span>
        <ChevronDown
          class="size-3.5 shrink-0 text-[var(--ok-text-muted)] transition-transform duration-[var(--ok-motion-base)] ease-[var(--ok-ease)]"
          :class="open ? 'rotate-180' : ''"
          aria-hidden="true"
        />
      </Button>
    </PopoverTrigger>

    <PopoverContent class="w-[264px] p-2" @close-auto-focus="onCloseAutoFocus">
      <div ref="contentRef" @keydown="onKeydown">
        <div class="flex items-center justify-between gap-2 px-1">
          <p class="min-w-0 truncate text-xs font-medium text-[var(--ok-text-secondary)]">
            {{
              t('wordStats.initialPicker.filterByPrefix', {
                kind: t(`wordStats.initialPicker.kinds.${language}`)
              })
            }}
          </p>
          <div class="flex shrink-0 items-center gap-1">
            <button
              type="button"
              data-initial-option
              :data-initial-index="optionIndex(null)"
              :tabindex="focusedIndex === optionIndex(null) ? 0 : -1"
              class="h-8 cursor-pointer rounded-md border px-2 text-xs transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden"
              :class="specialOptionClass(null)"
              :aria-pressed="modelValue === null"
              @click="selectOption(null)"
            >
              {{ t('wordStats.initialPicker.all') }}
            </button>
            <button
              v-if="language !== 'en'"
              type="button"
              data-initial-option
              :data-initial-index="optionIndex(WORD_STATS_OTHER_INITIAL)"
              :tabindex="focusedIndex === optionIndex(WORD_STATS_OTHER_INITIAL) ? 0 : -1"
              class="h-8 cursor-pointer rounded-md border px-2 text-xs transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden"
              :class="specialOptionClass(WORD_STATS_OTHER_INITIAL)"
              :aria-pressed="modelValue === WORD_STATS_OTHER_INITIAL"
              @click="selectOption(WORD_STATS_OTHER_INITIAL)"
            >
              {{ t('wordStats.initialPicker.other') }}
            </button>
          </div>
        </div>

        <div
          class="mt-2 grid gap-1"
          :class="language === 'ja' || language === 'ko' ? 'grid-cols-5' : 'grid-cols-6'"
          role="group"
          :aria-label="
            language === 'ja'
              ? t('wordStats.initialPicker.groupAria.ja')
              : language === 'ko'
                ? t('wordStats.initialPicker.groupAria.ko')
                : t('wordStats.initialPicker.groupAria.latin')
          "
        >
          <template v-for="(row, rowIndex) in gridRows" :key="rowIndex">
            <template v-for="(value, columnIndex) in row" :key="`${rowIndex}:${columnIndex}`">
              <button
                v-if="value"
                type="button"
                data-initial-option
                :data-initial-index="optionIndex(value)"
                :tabindex="focusedIndex === optionIndex(value) ? 0 : -1"
                class="h-9 min-w-0 cursor-pointer rounded-md text-sm transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden"
                :class="optionClass(value)"
                :aria-pressed="modelValue === value"
                @click="selectOption(value)"
              >
                {{ value }}
              </button>
              <span v-else aria-hidden="true"></span>
            </template>
          </template>
        </div>
      </div>
    </PopoverContent>
  </Popover>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch, type ComponentPublicInstance } from 'vue';
import { useI18n } from 'vue-i18n';
import { CaseSensitive, ChevronDown } from '@lucide/vue';
import { WORD_STATS_EN_INITIALS, WORD_STATS_KO_INITIALS, WORD_STATS_OTHER_INITIAL } from '@okashi/core';
import type { WordStatsLanguage } from '@shared/types/wordStats.js';
import { Button } from '../ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import { buildEnInitialGrid, buildJaInitialGrid, buildKoInitialGrid } from '../../utils/wordStatsInitialGrid.js';

interface Props {
  modelValue: string | null;
  language: WordStatsLanguage;
}

const props = defineProps<Props>();
const { t } = useI18n();
const emit = defineEmits<{
  'update:modelValue': [value: string | null];
}>();

const JA_ROWS = buildJaInitialGrid();
const EN_ROWS = buildEnInitialGrid();
const KO_ROWS = buildKoInitialGrid();

const open = ref(false);
const focusedIndex = ref(0);
const contentRef = ref<HTMLElement | null>(null);
const triggerRef = ref<ComponentPublicInstance | null>(null);

const specialValues = computed<Array<string | null>>(() =>
  props.language === 'en' ? [null] : [null, WORD_STATS_OTHER_INITIAL]
);

const gridValues = computed<string[]>(() => {
  if (props.language === 'ja') {
    return JA_ROWS.flat().filter((value): value is string => value !== null);
  }
  if (props.language === 'ko') {
    return [...WORD_STATS_KO_INITIALS];
  }
  return [...WORD_STATS_EN_INITIALS];
});

const flatOptions = computed<Array<string | null>>(() => [...specialValues.value, ...gridValues.value]);

const gridRows = computed<Array<Array<string | null>>>(() => {
  if (props.language === 'ja') {
    return JA_ROWS;
  }
  if (props.language === 'ko') {
    return KO_ROWS.map((row) => [...row]);
  }
  return EN_ROWS.map((row) => [...row]);
});

const triggerLabel = computed(() => {
  if (props.modelValue === null) {
    return t('wordStats.initialPicker.triggerDefault');
  }
  return props.modelValue === WORD_STATS_OTHER_INITIAL ? t('wordStats.initialPicker.other') : props.modelValue;
});

const selectedLabel = computed(() => {
  if (props.modelValue === null) {
    return t('wordStats.initialPicker.all');
  }
  return props.modelValue === WORD_STATS_OTHER_INITIAL ? t('wordStats.initialPicker.other') : props.modelValue;
});

const optionIndex = (value: string | null): number => flatOptions.value.indexOf(value);

const selectedIndex = (): number => {
  const index = optionIndex(props.modelValue);
  return index >= 0 ? index : 0;
};

const optionClass = (value: string | null): string =>
  props.modelValue === value
    ? 'border border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)] px-2 font-medium text-[var(--ok-brand-text)]'
    : 'border border-transparent px-2 text-[var(--ok-text-primary)] hover:bg-[var(--ok-surface-3)]';

const specialOptionClass = (value: string | null): string =>
  props.modelValue === value
    ? 'border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)] font-medium text-[var(--ok-brand-text)]'
    : 'border-transparent text-[var(--ok-text-secondary)] hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)]';

const optionButtons = (): HTMLButtonElement[] => [
  ...(contentRef.value?.querySelectorAll<HTMLButtonElement>('[data-initial-option]') ?? [])
];

const focusOption = async (index: number): Promise<void> => {
  const buttons = optionButtons();
  const target = buttons[index];
  if (!target) {
    return;
  }
  focusedIndex.value = index;
  target.focus();
};

const focusTrigger = (): void => {
  const element = triggerRef.value?.$el;
  if (element instanceof HTMLElement) {
    element.focus();
  }
};

const closeAndFocusTrigger = (): void => {
  open.value = false;
  void nextTick(focusTrigger);
};

const selectOption = (value: string | null): void => {
  emit('update:modelValue', value);
  closeAndFocusTrigger();
};

const gridPosition = (value: string): { row: number; column: number } | null => {
  for (let row = 0; row < gridRows.value.length; row += 1) {
    const column = gridRows.value[row].indexOf(value);
    if (column >= 0) {
      return { row, column };
    }
  }
  return null;
};

const valueAt = (row: number, column: number): string | null => gridRows.value[row]?.[column] ?? null;

const findHorizontal = (row: number, fromColumn: number, step: -1 | 1): string | null => {
  for (let column = fromColumn + step; column >= 0 && column < gridRows.value[row].length; column += step) {
    const value = valueAt(row, column);
    if (value) {
      return value;
    }
  }
  return null;
};

const findVertical = (column: number, fromRow: number, step: -1 | 1): string | null => {
  for (let row = fromRow + step; row >= 0 && row < gridRows.value.length; row += step) {
    const value = valueAt(row, column);
    if (value) {
      return value;
    }
  }
  return null;
};

const onKeydown = (event: KeyboardEvent): void => {
  if (event.key === 'Escape') {
    event.preventDefault();
    closeAndFocusTrigger();
    return;
  }

  const buttons = optionButtons();
  const activeIndex = buttons.indexOf(document.activeElement as HTMLButtonElement);
  const current = activeIndex >= 0 ? activeIndex : focusedIndex.value;
  const special = specialValues.value;
  const grid = gridValues.value;
  const inSpecial = current >= 0 && current < special.length;
  let nextValue: string | null | undefined;

  if (event.key === 'Home') {
    nextValue = special.length > 0 ? special[0] : grid[0];
  } else if (event.key === 'End') {
    nextValue = grid[grid.length - 1];
  } else if (event.key === 'ArrowRight') {
    if (inSpecial) {
      nextValue = special[current + 1];
    } else {
      const value = grid[current - special.length];
      const position = value ? gridPosition(value) : null;
      if (position) {
        nextValue = findHorizontal(position.row, position.column, 1) ?? undefined;
      }
    }
  } else if (event.key === 'ArrowLeft') {
    if (inSpecial) {
      nextValue = current > 0 ? special[current - 1] : undefined;
    } else {
      const value = grid[current - special.length];
      const position = value ? gridPosition(value) : null;
      if (position) {
        nextValue = findHorizontal(position.row, position.column, -1) ?? undefined;
      }
    }
  } else if (event.key === 'ArrowDown') {
    if (inSpecial) {
      nextValue = grid[0];
    } else {
      const value = grid[current - special.length];
      const position = value ? gridPosition(value) : null;
      if (position) {
        nextValue = findVertical(position.column, position.row, 1) ?? undefined;
      }
    }
  } else if (event.key === 'ArrowUp') {
    if (inSpecial) {
      nextValue = undefined;
    } else {
      const value = grid[current - special.length];
      const position = value ? gridPosition(value) : null;
      if (position) {
        nextValue = findVertical(position.column, position.row, -1) ?? (position.row === 0 ? special[0] : undefined);
      }
    }
  } else {
    return;
  }

  event.preventDefault();
  if (nextValue === undefined) {
    return;
  }
  const next = optionIndex(nextValue);
  if (next >= 0) {
    void focusOption(next);
  }
};

const onCloseAutoFocus = (event: Event): void => {
  event.preventDefault();
  void nextTick(focusTrigger);
};

watch(open, (isOpen) => {
  if (!isOpen) {
    return;
  }
  focusedIndex.value = selectedIndex();
  void nextTick(() => focusOption(focusedIndex.value));
});

watch(
  () => props.language,
  () => {
    focusedIndex.value = selectedIndex();
  }
);
</script>
