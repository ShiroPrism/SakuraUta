<template>
  <div ref="rootRef" class="relative">
    <button
      type="button"
      class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
      :class="
        isNonZero
          ? 'border-[var(--ok-chip-active-border)] bg-[var(--ok-chip-active-bg)] font-medium text-[var(--ok-brand-text)]'
          : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)]'
      "
      :aria-expanded="isOpen"
      aria-haspopup="dialog"
      :aria-label="t('lyrics.display.offsetTriggerAria')"
      @click="toggleOpen"
    >
      <Clock class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span class="tabular-nums">{{ triggerLabel }}</span>
    </button>

    <div
      v-if="isOpen"
      role="dialog"
      :aria-label="t('lyrics.display.temporaryOffsetTitle')"
      class="absolute bottom-full left-0 z-30 mb-2 w-[288px] rounded-[10px] border border-[var(--ok-border-strong)] bg-[var(--ok-surface-1)] p-3 text-[var(--ok-text-primary)] shadow-[0_10px_28px_rgba(0,0,0,0.14)] dark:shadow-[0_12px_32px_rgba(0,0,0,0.48)]"
    >
      <div class="flex items-center justify-between gap-2">
        <span class="text-xs font-medium text-[var(--ok-text-secondary)]">
          {{ t('lyrics.display.temporaryOffsetTitle') }}
        </span>
        <button
          type="button"
          class="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--ok-text-muted)] transition-colors duration-[var(--ok-motion-quick)] hover:bg-[var(--ok-surface-2)] hover:text-[var(--ok-text-primary)] disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
          :disabled="!isNonZero || isSaving"
          @mousedown.prevent
          @click="handleReset"
        >
          <RotateCcw class="h-3 w-3" aria-hidden="true" />
          {{ t('lyrics.display.reset') }}
        </button>
      </div>

      <div class="mt-2 flex items-center gap-2">
        <div
          class="inline-flex h-8 flex-1 items-stretch overflow-hidden rounded-md border border-[var(--ok-control-border)] bg-[var(--ok-surface-2)] focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-[var(--ok-brand)]"
        >
          <button
            type="button"
            class="grid w-7 shrink-0 cursor-pointer place-items-center border-r border-[var(--ok-control-border)] text-[var(--ok-text-secondary)] transition hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ok-brand)]"
            :aria-label="t('lyrics.display.temporaryOffsetStepMinusAria')"
            @mousedown.prevent
            @click="stepOffset(-0.1)"
          >
            <Minus class="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <input
            v-model="offsetInput"
            type="text"
            inputmode="decimal"
            role="spinbutton"
            autocomplete="off"
            spellcheck="false"
            class="h-full min-w-0 flex-1 bg-transparent px-1.5 text-center font-mono text-xs tabular-nums outline-none"
            :class="isNonZero ? 'font-medium text-[var(--ok-brand-text)]' : 'text-[var(--ok-text-primary)]'"
            :aria-label="t('lyrics.display.temporaryOffsetInputAria')"
            :aria-valuemin="-MAX_TEMPORARY_LYRIC_OFFSET_SEC"
            :aria-valuemax="MAX_TEMPORARY_LYRIC_OFFSET_SEC"
            :aria-valuenow="offsetSeconds"
            :aria-valuetext="t('lyrics.display.temporaryOffsetSeconds', { value: formattedOffset })"
            @focus="onInputFocus"
            @input="handleOffsetInput"
            @keydown.up.prevent="stepOffset(0.1)"
            @keydown.down.prevent="stepOffset(-0.1)"
            @keydown.enter.prevent="commitInput"
            @keydown.esc.prevent="cancelInputAndClose"
            @blur="onInputBlur"
          />
          <button
            type="button"
            class="grid w-7 shrink-0 cursor-pointer place-items-center border-l border-[var(--ok-control-border)] text-[var(--ok-text-secondary)] transition hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ok-brand)]"
            :aria-label="t('lyrics.display.temporaryOffsetStepPlusAria')"
            @mousedown.prevent
            @click="stepOffset(0.1)"
          >
            <Plus class="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
        <span class="shrink-0 text-xs text-[var(--ok-text-secondary)]">
          {{ t('lyrics.display.temporaryOffsetSecondsUnit') }}
        </span>
      </div>

      <div class="mt-2 grid grid-cols-6 gap-1">
        <button
          v-for="delta in QUICK_STEP_DELTAS"
          :key="delta"
          type="button"
          class="h-7 cursor-pointer rounded-md border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-1 text-[11px] tabular-nums text-[var(--ok-control-text)] transition hover:bg-[var(--ok-control-hover)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
          @mousedown.prevent
          @click="stepOffset(delta)"
        >
          {{ formatQuickStepLabel(delta) }}
        </button>
      </div>

      <p v-if="displayedError" class="mt-2 text-[11px] leading-4 text-[var(--ok-danger)]" role="alert">
        {{ displayedError }}
      </p>

      <div
        v-if="saveNotice || canUndoSave"
        class="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] leading-4 text-[var(--ok-text-secondary)]"
      >
        <span v-if="saveNotice">{{ saveNotice }}</span>
        <button
          v-if="canUndoSave"
          type="button"
          class="cursor-pointer rounded-full border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-2.5 py-0.5 text-[11px] text-[var(--ok-control-text)] transition hover:bg-[var(--ok-control-hover)] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
          :disabled="isSaving"
          @mousedown.prevent
          @click="onUndoSave"
        >
          {{ t('lyrics.metadata.undoSave') }}
        </button>
      </div>

      <div class="mt-2.5 border-t border-[var(--ok-divider)] pt-2.5">
        <button
          v-if="canSaveToSource"
          type="button"
          class="inline-flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-[var(--ok-brand)] px-3 text-xs font-semibold text-[var(--ok-brand-foreground)] transition hover:bg-[var(--ok-brand-hover)] disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
          :disabled="!isNonZero || isSaving"
          @mousedown.prevent
          @click="handleSave"
        >
          <LoaderCircle v-if="isSaving" class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          {{ isSaving ? t('lyrics.display.temporaryOffsetSaving') : t('lyrics.display.temporaryOffsetSave') }}
        </button>
        <p v-else class="text-[11px] leading-4 text-[var(--ok-text-muted)]">
          {{ t('lyrics.display.temporaryOffsetReadonlyHint') }}
        </p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { Clock, LoaderCircle, Minus, Plus, RotateCcw } from '@lucide/vue';
import {
  MAX_TEMPORARY_LYRIC_OFFSET_SEC,
  formatTemporaryLyricOffsetSeconds,
  normalizeTemporaryLyricOffset,
  parseTemporaryLyricOffsetInput
} from '../../utils/temporaryLyricOffset.js';

interface Props {
  songId: string;
  offsetSeconds: number;
  canSaveToSource: boolean;
  isSaving: boolean;
  saveError: string;
  saveNotice: string;
  canUndoSave: boolean;
  onAdjustOffset: (delta: number) => void;
  onSetOffset: (value: number) => void;
  onResetOffset: () => void;
  onSaveToSource: () => void;
  onUndoSave: () => void;
  onClearFeedback: () => void;
}

const props = defineProps<Props>();
const { t } = useI18n();

const QUICK_STEP_DELTAS = [-5, -1, -0.5, 0.5, 1, 5] as const;

const rootRef = ref<HTMLElement | null>(null);
const isOpen = ref(false);
const isInputFocused = ref(false);
const offsetInput = ref(formatTemporaryLyricOffsetSeconds(props.offsetSeconds));
const inputError = ref('');

const isNonZero = computed(() => props.offsetSeconds !== 0);
const formattedOffset = computed(() => formatTemporaryLyricOffsetSeconds(props.offsetSeconds));
const triggerLabel = computed(() =>
  isNonZero.value
    ? t('lyrics.display.temporaryOffsetSeconds', { value: formattedOffset.value })
    : t('lyrics.display.offsetTrigger')
);
const displayedError = computed(() => inputError.value || props.saveError);

const formatQuickStepLabel = (delta: number) =>
  t('lyrics.display.temporaryOffsetQuickDelta', {
    sign: delta > 0 ? '+' : '',
    value: Number.isInteger(delta) ? String(delta) : delta.toFixed(1)
  });

const syncInputFromProp = () => {
  offsetInput.value = formatTemporaryLyricOffsetSeconds(props.offsetSeconds);
};

watch(
  () => props.offsetSeconds,
  () => {
    if (!isInputFocused.value) {
      syncInputFromProp();
    }
  }
);

watch(
  () => props.songId,
  () => {
    isOpen.value = false;
    isInputFocused.value = false;
    inputError.value = '';
    syncInputFromProp();
  }
);

const toggleOpen = () => {
  isOpen.value = !isOpen.value;
  if (isOpen.value) {
    inputError.value = '';
    syncInputFromProp();
  }
};

const onInputFocus = (event: FocusEvent) => {
  isInputFocused.value = true;
  if (event.target instanceof HTMLInputElement) {
    event.target.select();
  }
};

const handleOffsetInput = () => {
  const raw = offsetInput.value.trim();
  if (!raw || raw === '+' || raw === '-' || raw.endsWith('.')) {
    return;
  }
  const parsed = parseTemporaryLyricOffsetInput(raw);
  if (parsed === null) {
    return;
  }
  inputError.value = '';
  props.onClearFeedback();
  props.onSetOffset(parsed);
};

const commitInput = (): boolean => {
  const parsed = parseTemporaryLyricOffsetInput(offsetInput.value);
  if (parsed === null) {
    inputError.value = t('lyrics.display.temporaryOffsetInvalidInput');
    syncInputFromProp();
    return false;
  }
  inputError.value = '';
  props.onClearFeedback();
  props.onSetOffset(parsed);
  offsetInput.value = formatTemporaryLyricOffsetSeconds(parsed);
  return true;
};

const onInputBlur = () => {
  isInputFocused.value = false;
  commitInput();
};

const stepOffset = (delta: number) => {
  inputError.value = '';
  props.onClearFeedback();
  const parsed = parseTemporaryLyricOffsetInput(offsetInput.value);
  const base = parsed !== null ? parsed : props.offsetSeconds;
  const nextValue = normalizeTemporaryLyricOffset(base + delta);
  props.onSetOffset(nextValue);
  offsetInput.value = formatTemporaryLyricOffsetSeconds(nextValue);
};

const handleReset = () => {
  inputError.value = '';
  props.onClearFeedback();
  props.onResetOffset();
  offsetInput.value = formatTemporaryLyricOffsetSeconds(0);
};

const handleSave = () => {
  if (!commitInput()) {
    return;
  }
  props.onSaveToSource();
};

const cancelInputAndClose = () => {
  isInputFocused.value = false;
  inputError.value = '';
  syncInputFromProp();
  isOpen.value = false;
};

const onGlobalPointerDown = (event: PointerEvent) => {
  if (!isOpen.value) {
    return;
  }
  const target = event.target;
  if (!(target instanceof Node) || !rootRef.value?.contains(target)) {
    isOpen.value = false;
  }
};

const onGlobalKeyDown = (event: KeyboardEvent) => {
  if (event.key === 'Escape' && isOpen.value) {
    cancelInputAndClose();
  }
};

onMounted(() => {
  document.addEventListener('pointerdown', onGlobalPointerDown);
  document.addEventListener('keydown', onGlobalKeyDown);
});

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onGlobalPointerDown);
  document.removeEventListener('keydown', onGlobalKeyDown);
});
</script>
