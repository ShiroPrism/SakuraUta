<template>
  <div class="mt-3 border-t border-[var(--ok-divider)] pt-3">
    <div class="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
      <div class="min-w-0 flex-1 space-y-2">
        <div class="flex flex-wrap items-center gap-2">
          <span class="text-[11px] uppercase tracking-[0.14em] text-[var(--ok-text-muted)]">{{
            t('lyrics.timeline.globalOffset')
          }}</span>
          <div
            class="inline-flex h-8 items-stretch overflow-hidden rounded-md border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-[var(--ok-brand)]"
          >
            <button
              type="button"
              class="grid w-7 cursor-pointer place-items-center border-r border-[var(--ok-control-border)] text-[var(--ok-text-secondary)] transition hover:bg-[var(--ok-control-hover)] hover:text-[var(--ok-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ok-brand)]"
              :aria-label="t('lyrics.timeline.stepMinusAria')"
              :title="t('lyrics.timeline.stepMinusTitle')"
              @mousedown.prevent
              @click="stepGlobalOffset(-100)"
            >
              <Minus class="h-3 w-3" aria-hidden="true" />
            </button>
            <input
              v-model="globalOffsetInput"
              type="text"
              inputmode="decimal"
              role="spinbutton"
              autocomplete="off"
              spellcheck="false"
              class="h-full w-[78px] min-w-0 bg-transparent px-1 text-center font-mono text-xs tabular-nums text-[var(--ok-text-primary)] outline-none"
              placeholder="0.000"
              :aria-label="t('lyrics.timeline.globalOffsetInputAria')"
              :aria-valuemin="-maxTimelineMs / 1000"
              :aria-valuemax="maxTimelineMs / 1000"
              :aria-valuenow="pendingGlobalDeltaMs / 1000"
              :aria-valuetext="formatDeltaMs(pendingGlobalDeltaMs)"
              @focus="emit('selectInputText', $event)"
              @keydown.up.prevent="stepGlobalOffset(100)"
              @keydown.down.prevent="stepGlobalOffset(-100)"
              @keydown.enter.prevent="emit('commitGlobalOffsetInput')"
              @keydown.esc.prevent="emit('resetGlobalOffsetInput')"
              @blur="emit('commitGlobalOffsetInput')"
            />
            <button
              type="button"
              class="grid w-7 cursor-pointer place-items-center border-l border-[var(--ok-control-border)] text-[var(--ok-text-secondary)] transition hover:bg-[var(--ok-control-hover)] hover:text-[var(--ok-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ok-brand)]"
              :aria-label="t('lyrics.timeline.stepPlusAria')"
              :title="t('lyrics.timeline.stepPlusTitle')"
              @mousedown.prevent
              @click="stepGlobalOffset(100)"
            >
              <Plus class="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
          <span class="text-xs text-[var(--ok-text-secondary)]">{{ t('lyrics.timeline.secondsUnit') }}</span>
        </div>

        <div class="flex flex-wrap items-center gap-1.5">
          <span class="text-[11px] uppercase tracking-[0.14em] text-[var(--ok-text-muted)]">{{
            t('lyrics.timeline.quickLabel')
          }}</span>
          <button
            v-for="delta in [-1000, -500, -300, 300, 500, 1000]"
            :key="delta"
            type="button"
            class="h-7 cursor-pointer rounded-full border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-2.5 text-[11px] tabular-nums text-[var(--ok-control-text)] transition hover:bg-[var(--ok-control-hover)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
            @mousedown.prevent
            @click="stepGlobalOffset(delta)"
          >
            {{
              t('lyrics.timeline.quickDeltaSeconds', {
                sign: delta > 0 ? '+' : '',
                value: (delta / 1000).toFixed(1)
              })
            }}
          </button>
        </div>
      </div>

      <div class="flex min-w-[220px] shrink-0 flex-col items-end gap-2">
        <div class="flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            class="inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-3 text-[11px] text-[var(--ok-control-text)] transition hover:bg-[var(--ok-control-hover)] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
            :title="t('lyrics.timeline.revertTitle')"
            :disabled="!hasTimelineDraft || isSavingTimeline"
            @mousedown.prevent
            @click="emit('revert')"
          >
            <RotateCcw class="h-3.5 w-3.5" aria-hidden="true" />
            {{ t('lyrics.timeline.revert') }}
          </button>
          <button
            type="button"
            class="inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md bg-[var(--ok-brand)] px-3.5 text-[11px] font-semibold text-[var(--ok-brand-foreground)] transition hover:bg-[var(--ok-brand-hover)] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
            :disabled="!hasTimelineDraft || isSavingTimeline"
            @mousedown.prevent
            @click="emit('save')"
          >
            <LoaderCircle v-if="isSavingTimeline" class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            {{ isSavingTimeline ? t('lyrics.timeline.saving') : t('lyrics.timeline.saveChanges') }}
          </button>
        </div>
        <p
          v-if="timelineDraftSummary"
          class="min-h-[17px] max-w-[240px] text-right text-[11px] leading-4 text-[var(--ok-brand-text)]"
        >
          {{ timelineDraftSummary }}
        </p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { LoaderCircle, Minus, Plus, RotateCcw } from '@lucide/vue';

interface Props {
  globalOffsetInput: string;
  pendingGlobalDeltaMs: number;
  maxTimelineMs: number;
  hasTimelineDraft: boolean;
  isSavingTimeline: boolean;
  timelineDraftSummary: string;
  formatDeltaMs: (deltaMs: number) => string;
}

const props = defineProps<Props>();
const { t } = useI18n();

const emit = defineEmits<{
  'update:globalOffsetInput': [value: string];
  stepGlobalOffset: [deltaMs: number];
  commitGlobalOffsetInput: [];
  resetGlobalOffsetInput: [];
  selectInputText: [event: FocusEvent];
  revert: [];
  save: [];
}>();

const globalOffsetInput = computed({
  get: () => props.globalOffsetInput,
  set: (value: string) => emit('update:globalOffsetInput', value)
});

const stepGlobalOffset = (deltaMs: number) => emit('stepGlobalOffset', deltaMs);
</script>
