<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <Button
        ref="triggerRef"
        variant="quiet"
        :aria-expanded="open"
        aria-haspopup="dialog"
        :aria-label="`首字筛选：${triggerLabel}`"
      >
        <Languages class="size-3.5 shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
        <span class="min-w-[2.5em] text-left">{{ triggerLabel }}</span>
        <ChevronDown
          class="size-3.5 shrink-0 text-[var(--ok-text-muted)] transition-transform duration-[var(--ok-motion-base)] ease-[var(--ok-ease)]"
          :class="open ? 'rotate-180' : ''"
          aria-hidden="true"
        />
      </Button>
    </PopoverTrigger>

    <PopoverContent class="w-[292px] p-2" @close-auto-focus="onCloseAutoFocus">
      <div ref="contentRef" @keydown="onKeydown">
        <p class="mb-2 px-1 text-xs font-medium text-[var(--ok-text-secondary)]">
          按{{ language === 'ja' ? '读音首字' : '首字母' }}筛选
        </p>

        <button
          type="button"
          data-initial-option
          :data-initial-index="0"
          :tabindex="focusedIndex === 0 ? 0 : -1"
          class="mb-2 h-8 w-full cursor-pointer rounded-md text-left text-sm transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden"
          :class="optionClass(null)"
          @click="selectOption(null)"
        >
          全部
        </button>

        <div
          class="grid gap-1"
          :class="language === 'ja' ? 'grid-cols-5' : 'grid-cols-6'"
          role="group"
          :aria-label="language === 'ja' ? '五十音首字' : 'A 到 Z 首字母'"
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
                @click="selectOption(value)"
              >
                {{ value }}
              </button>
              <span v-else aria-hidden="true"></span>
            </template>
          </template>
        </div>

        <button
          v-if="language === 'ja'"
          type="button"
          data-initial-option
          :data-initial-index="flatOptions.length - 1"
          :tabindex="focusedIndex === flatOptions.length - 1 ? 0 : -1"
          class="mt-2 h-8 w-full cursor-pointer rounded-md text-left text-sm transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden"
          :class="optionClass('other')"
          @click="selectOption('other')"
        >
          其他
        </button>
      </div>
    </PopoverContent>
  </Popover>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch, type ComponentPublicInstance } from 'vue';
import { ChevronDown, Languages } from '@lucide/vue';
import { WORD_STATS_EN_INITIALS, WORD_STATS_OTHER_INITIAL } from '@okashi/core';
import type { WordStatsLanguage } from '@shared/types/wordStats.js';
import { Button } from '../ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import { buildEnInitialGrid, buildJaInitialGrid } from '../../utils/wordStatsInitialGrid.js';

interface Props {
  modelValue: string | null;
  language: WordStatsLanguage;
}

const props = defineProps<Props>();
const emit = defineEmits<{
  'update:modelValue': [value: string | null];
}>();

const JA_ROWS = buildJaInitialGrid();
const EN_ROWS = buildEnInitialGrid();

const open = ref(false);
const focusedIndex = ref(0);
const contentRef = ref<HTMLElement | null>(null);
const triggerRef = ref<ComponentPublicInstance | null>(null);

const flatOptions = computed<Array<string | null>>(() => [
  null,
  ...(props.language === 'ja'
    ? JA_ROWS.flat().filter((value): value is string => value !== null)
    : [...WORD_STATS_EN_INITIALS]),
  ...(props.language === 'ja' ? [WORD_STATS_OTHER_INITIAL] : [])
]);

const gridRows = computed<Array<Array<string | null>>>(() =>
  props.language === 'ja' ? JA_ROWS : EN_ROWS.map((row) => [...row])
);

const triggerLabel = computed(() => {
  if (props.modelValue === null) {
    return '首字';
  }
  return props.modelValue === WORD_STATS_OTHER_INITIAL ? '其他' : props.modelValue;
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
  const otherIndex = props.language === 'ja' ? flatOptions.value.length - 1 : -1;
  let nextValue: string | null | undefined;

  if (event.key === 'Home') {
    nextValue = null;
  } else if (event.key === 'End') {
    nextValue = otherIndex >= 0 ? WORD_STATS_OTHER_INITIAL : 'Z';
  } else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
    if (current === 0) {
      nextValue = flatOptions.value[1] ?? null;
    } else if (current === otherIndex) {
      nextValue = undefined;
    } else {
      const value = flatOptions.value[current];
      const position = value ? gridPosition(value) : null;
      if (position) {
        const found =
          event.key === 'ArrowDown'
            ? findVertical(position.column, position.row, 1)
            : findHorizontal(position.row, position.column, 1);
        nextValue = found ?? undefined;
      }
    }
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
    if (current === 0) {
      nextValue = undefined;
    } else if (current === otherIndex) {
      nextValue = flatOptions.value[otherIndex - 1] ?? null;
    } else {
      const value = flatOptions.value[current];
      const position = value ? gridPosition(value) : null;
      if (position) {
        const found =
          event.key === 'ArrowUp'
            ? findVertical(position.column, position.row, -1)
            : findHorizontal(position.row, position.column, -1);
        nextValue = found ?? undefined;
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
