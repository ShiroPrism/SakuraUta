<template>
  <div
    class="flex h-full min-h-0 min-w-0 max-w-full flex-col"
    data-testid="grammar-block-detail"
    :data-grammar-detail-block-id="block.block.blockId"
    role="region"
    :aria-labelledby="headingId"
  >
    <header
      class="flex min-h-[48px] shrink-0 flex-wrap items-center gap-x-2.5 gap-y-2 border-b border-[var(--ok-divider)] bg-[var(--ok-surface-1)] px-4 py-2"
    >
      <button
        type="button"
        class="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--ok-border)] bg-transparent px-2.5 text-[12px] text-[var(--ok-text-secondary)] transition-colors duration-[var(--ok-motion-quick)] hover:bg-[var(--ok-surface-2)] hover:text-[var(--ok-text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)]"
        @click="$emit('back')"
      >
        <ArrowLeft :size="14" aria-hidden="true" />
        {{ t('grammar.detail.backToList') }}
      </button>

      <div class="inline-flex shrink-0 items-center overflow-hidden rounded-lg border border-[var(--ok-border)]">
        <button
          type="button"
          data-grammar-prev-block
          class="inline-flex h-8 w-8 cursor-pointer items-center justify-center border-r border-[var(--ok-border)] bg-transparent text-[var(--ok-text-secondary)] transition-colors duration-[var(--ok-motion-quick)] hover:bg-[var(--ok-surface-2)] hover:text-[var(--ok-text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ok-brand)] disabled:cursor-not-allowed disabled:text-[var(--ok-text-disabled)] disabled:hover:bg-transparent"
          :disabled="!hasPrevious"
          :aria-label="t('grammar.detail.prevBlock')"
          :title="t('grammar.detail.prevBlock')"
          @click="$emit('previous')"
        >
          <ChevronLeft :size="15" aria-hidden="true" />
        </button>
        <button
          type="button"
          data-grammar-next-block
          class="inline-flex h-8 w-8 cursor-pointer items-center justify-center bg-transparent text-[var(--ok-text-secondary)] transition-colors duration-[var(--ok-motion-quick)] hover:bg-[var(--ok-surface-2)] hover:text-[var(--ok-text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ok-brand)] disabled:cursor-not-allowed disabled:text-[var(--ok-text-disabled)] disabled:hover:bg-transparent"
          :disabled="!hasNext"
          :aria-label="t('grammar.detail.nextBlock')"
          :title="t('grammar.detail.nextBlock')"
          @click="$emit('next')"
        >
          <ChevronRight :size="15" aria-hidden="true" />
        </button>
      </div>

      <div class="min-w-[min(160px,100%)] flex-1" aria-live="polite">
        <div class="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
          <h2
            :id="headingId"
            ref="heading"
            tabindex="-1"
            class="min-w-0 text-[16px] font-semibold tabular-nums text-[var(--ok-text-primary)] [overflow-wrap:anywhere] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)]"
          >
            {{ title }}
          </h2>
          <span class="shrink-0 text-[12px] tabular-nums text-[var(--ok-text-muted)]">
            {{ blockRangeLabel }}
          </span>
          <span
            v-if="sharedSpanCue"
            data-grammar-shared-span-cue
            class="shrink-0 text-[11px] tabular-nums text-[var(--ok-text-muted)]"
          >
            {{ sharedSpanCue }}
          </span>
          <span
            v-if="overlaps"
            class="inline-flex shrink-0 items-center gap-1 text-[11px] text-[var(--ok-text-secondary)]"
          >
            <Layers :size="12" aria-hidden="true" />
            {{ t('grammar.detail.overlap') }}
          </span>
        </div>
      </div>

      <div class="ml-auto flex shrink-0 items-center gap-2">
        <span class="flex h-8 w-[76px] shrink-0 items-center justify-end text-[11px] tabular-nums" aria-live="polite">
          <span
            v-if="isPreviewPending"
            class="inline-flex items-center gap-1 whitespace-nowrap text-[var(--ok-text-primary)]"
            role="status"
          >
            <LoaderCircle :size="12" aria-hidden="true" />
            {{ t('grammar.detail.previewPending') }}
          </span>
          <span
            v-else-if="isPreviewing"
            class="inline-flex items-center gap-1 whitespace-nowrap text-[var(--ok-text-primary)]"
            role="status"
          >
            <Headphones :size="12" aria-hidden="true" />
            {{ t('grammar.detail.previewing') }}
          </span>
          <span
            v-else-if="showPlaybackCue"
            class="inline-flex items-center gap-1 whitespace-nowrap text-[var(--ok-brand-text)]"
            role="status"
          >
            <Volume2 :size="12" aria-hidden="true" />
            {{ t('grammar.detail.currentBlock') }}
          </span>
          <span v-else-if="previewDisabled" class="whitespace-nowrap text-[var(--ok-text-muted)]">
            {{ t('grammar.detail.invalidRange') }}
          </span>
        </span>

        <button
          type="button"
          class="inline-flex h-8 w-[88px] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-2 text-[12px] text-[var(--ok-text-primary)] transition-colors duration-[var(--ok-motion-quick)] hover:bg-[var(--ok-surface-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)] disabled:cursor-not-allowed disabled:text-[var(--ok-text-disabled)] disabled:hover:bg-[var(--ok-surface-2)]"
          :disabled="previewDisabled"
          :aria-pressed="isPreviewing || isPreviewPending"
          :aria-label="previewDisabled ? t('grammar.detail.previewDisabledAria') : undefined"
          :title="previewDisabled ? t('grammar.detail.previewDisabledTitle') : undefined"
          @click="$emit('toggle-preview', block.block.blockId)"
        >
          <Square v-if="isPreviewing || isPreviewPending" :size="13" aria-hidden="true" />
          <Headphones v-else :size="13" aria-hidden="true" />
          {{ isPreviewing || isPreviewPending ? t('grammar.detail.stopPreview') : t('grammar.detail.listenBlock') }}
        </button>
      </div>
    </header>

    <div
      ref="scrollBody"
      class="ok-scroll min-h-0 min-w-0 max-w-full flex-1 overflow-y-auto px-4 py-4 select-text"
      data-grammar-detail-scroll
    >
      <div
        class="grammar-reading-grid min-w-0 max-w-full"
        :class="hideSource ? 'grammar-reading-grid--meaning-only' : ''"
      >
        <section
          class="grammar-source-section min-w-0 max-w-full"
          :class="sourceVisuallyHidden ? 'opacity-0' : ''"
          aria-labelledby="grammar-source-heading"
        >
          <h3
            id="grammar-source-heading"
            class="text-[12px] font-semibold tracking-[0.08em] text-[var(--ok-brand-text)]"
          >
            {{ t('grammar.detail.sourceHeading') }}
          </h3>
          <ol class="mt-2.5 space-y-2" :aria-label="t('grammar.detail.sourceListAria')">
            <li
              v-for="line in block.sourceLines"
              :key="line.lineId"
              class="grid min-w-0 max-w-full grid-cols-[minmax(0,1fr)_56px] items-baseline gap-2 whitespace-pre-wrap text-[16px] font-normal leading-[26px] [overflow-wrap:anywhere]"
              :class="currentLineId === line.lineId ? 'text-[var(--ok-brand-text)]' : 'text-[var(--ok-text-primary)]'"
              :aria-current="currentLineId === line.lineId ? 'true' : undefined"
              :data-grammar-source-line-id="line.lineId"
            >
              <span
                class="focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)] min-w-0 max-w-full whitespace-pre-wrap [overflow-wrap:anywhere] grammar-source-line-text"
                :class="linePlaybackEnabled ? 'cursor-pointer' : ''"
                :role="linePlaybackEnabled ? 'button' : undefined"
                :tabindex="linePlaybackEnabled ? 0 : undefined"
                @click="playSourceLine(line.lineId, $event)"
                @keydown.enter.prevent="playSourceLine(line.lineId)"
                @keydown.space.prevent="playSourceLine(line.lineId)"
              >
                {{ line.text }}
              </span>
              <span class="flex h-4 items-baseline justify-end text-[12px] leading-4">
                <span v-if="currentLineId === line.lineId" class="inline-flex items-baseline gap-1 whitespace-nowrap">
                  <Volume2 :size="12" class="self-center" aria-hidden="true" />
                  {{ isPreviewPending ? t('grammar.detail.startLine') : t('grammar.detail.currentLine') }}
                </span>
              </span>
            </li>
          </ol>
        </section>

        <section class="grammar-reading-meaning min-w-0 max-w-full" aria-labelledby="grammar-meaning-heading">
          <h3
            id="grammar-meaning-heading"
            class="text-[12px] font-semibold tracking-[0.08em] text-[var(--ok-brand-text)]"
          >
            {{ t('grammar.detail.meaningHeading') }}
          </h3>
          <p
            class="mt-2.5 min-w-0 max-w-full whitespace-pre-wrap text-[16px] leading-[26px] text-[var(--ok-text-secondary)] [overflow-wrap:anywhere]"
          >
            {{ block.block.meaning }}
          </p>
        </section>
      </div>

      <div
        v-if="blockLabels.length > 0 || readableRegister"
        class="mt-5 flex min-w-0 max-w-full flex-wrap items-center gap-x-3 gap-y-1 border-t border-[var(--ok-divider)] pt-4"
      >
        <span v-if="readableRegister" class="text-[12px] text-[var(--ok-text-muted)]">
          {{ t('grammar.detail.registerLabel', { register: readableRegister }) }}
        </span>
        <span
          v-for="(label, labelIndex) in blockLabels"
          :key="`${label.raw}-${labelIndex}`"
          class="min-w-0 text-[12px] text-[var(--ok-text-secondary)] [overflow-wrap:anywhere]"
        >
          {{ label.text }}
        </span>
      </div>

      <section
        v-if="block.phrases.length > 0"
        class="mt-5 min-w-0 max-w-full border-t border-[var(--ok-divider)] pt-4"
        aria-labelledby="grammar-structure-heading"
      >
        <h3 id="grammar-structure-heading" class="text-[12px] font-semibold text-[var(--ok-brand-text)]">
          {{ t('grammar.detail.structureHeading') }}
        </h3>
        <article
          v-for="phrase in block.phrases"
          :key="phrase.phrase.phraseId"
          class="mt-3 min-w-0 max-w-full border-t border-[var(--ok-divider)] pt-3 first:border-t-0 first:pt-0"
        >
          <div class="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
            <p
              class="min-w-0 text-[16px] font-medium leading-6 [overflow-wrap:anywhere]"
              :class="phraseIsActive(phrase) ? 'text-[var(--ok-brand-text)]' : 'text-[var(--ok-text-primary)]'"
            >
              <span
                v-for="(segment, segmentIndex) in phrase.surfaceSegments"
                :key="segmentIndex"
                :class="
                  phrase.phrase.sourceSegments.some((source) => source.lineId === currentLineId)
                    ? 'text-[var(--ok-brand-text)]'
                    : undefined
                "
              >
                {{ segment.text }}
              </span>
            </p>
            <span
              class="inline-flex shrink-0 items-center rounded-md bg-[var(--ok-brand-subtle)] px-1.5 py-0.5 text-[11px] font-medium leading-4 text-[var(--ok-brand-text)]"
            >
              {{ grammarPhraseKindLabel(phrase.phrase.kind) }}
            </span>
            <span
              v-if="grammarRoleText(phrase.phrase.role)"
              class="min-w-0 text-[14px] text-[var(--ok-text-secondary)] [overflow-wrap:anywhere]"
            >
              {{ grammarRoleText(phrase.phrase.role) }}
            </span>
          </div>
          <p
            class="mt-1.5 min-w-0 max-w-full whitespace-pre-wrap text-[16px] leading-[26px] text-[var(--ok-text-secondary)] [overflow-wrap:anywhere]"
          >
            {{ phrase.phrase.explanation }}
          </p>
          <p
            v-if="hasGrammarText(phrase.phrase.gloss)"
            class="mt-1 min-w-0 max-w-full whitespace-pre-wrap text-[16px] leading-[26px] text-[var(--ok-text-secondary)] [overflow-wrap:anywhere]"
          >
            {{ t('grammar.detail.glossLabel', { gloss: phrase.phrase.gloss }) }}
          </p>
          <p
            v-if="hasGrammarText(phrase.phrase.notes)"
            class="mt-1 min-w-0 max-w-full whitespace-pre-wrap text-[16px] leading-[26px] text-[var(--ok-text-secondary)] [overflow-wrap:anywhere]"
          >
            {{ phrase.phrase.notes }}
          </p>
          <p
            v-if="phrase.phrase.alternatives?.length"
            class="mt-1 min-w-0 max-w-full text-[16px] leading-[26px] text-[var(--ok-text-muted)] [overflow-wrap:anywhere]"
          >
            {{
              t('grammar.detail.alternativesLabel', {
                items: phrase.phrase.alternatives.join(t('grammar.detail.alternativeJoiner'))
              })
            }}
          </p>
          <div
            v-if="phrase.sourceLines.length > 1"
            class="mt-2 min-w-0 max-w-full border-t border-[var(--ok-divider)] pt-2"
          >
            <p class="text-[12px] tracking-[0.08em] text-[var(--ok-text-muted)]">
              {{ t('grammar.detail.crossLineSource') }}
            </p>
            <p
              v-for="sourceLine in phrase.sourceLines"
              :key="sourceLine.lineId"
              class="mt-1 min-w-0 whitespace-pre-wrap text-[16px] leading-[26px] [overflow-wrap:anywhere]"
              :class="
                sourceLine.lineId === currentLineId ? 'text-[var(--ok-brand-text)]' : 'text-[var(--ok-text-secondary)]'
              "
            >
              {{ sourceLine.segmentText }}
            </p>
          </div>
          <div v-if="visibleGrammarLabels(phrase.labels).length > 0" class="mt-2 flex min-w-0 flex-wrap gap-1.5">
            <span
              v-for="(label, labelIndex) in visibleGrammarLabels(phrase.labels)"
              :key="`${label.raw}-${labelIndex}`"
              class="min-w-0 text-[12px] text-[var(--ok-text-secondary)] [overflow-wrap:anywhere]"
            >
              {{ label.text }}
            </span>
          </div>
        </article>
      </section>

      <section
        v-if="hasGrammarText(block.block.notes) || block.notes.length > 0"
        class="mt-5 min-w-0 max-w-full border-t border-[var(--ok-divider)] pt-4"
        aria-labelledby="grammar-notes-heading"
      >
        <h3 id="grammar-notes-heading" class="text-[12px] font-semibold text-[var(--ok-brand-text)]">
          {{ t('grammar.detail.notesHeading') }}
        </h3>
        <p
          v-if="hasGrammarText(block.block.notes)"
          class="mt-2 min-w-0 max-w-full whitespace-pre-wrap text-[16px] leading-[26px] text-[var(--ok-text-secondary)] [overflow-wrap:anywhere]"
        >
          {{ block.block.notes }}
        </p>
        <article
          v-for="note in block.notes"
          :key="note.noteId"
          class="mt-3 min-w-0 max-w-full border-t border-[var(--ok-divider)] pt-3 first:border-t-0 first:pt-0"
        >
          <p
            class="min-w-0 max-w-full whitespace-pre-wrap text-[16px] leading-[26px] text-[var(--ok-text-secondary)] [overflow-wrap:anywhere]"
          >
            {{ note.explanation }}
          </p>
          <p
            v-if="note.scope.phraseId"
            class="mt-1 min-w-0 text-[12px] text-[var(--ok-text-muted)] [overflow-wrap:anywhere]"
          >
            {{ t('grammar.detail.relatedStructureLabel', { surface: phraseSurface(note.scope.phraseId) }) }}
          </p>
          <div
            v-if="visibleGrammarLabels(noteLabels(note.labels)).length > 0"
            class="mt-2 flex min-w-0 flex-wrap gap-1.5"
          >
            <span
              v-for="(label, labelIndex) in visibleGrammarLabels(noteLabels(note.labels))"
              :key="`${label.raw}-${labelIndex}`"
              class="min-w-0 text-[12px] text-[var(--ok-text-secondary)] [overflow-wrap:anywhere]"
            >
              {{ label.text }}
            </span>
          </div>
        </article>
      </section>

      <section
        v-if="block.uncertainties.length > 0 || block.relations.length > 0"
        class="mt-5 min-w-0 max-w-full border-t border-[var(--ok-divider)] pt-4"
        aria-labelledby="grammar-context-heading"
      >
        <h3 id="grammar-context-heading" class="text-[12px] font-semibold text-[var(--ok-brand-text)]">
          {{ t('grammar.detail.contextHeading') }}
        </h3>

        <article
          v-for="uncertainty in block.uncertainties"
          :key="uncertainty.uncertaintyId"
          class="mt-3 min-w-0 max-w-full border-t border-[var(--ok-divider)] pt-3 first:border-t-0 first:pt-0"
        >
          <p class="text-[12px] text-[var(--ok-text-muted)]">
            {{ grammarUncertaintyKindLabel(uncertainty.kind) }}
          </p>
          <p
            class="mt-1 min-w-0 max-w-full whitespace-pre-wrap text-[16px] leading-[26px] text-[var(--ok-text-secondary)] [overflow-wrap:anywhere]"
          >
            {{ uncertainty.message }}
          </p>
          <p
            v-if="uncertainty.alternatives.length > 0"
            class="mt-1 min-w-0 max-w-full whitespace-pre-wrap text-[16px] leading-[26px] text-[var(--ok-text-secondary)] [overflow-wrap:anywhere]"
          >
            {{
              t('grammar.detail.uncertaintyAlternativesLabel', {
                items: uncertainty.alternatives.join(t('grammar.detail.alternativeJoiner'))
              })
            }}
          </p>
        </article>

        <article
          v-for="relation in block.relations"
          :key="relation.relation.relationId"
          class="mt-3 min-w-0 max-w-full border-t border-[var(--ok-divider)] pt-3 first:border-t-0 first:pt-0"
        >
          <p class="flex min-w-0 flex-wrap items-center gap-2 text-[14px] font-medium text-[var(--ok-text-primary)]">
            <span class="min-w-0 [overflow-wrap:anywhere]">{{ relation.fromSurface }}</span>
            <span class="text-[var(--ok-text-muted)]" aria-hidden="true">→</span>
            <span class="min-w-0 [overflow-wrap:anywhere]">{{ relation.toSurface }}</span>
          </p>
          <p
            v-if="relation.relation.explanation"
            class="mt-1 min-w-0 max-w-full whitespace-pre-wrap text-[16px] leading-[26px] text-[var(--ok-text-secondary)] [overflow-wrap:anywhere]"
          >
            {{ relation.relation.explanation }}
          </p>
          <div v-if="visibleGrammarLabels(relation.labels).length > 0" class="mt-2 flex min-w-0 flex-wrap gap-1.5">
            <span
              v-for="(label, labelIndex) in visibleGrammarLabels(relation.labels)"
              :key="`${label.raw}-${labelIndex}`"
              class="min-w-0 text-[12px] text-[var(--ok-text-secondary)] [overflow-wrap:anywhere]"
            >
              {{ label.text }}
            </span>
          </div>
        </article>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ArrowLeft, ChevronLeft, ChevronRight, Headphones, Layers, LoaderCircle, Square, Volume2 } from '@lucide/vue';
import type { GrammarLabel } from '@okashi/core';
import type { GrammarBlockPresentation } from '../utils/grammarPanel.js';
import {
  grammarPhraseKindLabel,
  grammarRoleText,
  grammarUncertaintyKindLabel,
  hasGrammarText,
  presentGrammarLabels,
  presentGrammarRegister,
  visibleGrammarLabels
} from '../utils/grammarPanel.js';
import { findLineIndexAtOrBefore } from '../utils/lyricLines.js';
import { formatTime } from '../utils/playbackTime.js';

interface Props {
  block: GrammarBlockPresentation;
  ordinal: number;
  hasPrevious: boolean;
  hasNext: boolean;
  overlaps: boolean;
  sharedSpanCue: string | null;
  playbackCueSuppressed: boolean;
  isPreviewing: boolean;
  isPreviewPending: boolean;
  pendingLineId: string | null;
  shadowPlaybackTime: number | null;
  pinnedPreviewLineTime: number | null;
  focusOnMount: boolean;
  previewDisabled: boolean;
  hideSource?: boolean;
  sourceVisuallyHidden?: boolean;
}

const props = defineProps<Props>();
const { t } = useI18n();

const emit = defineEmits<{
  back: [];
  previous: [];
  next: [];
  'toggle-preview': [blockId: string];
  'play-line': [lineId: string];
}>();

const scrollBody = ref<HTMLElement | null>(null);
const heading = ref<HTMLElement | null>(null);
const linePlaybackEnabled = computed(() => !props.previewDisabled);
const title = computed(() => t('grammar.detail.ordinal', { ordinal: props.ordinal }));
const showPlaybackCue = computed(
  () => props.block.active && !props.playbackCueSuppressed && !props.isPreviewing && !props.isPreviewPending
);
const sourceLinesByTime = computed(() =>
  props.block.sourceLines
    .map((line, index) => ({ line, index }))
    .sort((left, right) => left.line.time - right.line.time || left.index - right.index)
    .map((entry) => entry.line)
);
const previewLineId = computed(() => {
  if (props.isPreviewPending) {
    const pendingLineId = props.pendingLineId;
    if (pendingLineId && sourceLinesByTime.value.some((line) => line.lineId === pendingLineId)) {
      return pendingLineId;
    }
    return sourceLinesByTime.value[0]?.lineId ?? null;
  }
  const previewTime = props.isPreviewing ? props.shadowPlaybackTime : props.pinnedPreviewLineTime;
  if (previewTime === null) {
    return null;
  }
  const index = findLineIndexAtOrBefore(sourceLinesByTime.value, previewTime);
  return index >= 0 ? sourceLinesByTime.value[index].lineId : null;
});
const currentLineId = computed(() => {
  if (previewLineId.value !== null) {
    return previewLineId.value;
  }
  if (!showPlaybackCue.value) {
    return null;
  }
  return props.block.sourceLines.find((line) => line.active)?.lineId ?? null;
});
const blockLabels = computed(() => visibleGrammarLabels(props.block.labels));
const readableRegister = computed(() => presentGrammarRegister(props.block.block.register));
const headingId = computed(() => `grammar-detail-heading-${props.block.block.blockId}`);
const blockRangeLabel = computed(
  () => `${formatTime(props.block.block.startTimeMs / 1000)}–${formatTime(props.block.block.endTimeMs / 1000)}`
);

function phraseSurface(phraseId: string): string {
  return props.block.phrases.find((phrase) => phrase.phrase.phraseId === phraseId)?.phrase.surface ?? phraseId;
}

function noteLabels(labels: GrammarLabel[]) {
  return presentGrammarLabels(labels);
}

function playSourceLine(lineId: string, event?: MouseEvent) {
  if (!linePlaybackEnabled.value) {
    return;
  }
  // 拖选复制不应误触起播：只有真正点击（选区已折叠）才发出试听请求。
  const selection = window.getSelection();
  if (event && selection && !selection.isCollapsed) {
    const target = event.currentTarget;
    const anchorInside = target instanceof Node && selection.anchorNode && target.contains(selection.anchorNode);
    if (anchorInside) {
      return;
    }
  }
  emit('play-line', lineId);
}

function phraseIsActive(phrase: GrammarBlockPresentation['phrases'][number]): boolean {
  return (
    currentLineId.value !== null &&
    phrase.phrase.sourceSegments.some((sourceLine) => sourceLine.lineId === currentLineId.value)
  );
}

watch(
  () => props.block.block.blockId,
  () => {
    void nextTick(() => {
      if (scrollBody.value) {
        scrollBody.value.scrollTop = 0;
      }
    });
  }
);

onMounted(() => {
  void nextTick(() => {
    if (scrollBody.value) {
      scrollBody.value.scrollTop = 0;
    }
    if (props.focusOnMount) {
      heading.value?.focus({ preventScroll: true });
    }
  });
});
</script>

<style scoped>
.grammar-source-line-text {
  display: block;
  padding-inline-start: 1em;
  text-indent: -1em;
}

.grammar-reading-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 20px;
}

@container (min-width: 640px) {
  .grammar-reading-grid {
    grid-template-columns: minmax(0, 1.1fr) minmax(0, 0.9fr);
    gap: 24px;
  }

  .grammar-reading-meaning {
    border-left: 1px solid var(--ok-divider);
    padding-left: 24px;
  }
}

.grammar-reading-grid.grammar-reading-grid--meaning-only {
  grid-template-columns: minmax(0, 1fr);
}

.grammar-reading-grid.grammar-reading-grid--meaning-only .grammar-source-section {
  display: none;
}

.grammar-reading-grid.grammar-reading-grid--meaning-only .grammar-reading-meaning {
  border-left: none;
  padding-left: 0;
}
</style>
