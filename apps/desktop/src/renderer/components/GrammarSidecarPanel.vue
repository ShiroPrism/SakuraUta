<template>
  <div class="flex h-full min-h-0 flex-col overflow-hidden" data-testid="grammar-sidecar-panel">
    <div class="flex flex-none items-start justify-between gap-3 pb-3">
      <div class="min-w-0">
        <p class="text-[11px] tracking-[0.24em] text-[var(--ok-text-muted)]">GRAMMAR STUDY</p>
        <h3 class="mt-1 text-sm font-semibold text-[var(--ok-text-primary)]">歌词语法学习</h3>
      </div>
      <span
        v-if="status === 'ready'"
        class="shrink-0 rounded-full border border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)] px-2 py-1 text-[11px] text-[var(--ok-brand-text)]"
      >
        只读分析
      </span>
    </div>

    <div
      v-if="panelState === 'loading'"
      class="grid min-h-0 flex-1 place-items-center text-sm text-[var(--ok-text-secondary)]"
    >
      正在读取语法分析...
    </div>

    <div
      v-else-if="panelState === 'error'"
      class="rounded-[10px] border border-[var(--ok-danger)] bg-[var(--ok-surface-2)] px-4 py-3 text-sm text-[var(--ok-danger)]"
      role="status"
    >
      {{ error }}
    </div>

    <div
      v-else-if="panelState === 'idle'"
      class="rounded-[10px] border border-[var(--ok-divider)] px-4 py-3 text-xs leading-5 text-[var(--ok-text-muted)]"
      role="status"
    >
      播放本地 LRC 音频后会读取同名语法分析。
    </div>

    <div
      v-else-if="panelState !== 'ready'"
      class="rounded-[10px] border px-4 py-3"
      :class="
        statusMessage.tone === 'warning'
          ? 'border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)]'
          : 'border-[var(--ok-divider)] bg-transparent'
      "
      role="status"
    >
      <p
        class="text-sm font-semibold"
        :class="statusMessage.tone === 'warning' ? 'text-[var(--ok-text-primary)]' : 'text-[var(--ok-text-muted)]'"
      >
        {{ statusMessage.title }}
      </p>
      <p class="mt-1 text-xs leading-5 text-[var(--ok-text-secondary)]">{{ statusMessage.description }}</p>
      <p v-if="status === 'invalid'" class="mt-2 text-xs text-[var(--ok-text-muted)]">
        诊断：{{ result?.status === 'invalid' ? result.message : '分析文件无效' }}
      </p>
      <p v-else-if="status === 'stale'" class="mt-2 text-xs text-[var(--ok-text-muted)]">
        诊断：源歌词与生成分析时的投影不一致。
      </p>
    </div>

    <div v-else-if="presentation" class="ok-scroll min-h-0 flex-1 space-y-3 overflow-y-auto pr-1 select-text">
      <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)] p-3">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[11px] uppercase tracking-[0.18em] text-[var(--ok-text-muted)]">当前播放</span>
          <span class="text-[11px] text-[var(--ok-text-muted)]">
            {{ presentation.activeBlockIds.length }} 个相关块
          </span>
        </div>
        <p v-if="activeLines.length === 0" class="mt-2 text-xs text-[var(--ok-text-secondary)]">
          播放推进后，这里会跟随当前歌词行定位。
        </p>
        <p
          v-for="line in activeLines"
          :key="line.lineId"
          class="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-[var(--ok-brand-text)]"
          aria-current="true"
        >
          {{ line.text }}
        </p>
      </section>

      <section
        v-if="presentation.blocks.length === 0"
        class="rounded-[10px] border border-[var(--ok-divider)] px-4 py-3 text-xs text-[var(--ok-text-secondary)]"
      >
        语法分析中没有可显示的语义块。
      </section>

      <section
        v-for="block in presentation.blocks"
        :key="block.block.blockId"
        class="rounded-[10px] border p-3 transition-colors duration-[var(--ok-motion-quick)]"
        :class="
          block.active
            ? 'border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)]'
            : 'border-[var(--ok-border)] bg-[var(--ok-surface-2)]'
        "
        :data-grammar-block-id="block.block.blockId"
        :aria-current="block.active ? 'true' : undefined"
      >
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="text-sm font-semibold text-[var(--ok-text-primary)]">
            {{ blockRangeLabel(block.block) }}
          </span>
          <span
            v-if="block.active"
            class="rounded-full border border-[var(--ok-brand-muted)] bg-[var(--ok-surface-2)] px-2 py-0.5 text-[10px] text-[var(--ok-brand-text)]"
          >
            当前
          </span>
          <span
            v-if="block.block.register"
            class="rounded-full border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-2 py-0.5 text-[10px] text-[var(--ok-text-secondary)]"
          >
            {{ block.block.register }}
          </span>
          <span class="text-[10px] text-[var(--ok-text-muted)]">
            置信 {{ confidencePercent(block.block.confidence) }}%
          </span>
        </div>

        <p class="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-[var(--ok-text-primary)]">
          {{ block.block.meaning }}
        </p>
        <p
          v-if="block.block.notes"
          class="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-[var(--ok-text-secondary)]"
        >
          {{ block.block.notes }}
        </p>

        <div v-if="block.labels.length > 0" class="mt-2 flex flex-wrap gap-1.5">
          <span
            v-for="(label, labelIndex) in block.labels"
            :key="`${label.raw}-${labelIndex}`"
            class="rounded-full border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-2 py-0.5 text-[10px] text-[var(--ok-text-secondary)]"
            :title="label.raw"
          >
            {{ label.text }}
          </span>
        </div>

        <div class="mt-3 space-y-1.5 border-t border-[var(--ok-divider)] pt-2">
          <p class="text-[11px] uppercase tracking-[0.18em] text-[var(--ok-text-muted)]">SOURCE LINES</p>
          <p
            v-for="line in block.sourceLines"
            :key="line.lineId"
            class="flex gap-2 rounded-lg px-1 py-0.5 text-xs leading-5"
            :class="line.active ? 'text-[var(--ok-brand-text)]' : 'text-[var(--ok-text-secondary)]'"
            :data-grammar-source-line-id="line.lineId"
          >
            <span class="shrink-0 font-mono text-[10px] tabular-nums text-[var(--ok-text-muted)]">
              {{ formatSeconds(line.time) }}
            </span>
            <span class="min-w-0 whitespace-pre-wrap break-words">{{ line.text }}</span>
          </p>
        </div>

        <div v-if="block.phrases.length > 0" class="mt-3 space-y-2">
          <p class="text-[11px] uppercase tracking-[0.18em] text-[var(--ok-text-muted)]">PHRASES</p>
          <article
            v-for="phrase in block.phrases"
            :key="phrase.phrase.phraseId"
            class="rounded-[10px] border p-2.5"
            :class="
              phrase.active
                ? 'border-[var(--ok-brand-muted)] bg-[var(--ok-surface-2)]'
                : 'border-[var(--ok-divider)] bg-[var(--ok-surface-1)]'
            "
            :data-testid="phrase.dataTestId"
            :aria-current="phrase.active ? 'true' : undefined"
          >
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="text-sm font-medium">
                <span
                  v-for="(segment, segmentIndex) in phrase.surfaceSegments"
                  :key="segmentIndex"
                  :class="segment.active ? 'text-[var(--ok-brand-text)]' : 'text-[var(--ok-text-primary)]'"
                >
                  {{ segment.text }}
                </span>
              </span>
              <span
                class="rounded-full border border-[var(--ok-control-border)] px-1.5 py-0.5 text-[10px] text-[var(--ok-text-secondary)]"
              >
                {{ phraseKindLabel(phrase.phrase.kind) }}
              </span>
              <span
                v-if="phrase.active"
                class="rounded-full border border-[var(--ok-brand-muted)] px-1.5 py-0.5 text-[10px] text-[var(--ok-brand-text)]"
              >
                当前
              </span>
              <span class="text-[10px] text-[var(--ok-text-muted)]">
                置信 {{ confidencePercent(phrase.phrase.confidence) }}%
              </span>
            </div>
            <p class="mt-1 text-xs text-[var(--ok-text-secondary)]">{{ roleText(phrase.phrase.role) }}</p>
            <p class="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-[var(--ok-text-primary)]">
              {{ phrase.phrase.explanation }}
            </p>
            <p
              v-if="phrase.phrase.gloss"
              class="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-[var(--ok-text-secondary)]"
            >
              释义：{{ phrase.phrase.gloss }}
            </p>
            <p
              v-if="phrase.phrase.notes"
              class="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-[var(--ok-text-secondary)]"
            >
              {{ phrase.phrase.notes }}
            </p>
            <p v-if="phrase.phrase.alternatives?.length" class="mt-1 text-xs leading-5 text-[var(--ok-text-muted)]">
              其他可能：{{ phrase.phrase.alternatives.join('；') }}
            </p>
            <div
              v-if="phrase.sourceLines.length > 1"
              class="mt-1 rounded-lg border border-[var(--ok-divider)] px-2 py-1"
            >
              <p class="text-[10px] uppercase tracking-[0.14em] text-[var(--ok-text-muted)]">跨行来源</p>
              <p
                v-for="sourceLine in phrase.sourceLines"
                :key="sourceLine.lineId"
                class="mt-0.5 text-[11px] leading-4"
                :class="sourceLine.active ? 'text-[var(--ok-brand-text)]' : 'text-[var(--ok-text-secondary)]'"
              >
                <span class="mr-1 font-mono tabular-nums text-[var(--ok-text-muted)]">
                  {{ formatSeconds(sourceLine.time) }}
                </span>
                <span class="whitespace-pre-wrap break-words">{{ sourceLine.segmentText }}</span>
              </p>
            </div>
            <div v-if="phrase.labels.length > 0" class="mt-1 flex flex-wrap gap-1.5">
              <span
                v-for="(label, labelIndex) in phrase.labels"
                :key="`${label.raw}-${labelIndex}`"
                class="rounded-full border border-[var(--ok-control-border)] px-1.5 py-0.5 text-[10px] text-[var(--ok-text-secondary)]"
                :title="label.raw"
              >
                {{ label.text }}
              </span>
            </div>
          </article>
        </div>

        <div v-if="block.notes.length > 0" class="mt-3 space-y-1.5">
          <p class="text-[11px] uppercase tracking-[0.18em] text-[var(--ok-text-muted)]">GRAMMAR NOTES</p>
          <div
            v-for="note in block.notes"
            :key="note.noteId"
            class="rounded-[10px] border border-[var(--ok-divider)] bg-[var(--ok-surface-1)] p-2.5"
          >
            <p class="whitespace-pre-wrap break-words text-xs leading-5 text-[var(--ok-text-primary)]">
              {{ note.explanation }}
            </p>
            <p v-if="note.scope.phraseId" class="mt-1 text-[10px] text-[var(--ok-text-muted)]">
              关联短语：{{ phraseSurface(note.scope.phraseId) }}
            </p>
            <div v-if="note.labels.length > 0" class="mt-1 flex flex-wrap gap-1.5">
              <span
                v-for="(label, labelIndex) in presentLabels(note.labels)"
                :key="`${label.raw}-${labelIndex}`"
                class="rounded-full border border-[var(--ok-control-border)] px-1.5 py-0.5 text-[10px] text-[var(--ok-text-secondary)]"
                :title="label.raw"
              >
                {{ label.text }}
              </span>
            </div>
          </div>
        </div>
      </section>

      <section
        v-if="presentation.relations.length > 0"
        class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)] p-3"
      >
        <p class="text-[11px] uppercase tracking-[0.18em] text-[var(--ok-text-muted)]">RELATIONS</p>
        <div class="mt-2 space-y-2">
          <article
            v-for="relation in presentation.relations"
            :key="relation.relation.relationId"
            class="rounded-[10px] border border-[var(--ok-divider)] bg-[var(--ok-surface-1)] p-2.5"
          >
            <p class="text-xs font-medium text-[var(--ok-text-primary)]">
              {{ relation.fromSurface }}
              <span class="mx-1 text-[var(--ok-text-muted)]">→</span>
              {{ relation.toSurface }}
            </p>
            <p class="mt-1 text-xs text-[var(--ok-text-secondary)]">{{ relation.relation.type }}</p>
            <p class="mt-1 text-[10px] text-[var(--ok-text-muted)]">
              置信 {{ confidencePercent(relation.relation.confidence) }}%
            </p>
            <p
              v-if="relation.relation.explanation"
              class="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-[var(--ok-text-primary)]"
            >
              {{ relation.relation.explanation }}
            </p>
            <p v-if="relation.labels.length" class="mt-1 flex flex-wrap gap-1.5">
              <span
                v-for="(label, labelIndex) in relation.labels"
                :key="`${label.raw}-${labelIndex}`"
                class="rounded-full border border-[var(--ok-control-border)] px-1.5 py-0.5 text-[10px] text-[var(--ok-text-secondary)]"
                :title="label.raw"
              >
                {{ label.text }}
              </span>
            </p>
          </article>
        </div>
      </section>

      <section
        v-if="presentation.uncertainties.length > 0"
        class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)] p-3"
      >
        <p class="text-[11px] uppercase tracking-[0.18em] text-[var(--ok-text-muted)]">UNCERTAINTIES</p>
        <div class="mt-2 space-y-2">
          <article
            v-for="uncertainty in presentation.uncertainties"
            :key="uncertainty.uncertaintyId"
            class="rounded-[10px] border border-[var(--ok-divider)] bg-[var(--ok-surface-1)] p-2.5"
          >
            <p class="text-[11px] text-[var(--ok-text-muted)]">
              {{ uncertaintyKindLabel(uncertainty.kind) }}
              <span v-if="uncertainty.confidence !== undefined">
                · 置信 {{ confidencePercent(uncertainty.confidence) }}%
              </span>
            </p>
            <p class="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-[var(--ok-text-primary)]">
              {{ uncertainty.message }}
            </p>
            <p v-if="uncertainty.alternatives.length" class="mt-1 text-xs leading-5 text-[var(--ok-text-secondary)]">
              替代理解：{{ uncertainty.alternatives.join('；') }}
            </p>
          </article>
        </div>
      </section>

      <p class="pb-1 text-[10px] leading-4 text-[var(--ok-text-muted)]">
        分析结果由外部生成，仅作学习参考；修改歌词后需要重新生成。
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { GrammarBlockV1, GrammarLabel, GrammarSidecarResult } from '@okashi/core';
import type { DisplayLyricLine } from '../types/lyrics.js';
import {
  buildGrammarPanelPresentation,
  confidencePercent,
  grammarPhraseKindLabel,
  grammarRoleText,
  grammarStatusMessage,
  grammarUncertaintyKindLabel,
  presentGrammarLabels,
  resolveGrammarPanelState
} from '../utils/grammarPanel.js';

interface Props {
  result: GrammarSidecarResult | null;
  displayLines: DisplayLyricLine[];
  activeLyricIndex: number;
  isLoading: boolean;
  error: string;
}

const props = defineProps<Props>();

const panelState = computed(() => resolveGrammarPanelState(props.result, props.isLoading, props.error));
const status = computed(() => props.result?.status ?? 'missing');
const statusMessage = computed(() => grammarStatusMessage(status.value === 'ready' ? 'missing' : status.value));
const presentation = computed(() =>
  props.result?.status === 'ready'
    ? buildGrammarPanelPresentation(props.result.analysis, props.displayLines, props.activeLyricIndex)
    : null
);
const phraseSurfaceById = computed(
  () =>
    new Map(
      (props.result?.status === 'ready' ? props.result.analysis.phrases : []).map((phrase) => [
        phrase.phraseId,
        phrase.surface
      ])
    )
);
const activeLines = computed(() => {
  if (!presentation.value || props.activeLyricIndex < 0) {
    return [];
  }
  return presentation.value.lines.filter((line) => presentation.value?.activeLineIds.includes(line.lineId));
});

function blockRangeLabel(block: GrammarBlockV1): string {
  const start = formatMs(block.startTimeMs);
  const end = formatMs(block.endTimeMs);
  return `${start} – ${end}`;
}

function formatMs(value: number): string {
  const totalSeconds = Math.max(0, Math.floor(value / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

function formatSeconds(value: number): string {
  return formatMs(Math.round(value * 1000));
}

function phraseSurface(phraseId: string): string {
  return phraseSurfaceById.value.get(phraseId) ?? phraseId;
}

const phraseKindLabel = grammarPhraseKindLabel;
const uncertaintyKindLabel = grammarUncertaintyKindLabel;
const roleText = grammarRoleText;
const presentLabels = (labels: GrammarLabel[]) => presentGrammarLabels(labels);
</script>
