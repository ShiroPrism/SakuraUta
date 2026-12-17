<template>
  <Dialog :open="visible" @update:open="handleDialogOpenChange">
    <DialogScrollContent
      class="my-0 flex max-h-[92vh] w-full max-w-[calc(100vw-1.5rem)] min-h-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-[620px]"
    >
      <DialogHeader class="shrink-0 gap-0 border-b border-[var(--ok-divider)] px-4 py-3 pr-11 text-left">
        <div class="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
          <DialogTitle class="text-xl leading-tight font-bold text-[var(--ok-text-primary)]">{{
            baseForm
          }}</DialogTitle>
          <span
            v-if="displayReading"
            class="rounded-full bg-[var(--ok-brand-subtle)] px-2 py-0.5 text-[11px] leading-none text-[var(--ok-brand-text)]"
          >
            {{ displayReading }}
          </span>
        </div>
        <DialogDescription class="sr-only">
          {{ t('anki.card.subtitle') }}
        </DialogDescription>
      </DialogHeader>

      <div
        v-if="showNewWordOptions"
        data-anki-word-definition-editor
        class="shrink-0 space-y-1.5 border-b border-[var(--ok-divider)] px-4 py-2"
      >
        <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <label for="anki-card-word-definition" class="text-[11px] font-medium text-[var(--ok-text-muted)]">
            {{ t('anki.card.wordDefinitionLabel') }}
          </label>
          <div v-if="selectedDefinitionSource" class="ml-auto flex min-w-0 max-w-full items-center gap-1.5">
            <Select v-if="definitionSources.length > 1" v-model="definitionSourceId" :disabled="isSubmitting">
              <SelectTrigger
                class="h-7 min-w-0 max-w-48 shrink px-2 text-xs"
                :aria-label="t('anki.card.wordDefinitionSource')"
              >
                <SelectValue class="truncate" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem v-for="source in definitionSources" :key="source.dictionaryId" :value="source.dictionaryId">
                  {{ source.dictionaryTitle }}
                </SelectItem>
              </SelectContent>
            </Select>
            <span
              v-else
              class="max-w-48 truncate text-xs text-[var(--ok-text-muted)]"
              :title="selectedDefinitionSource.dictionaryTitle"
            >
              {{ selectedDefinitionSource.dictionaryTitle }}
            </span>
            <Button
              type="button"
              variant="secondary"
              size="xs"
              class="h-7 shrink-0"
              :disabled="isSubmitting"
              @click="fillFullDefinition"
            >
              {{ t('anki.card.wordDefinitionFillFull') }}
            </Button>
          </div>
        </div>
        <textarea
          id="anki-card-word-definition"
          ref="wordDefinitionEditor"
          v-model="wordDefinitionInput"
          rows="1"
          :aria-invalid="definitionTooLong || undefined"
          :disabled="isLoadingWordMetadata || isSubmitting"
          :placeholder="t('anki.card.wordDefinitionPlaceholder')"
          class="ok-scroll field-sizing-content block max-h-[min(6rem,18vh)] min-h-8 w-full resize-none overflow-y-auto rounded-md border border-[var(--ok-border)] bg-[var(--ok-control-bg)] px-2.5 py-1.5 text-[13px] leading-5 text-[var(--ok-text-primary)] outline-hidden transition focus-visible:border-[var(--ok-border-strong)] focus-visible:ring-2 focus-visible:ring-ring placeholder:text-[var(--ok-text-muted)] disabled:cursor-not-allowed disabled:opacity-60"
        />
        <p v-if="definitionTooLong" role="alert" class="text-[11px] leading-4 text-[var(--ok-danger)]">
          {{ t('anki.card.wordDefinitionTooLong', { limit: ANKI_WORD_DEFINITION_MAX_LENGTH }) }}
        </p>
        <p
          v-else-if="wordDefinitionMissing"
          data-anki-word-definition-missing
          role="status"
          class="text-[11px] leading-4 text-[var(--ok-text-muted)]"
        >
          {{
            t(
              wordMetadata?.lookupFailed
                ? 'anki.card.wordDefinitionLookupFailed'
                : 'anki.card.wordDefinitionUnavailable'
            )
          }}
        </p>
        <p
          v-else-if="definitionEmpty"
          data-anki-word-definition-required
          role="alert"
          class="text-[11px] leading-4 text-[var(--ok-danger)]"
        >
          {{ t('anki.card.wordDefinitionRequired') }}
        </p>
      </div>

      <!-- Selection toolbar: Suta paragraph picker, selection summary, preview -->
      <div
        data-anki-toolbar
        class="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-[var(--ok-divider)] px-4 py-2"
      >
        <div
          v-if="paragraphCandidates.length > 0"
          data-anki-paragraph-bar
          class="flex flex-[1_1_auto] items-center gap-1.5"
        >
          <span
            class="shrink-0 rounded-[4px] bg-[var(--ok-surface-3)] px-1.5 py-0.5 text-[10px] leading-none font-semibold tracking-wide text-[var(--ok-text-muted)]"
            >Suta</span
          >
          <Select
            v-if="paragraphCandidates.length > 1"
            :model-value="selectedParagraphCandidate?.blockId ?? ''"
            @update:model-value="handleParagraphBlockChange"
          >
            <SelectTrigger
              class="h-7 min-w-[112px] flex-1 border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-xs text-[var(--ok-control-text)]"
              :aria-label="t('anki.card.paragraphSelectLabel')"
              :title="t('anki.card.paragraphOverlapHint')"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem v-for="candidate in paragraphCandidates" :key="candidate.blockId" :value="candidate.blockId">
                {{ paragraphOptionLabel(candidate) }}
              </SelectItem>
            </SelectContent>
          </Select>
          <span
            v-else
            class="min-w-0 truncate text-xs text-[var(--ok-text-secondary)]"
            :title="selectedParagraphCandidate ? paragraphOptionLabel(selectedParagraphCandidate) : undefined"
          >
            {{ selectedParagraphCandidate ? paragraphOptionLabel(selectedParagraphCandidate) : '' }}
          </span>
          <Button
            v-if="!paragraphMode"
            type="button"
            variant="secondary"
            size="xs"
            class="h-7 shrink-0 px-2.5"
            @click="enterParagraphMode"
          >
            {{ t('anki.card.useParagraph') }}
          </Button>
        </div>

        <div v-if="!paragraphMode" class="flex shrink-0 items-center gap-2">
          <span class="text-xs tabular-nums text-[var(--ok-text-muted)]">
            {{ t('anki.card.selectedCount', { count: selectedLines.length }) }}
          </span>
          <button
            type="button"
            class="cursor-pointer text-xs text-[var(--ok-text-muted)] transition hover:text-[var(--ok-text-secondary)]"
            @click="resetToHitLine"
          >
            {{ t('anki.card.hitLineOnly') }}
          </button>
        </div>

        <div class="ml-auto flex shrink-0 items-center gap-2">
          <Button
            v-if="paragraphMode"
            type="button"
            variant="quiet"
            size="xs"
            class="h-7 px-2.5"
            @click="exitParagraphMode"
          >
            <ArrowLeft class="size-3" aria-hidden="true" />
            {{ t('anki.card.backToLines') }}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="xs"
            class="h-7 px-2.5"
            :data-anki-selection-preview="paragraphMode ? 'paragraph' : 'lines'"
            :disabled="!canPreviewSelection"
            :aria-pressed="isSelectionPreviewActive"
            @click="toggleSelectionPreview"
          >
            <Square v-if="isSelectionPreviewActive" class="size-3" aria-hidden="true" />
            <Volume2 v-else class="size-3" aria-hidden="true" />
            {{
              t(
                isSelectionPreviewActive
                  ? 'anki.card.stopSelectionPreview'
                  : paragraphMode
                    ? 'anki.card.previewParagraph'
                    : 'anki.card.previewSelection'
              )
            }}
          </Button>
        </div>
      </div>

      <div
        v-if="wordTargetStatus"
        data-anki-word-target-status
        :data-status-kind="wordTargetStatus.kind"
        role="status"
        class="shrink-0 border-b border-[var(--ok-divider)] px-4 py-2 text-xs leading-[18px]"
        :class="
          wordTargetStatus.kind === 'danger'
            ? 'text-[var(--ok-danger)]'
            : wordTargetStatus.kind === 'warn'
              ? 'text-[var(--ok-text-secondary)]'
              : 'text-[var(--ok-brand-text)]'
        "
      >
        {{ wordTargetStatus.text }}
      </div>

      <!-- Selected Suta paragraph preview -->
      <div
        v-if="paragraphMode"
        data-anki-paragraph-preview
        class="ok-scroll min-h-0 flex-1 space-y-2.5 overflow-y-auto px-4 py-3"
      >
        <section>
          <span class="text-[10px] font-medium tracking-widest text-[var(--ok-text-muted)] uppercase">
            {{ t('anki.card.paragraphOriginalLabel') }}
          </span>
          <p
            data-anki-paragraph-text
            class="mt-1 rounded-md border border-[var(--ok-border)] bg-[var(--ok-control-bg)] px-3 py-2 text-[16px] leading-[26px] break-words whitespace-pre-wrap text-[var(--ok-text-primary)] select-text"
          >
            {{ selectedParagraphCandidate?.text ?? '' }}
          </p>
        </section>
        <section>
          <span class="text-[10px] font-medium tracking-widest text-[var(--ok-text-muted)] uppercase">
            {{ t('anki.card.paragraphMeaningLabel') }}
          </span>
          <p
            data-anki-paragraph-meaning
            class="mt-1 rounded-md border border-[var(--ok-border)] bg-[var(--ok-control-bg)] px-3 py-2 text-[16px] leading-[26px] break-words whitespace-pre-wrap text-[var(--ok-text-primary)] select-text"
          >
            {{ selectedParagraphCandidate?.meaning ?? '' }}
          </p>
        </section>
      </div>

      <!-- Lyric list (line mode) -->
      <div v-else ref="lyricListRef" class="ok-scroll min-h-0 flex-1 overflow-y-auto px-2 py-2">
        <div v-if="isLoadingLyrics" class="py-8 text-center text-sm text-[var(--ok-text-muted)]">
          {{ t('anki.card.loadingLyrics') }}
        </div>
        <div v-else-if="displayLines.length === 0" class="py-8 text-center text-sm text-[var(--ok-text-muted)]">
          {{ t('anki.card.emptyLyrics') }}
        </div>
        <div v-else class="space-y-1">
          <label
            v-for="line in displayLines"
            :key="line.time"
            :data-line-time="line.time"
            :data-hit-line="isHitLine(line.time) ? 'true' : undefined"
            :title="isHitLine(line.time) ? t('anki.card.hitLineLockedHint') : undefined"
            class="flex items-start gap-2.5 rounded-[8px] border px-3 py-2 transition-colors"
            :class="[
              selectedTimes.has(line.time)
                ? 'border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)]'
                : 'border-transparent hover:bg-[var(--ok-surface-3)]',
              isHitLine(line.time) ? 'cursor-default' : 'cursor-pointer'
            ]"
          >
            <input
              type="checkbox"
              class="mt-[5px] h-4 w-4 shrink-0 cursor-pointer accent-[var(--ok-brand)] disabled:cursor-not-allowed disabled:opacity-60"
              :disabled="isSubmitting || isHitLine(line.time)"
              :checked="selectedTimes.has(line.time)"
              @change="toggleLine(line.time)"
            />
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-baseline gap-x-2">
                <span
                  class="text-[16px] leading-[26px]"
                  :class="
                    selectedTimes.has(line.time) || isHitLine(line.time)
                      ? 'text-[var(--ok-text-primary)]'
                      : 'text-[var(--ok-text-secondary)]'
                  "
                  ><template v-if="isHitLine(line.time)"
                    ><template v-for="(segment, segmentIndex) in hitLyricSegments" :key="`${line.time}-${segmentIndex}`"
                      ><mark
                        v-if="segment.matched"
                        data-anki-hit-word="true"
                        class="bg-transparent text-[var(--ok-brand-text)]"
                        >{{ segment.text }}</mark
                      ><template v-else>{{ segment.text }}</template></template
                    ></template
                  ><template v-else>{{ line.rawText }}</template></span
                >
                <span
                  v-if="isHitLine(line.time)"
                  class="rounded-[4px] border border-[var(--ok-brand-muted)] px-1.5 py-0.5 text-[10px] leading-none font-medium text-[var(--ok-brand-text)]"
                >
                  {{ t('anki.card.hitBadge') }}
                </span>
              </div>
              <div v-if="line.translationText" class="mt-0.5 text-xs leading-5 text-[var(--ok-text-muted)]">
                {{ line.translationText }}
              </div>
            </div>
          </label>
        </div>
      </div>

      <div
        v-if="showWordAudioOption"
        class="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-[var(--ok-divider)] px-4 py-2"
      >
        <label class="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
          <input
            v-model="wordAudioEnabled"
            type="checkbox"
            :disabled="isSubmitting"
            class="h-4 w-4 shrink-0 cursor-pointer accent-[var(--ok-brand)] disabled:cursor-not-allowed"
          />
          <span class="text-sm font-medium text-[var(--ok-text-primary)]">{{ t('anki.card.wordAudioLabel') }}</span>
        </label>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          :disabled="!wordAudioEnabled || !wordAudio || isSubmitting"
          @click="previewWordAudio"
        >
          <Volume2 class="h-4 w-4" />
          {{ t(isWordAudioPreviewActive ? 'anki.card.wordAudioStop' : 'anki.card.wordAudioPreview') }}
        </Button>
        <p v-if="wordAudioPreviewError" role="status" class="basis-full text-xs text-[var(--ok-danger)]">
          {{ wordAudioPreviewError }}
        </p>
      </div>

      <!-- Local-video still option -->
      <label
        v-if="shouldOfferVideoStill"
        data-anki-video-still-toggle
        class="flex shrink-0 cursor-pointer items-start gap-2.5 border-t border-[var(--ok-divider)] px-4 py-2"
      >
        <input
          v-model="videoStillEnabled"
          data-anki-video-still-checkbox
          type="checkbox"
          :disabled="isSubmitting"
          class="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-[var(--ok-brand)] disabled:cursor-not-allowed"
        />
        <span class="min-w-0">
          <span class="block text-sm font-medium text-[var(--ok-text-primary)]">
            {{ t('anki.card.videoStillLabel') }}
          </span>
          <span class="mt-0.5 block text-xs leading-[18px] text-[var(--ok-text-muted)]">
            {{ t('anki.card.videoStillHint') }}
          </span>
        </span>
      </label>
      <div
        v-else-if="showVideoStillMappingHint"
        data-anki-video-still-hint
        role="status"
        class="shrink-0 border-t border-[var(--ok-divider)] px-4 py-2 text-xs leading-[18px] text-[var(--ok-text-muted)]"
      >
        {{ t('anki.card.videoStillMappingHint') }}
      </div>

      <!-- Footer: deck name + submit -->
      <div class="flex shrink-0 flex-wrap items-center gap-2.5 border-t border-[var(--ok-divider)] px-4 py-2.5">
        <label for="anki-card-deck-name" class="shrink-0 text-[10px] text-[var(--ok-text-muted)]">{{
          t('anki.card.deckLabel')
        }}</label>
        <div class="relative min-w-[160px] flex-1">
          <input
            id="anki-card-deck-name"
            v-model="localDeckName"
            class="h-9 w-full rounded-lg border border-[var(--ok-border)] bg-[var(--ok-control-bg)] pr-9 pl-3 text-sm text-[var(--ok-text-primary)] outline-hidden transition focus-visible:border-[var(--ok-border-strong)] focus-visible:ring-2 focus-visible:ring-ring placeholder:text-[var(--ok-text-muted)]"
            :placeholder="t('anki.card.deckPlaceholder')"
          />
          <ClearInputButton v-if="localDeckName" :label="t('anki.card.clearDeckAria')" @clear="localDeckName = ''" />
        </div>
        <button
          class="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--ok-brand)] px-4 text-sm font-semibold text-[var(--ok-brand-foreground)] transition-colors hover:bg-[var(--ok-brand-hover)] active:bg-[var(--ok-brand-active)] disabled:cursor-not-allowed disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]"
          :disabled="submitDisabled"
          @click="handleSubmit"
        >
          <Layers class="h-4 w-4" />
          <span>{{ submitButtonLabel }}</span>
        </button>
      </div>

      <!-- Status feedback -->
      <div
        v-if="submitFeedback"
        class="shrink-0 border-t border-[var(--ok-divider)] px-4 py-2.5 text-sm"
        :class="submitFeedback.type === 'error' ? 'text-[var(--ok-danger)]' : 'text-[var(--ok-brand-text)]'"
      >
        <div>{{ submitFeedback.message }}</div>
        <div
          v-for="warning in submitFeedback.warnings"
          :key="warning"
          class="mt-0.5 text-xs text-[var(--ok-text-muted)]"
        >
          {{ warning }}
        </div>
      </div>
    </DialogScrollContent>
  </Dialog>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onBeforeUnmount, toRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { ArrowLeft, Layers, Square, Volume2 } from '@lucide/vue';
import { isVideoSongId, isWebDavVideoSongId } from '@okashi/core';
import { Dialog, DialogDescription, DialogHeader, DialogScrollContent, DialogTitle } from '../ui/dialog';
import { Button } from '../ui/button';
import { ClearInputButton } from '../ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import {
  ANKI_WORD_DEFINITION_MAX_LENGTH,
  type AnkiCardPayload,
  type AnkiLyricLine,
  type AnkiModalTarget,
  type AnkiParagraphDraft,
  type AnkiWordLookupResult
} from '@shared/types/anki.js';
import {
  getConfiguredImageFields,
  getConfiguredWordAudioFields,
  type AnkiNoteTypeProfile
} from '@shared/types/ankiProfile.js';
import type { DisplayLyricLine } from '../../types/lyrics.js';
import { shouldConvertSimplifiedContent, translateErrorCode } from '../../i18n/index.js';
import { TTS_MAX_SPEAK_TEXT_LENGTH, isTtsLanguage, type TtsLanguage } from '@shared/types/tts.js';
import { useGrammarSidecar } from '../../composables/useGrammarSidecar.js';
import { useTtsPlayer } from '../../composables/useTtsPlayer.js';
import { apiClient, apiErrorMessage, apiGet, apiPost } from '../../utils/apiClient.js';
import { buildDisplayLyricLines } from '../../utils/lyricLines.js';
import { getAnkiAudioRange, getAnkiVideoStillTimeSec } from '../../utils/ankiAudioRange.js';
import { buildAnkiHitHighlightSegments } from '../../utils/ankiHitHighlight.js';
import { selectHitLineOnly, toggleContiguousSelection } from '../../utils/ankiLyricSelection.js';
import { resolveAnkiWordMetadata, type AnkiWordMetadata } from '../../utils/ankiWordPronunciation.js';
import {
  canSubmitForWordLookupMode,
  requiresWordDefinitionForMode,
  resolveAnkiWordLookupMode,
  showsNewWordOptions
} from '../../utils/ankiWordLookup.js';
import { buildAnkiParagraphCandidates, type AnkiParagraphCandidate } from '../../utils/ankiParagraphContext.js';

/**
 * `/api/lyrics-metadata` 的一行：除展示字段外还带该行的分词（`tokens`）。
 * 制卡必须把 tokens 一起带到主进程 —— 那里用它生成 `SentFuriganaN` 的注音与目标词 `<b>`。
 */
interface LyricsMetadataEntry {
  time: number;
  rawText: string;
  translationText?: string;
  tokens?: Array<{ surface: string; base: string; reading?: string; pos?: string }>;
}

interface Props {
  visible: boolean;
  baseForm: string;
  reading: string;
  pronunciationSource?: AnkiModalTarget['pronunciationSource'];
  songId: string;
  hitTime: number;
  /** 段落分词入口记录的当前块；重叠段落用它优先。 */
  paragraphBlockId?: string;
  /** 目标词的词性（词卡入口带 `selectedToken.pos` 时写入 `VocabPoS`）。 */
  pos?: string;
  /** 当前歌曲标题；仅当目标确实属于当前播放媒体时由 App 传入。 */
  sourceTitle?: string;
  ankiConnectUrl: string;
  ankiDeckName: string;
  /** 空字符串 = 主进程按字段形状自动发现内置 profile 的笔记类型。 */
  ankiNoteType: string;
  /** 当前生效的笔记类型 profile；缺省 = 主进程自动发现内置 profile。 */
  ankiProfile?: AnkiNoteTypeProfile;
  ankiSyncAfterAdd?: boolean;
  songVolumeGain: number;
  /** 复用主组合根的 shadow/video 试听通道；key 相同再次点击即停止。 */
  previewSelection: (startSec: number, endSec: number | null, key: string, songId: string) => void;
  stopSelectionPreview: (key: string) => void;
  selectionPreviewActiveKey?: string;
  selectionPreviewPendingKey?: string;
}

const props = defineProps<Props>();
const emit = defineEmits<{
  close: [];
  submit: [payload: AnkiCardPayload];
}>();

const { t } = useI18n();
const tts = useTtsPlayer();

const isLoadingLyrics = ref(false);
const allLines = ref<AnkiLyricLine[]>([]);
const timingDisplayLines = ref<DisplayLyricLine[]>([]);
const selectedTimes = ref(new Set<number>());
const lyricListRef = ref<HTMLDivElement | null>(null);
const isSubmitting = ref(false);
const localDeckName = ref(props.ankiDeckName);
const submitFeedback = ref<{ type: 'success' | 'error'; message: string; warnings: string[] } | null>(null);
const paragraphMode = ref(false);
const selectedParagraphBlockId = ref<string | null>(null);
const savedLineSelection = ref<Set<number> | null>(null);
let activeSelectionPreviewKey = '';
const videoStillEnabled = ref(false);
let lyricsRequestGeneration = 0;
const wordAudioEnabled = ref(false);
const wordAudioPreviewError = ref('');
const wordMetadata = ref<AnkiWordMetadata | null>(null);
const isLoadingWordMetadata = ref(false);
const wordDefinitionInput = ref('');
const wordDefinitionEditor = ref<HTMLTextAreaElement | null>(null);
const definitionSourceId = ref('');
const wordLookup = ref<AnkiWordLookupResult | null>(null);
const isLoadingWordLookup = ref(false);
const wordLookupError = ref('');
let wordLookupGeneration = 0;
let wordLookupTimer: ReturnType<typeof setTimeout> | null = null;
let activePreviewKey = '';
const shouldOfferWordAudio = computed(
  () =>
    Boolean(props.pronunciationSource && props.baseForm.trim()) &&
    props.baseForm.trim().length <= TTS_MAX_SPEAK_TEXT_LENGTH &&
    (!props.ankiProfile || getConfiguredWordAudioFields(props.ankiProfile).length > 0)
);
const definitionLanguage = computed<TtsLanguage | undefined>(() => {
  const sourceLanguage = props.pronunciationSource?.language;
  if (sourceLanguage) return sourceLanguage;
  const profileLanguage = props.ankiProfile?.language;
  return isTtsLanguage(profileLanguage) ? profileLanguage : undefined;
});
const requiresWordDefinition = computed(() => Boolean(props.ankiProfile?.extras?.definitionField));
const effectiveDeckName = computed(() => localDeckName.value.trim() || props.ankiProfile?.defaultDeck?.trim() || '');
const wordLookupMode = computed(() => resolveAnkiWordLookupMode(wordLookup.value, isLoadingWordLookup.value));
const showNewWordOptions = computed(() => showsNewWordOptions(wordLookupMode.value));
const showWordAudioOption = computed(() => showNewWordOptions.value && shouldOfferWordAudio.value);
const knownExistingNote = computed(() => (wordLookup.value?.status === 'ok' ? wordLookup.value.existing : null));
const wordAudio = computed<AnkiCardPayload['wordAudio'] | undefined>(() => {
  const metadata = wordMetadata.value;
  const source = props.pronunciationSource;
  if (!metadata || !showWordAudioOption.value || !source) {
    return undefined;
  }
  return {
    language: source.language,
    text: metadata.pronunciation.length <= TTS_MAX_SPEAK_TEXT_LENGTH ? metadata.pronunciation : props.baseForm.trim()
  };
});
const wordAudioPreviewKey = computed(() =>
  wordAudio.value ? `anki-word:${wordAudio.value.language}:${wordAudio.value.text}` : ''
);
const isWordAudioPreviewActive = computed(
  () =>
    Boolean(wordAudioPreviewKey.value) &&
    (tts.playingKey.value === wordAudioPreviewKey.value || tts.synthesizingKey.value === wordAudioPreviewKey.value)
);
const displayReading = computed(() => (wordMetadata.value ? wordMetadata.value.reading : props.reading));
const wordDefinitionRequired = computed(
  () => requiresWordDefinition.value && requiresWordDefinitionForMode(wordLookupMode.value)
);
const definitionEmpty = computed(
  () => !isLoadingWordMetadata.value && wordDefinitionRequired.value && !wordDefinitionInput.value.trim()
);
const definitionSources = computed(() => wordMetadata.value?.definitionSources ?? []);
const selectedDefinitionSource = computed(() =>
  definitionSources.value.find((source) => source.dictionaryId === definitionSourceId.value)
);
const definitionTooLong = computed(
  () => showNewWordOptions.value && wordDefinitionInput.value.trim().length > ANKI_WORD_DEFINITION_MAX_LENGTH
);
const wordDefinitionMissing = computed(
  () => Boolean(wordMetadata.value) && definitionSources.value.length === 0 && !wordDefinitionInput.value.trim()
);

async function fillFullDefinition() {
  if (!selectedDefinitionSource.value) return;

  wordDefinitionInput.value = selectedDefinitionSource.value.text;
  await nextTick();
  const editor = wordDefinitionEditor.value;
  if (!editor) return;

  editor.focus({ preventScroll: true });
  editor.setSelectionRange(0, 0);
  editor.scrollTop = 0;
}
const canSubmitWordTarget = computed(() => canSubmitForWordLookupMode(wordLookupMode.value));
const submitButtonLabel = computed(() => {
  if (isSubmitting.value) return t('anki.card.submittingButton');
  if (wordLookupMode.value === 'append' || wordLookupMode.value === 'append-full') {
    return t('anki.card.appendButton');
  }
  if (wordLookupMode.value === 'skip') return t('anki.card.existingWordButton');
  return t('anki.card.submitButton');
});
const wordTargetStatus = computed<{ kind: 'info' | 'warn' | 'danger'; text: string } | null>(() => {
  const mode = wordLookupMode.value;
  if (mode === 'checking') {
    return { kind: 'info', text: t('anki.card.wordLookupChecking') };
  }
  if (wordLookupError.value || wordLookup.value?.status === 'error') {
    const localized =
      wordLookup.value?.status === 'error' ? translateErrorCode(wordLookup.value.code, wordLookup.value.params) : null;
    return { kind: 'warn', text: localized ?? t('anki.card.wordLookupFailed') };
  }
  const existing = knownExistingNote.value;
  if (mode === 'append' && existing) {
    return {
      kind: 'info',
      text: t('anki.card.wordExistsAppend', {
        slot: (existing.emptySlotIndex ?? 0) + 1,
        total: existing.slotCount
      })
    };
  }
  if (mode === 'append-full') return { kind: 'danger', text: t('anki.card.wordExistsAppendFull') };
  if (mode === 'skip') return { kind: 'warn', text: t('anki.card.wordExistsSkip') };
  if (mode === 'allow-existing') return { kind: 'info', text: t('anki.card.wordExistsAllow') };
  return null;
});

function clearWordLookupTimer(): void {
  if (wordLookupTimer !== null) {
    clearTimeout(wordLookupTimer);
    wordLookupTimer = null;
  }
}

async function loadWordLookup(): Promise<void> {
  const generation = ++wordLookupGeneration;
  const baseForm = props.baseForm.trim();
  const ankiConnectUrl = props.ankiConnectUrl.trim();
  const deckName = effectiveDeckName.value;
  if (!props.visible || !baseForm || !ankiConnectUrl || !deckName) {
    wordLookup.value = null;
    wordLookupError.value = '';
    isLoadingWordLookup.value = false;
    return;
  }
  isLoadingWordLookup.value = true;
  wordLookupError.value = '';
  try {
    const result = await apiPost<AnkiWordLookupResult>('/api/anki/word-lookup', t('anki.card.wordLookupRequest'), {
      baseForm,
      ankiConnectUrl,
      deckName,
      noteType: props.ankiNoteType,
      ...(props.ankiProfile ? { profile: props.ankiProfile } : {})
    });
    if (generation !== wordLookupGeneration || !props.visible) {
      return;
    }
    wordLookup.value = result;
  } catch (error) {
    if (generation !== wordLookupGeneration || !props.visible) {
      return;
    }
    wordLookup.value = null;
    wordLookupError.value = apiErrorMessage(error, t('anki.card.wordLookupFailed'));
  } finally {
    if (generation === wordLookupGeneration) {
      isLoadingWordLookup.value = false;
    }
  }
}

function scheduleWordLookup(delay = 180): void {
  clearWordLookupTimer();
  wordLookupGeneration += 1;
  wordLookup.value = null;
  wordLookupError.value = '';
  const canLookup =
    props.visible &&
    Boolean(props.baseForm.trim()) &&
    Boolean(props.ankiConnectUrl.trim()) &&
    Boolean(effectiveDeckName.value);
  if (!canLookup) {
    isLoadingWordLookup.value = false;
    return;
  }
  isLoadingWordLookup.value = true;
  wordLookupTimer = setTimeout(() => {
    wordLookupTimer = null;
    void loadWordLookup();
  }, delay);
}

function stopWordAudioPreview() {
  tts.stopKey(activePreviewKey);
  activePreviewKey = '';
}

function previewWordAudio() {
  const audio = wordAudio.value;
  if (!audio || !wordAudioEnabled.value || isSubmitting.value) return;
  wordAudioPreviewError.value = '';
  stopActiveSelectionPreview();
  activePreviewKey = wordAudioPreviewKey.value;
  void tts.speak(audio.text, activePreviewKey, 'word', audio.language, {
    purpose: 'anki-word',
    onError: (code) => {
      wordAudioPreviewError.value = translateErrorCode(code) ?? t('anki.card.wordAudioPreviewFailed');
    }
  });
}

watch(
  () => [props.visible, props.baseForm, props.pronunciationSource, props.reading, definitionLanguage.value] as const,
  async ([visible, baseForm, source, reading, language], _previous, onCleanup) => {
    stopWordAudioPreview();
    wordAudioPreviewError.value = '';
    wordMetadata.value = null;
    wordDefinitionInput.value = '';
    definitionSourceId.value = '';
    wordAudioEnabled.value = false;
    if (!visible || !baseForm.trim()) {
      isLoadingWordMetadata.value = false;
      return;
    }

    let obsolete = false;
    onCleanup(() => {
      obsolete = true;
    });
    isLoadingWordMetadata.value = true;
    try {
      const metadata = await resolveAnkiWordMetadata(
        baseForm,
        source?.surface ?? '',
        reading,
        source?.language ?? language
      );
      if (!obsolete) {
        wordMetadata.value = metadata;
        wordDefinitionInput.value = metadata.definition;
        definitionSourceId.value = metadata.definitionSources[0]?.dictionaryId ?? '';
        wordAudioEnabled.value = showWordAudioOption.value;
      }
    } finally {
      if (!obsolete) {
        isLoadingWordMetadata.value = false;
      }
    }
  },
  { immediate: true }
);

watch(
  showWordAudioOption,
  (available) => {
    if (!available) {
      wordAudioEnabled.value = false;
      stopWordAudioPreview();
      wordAudioPreviewError.value = '';
      return;
    }
    wordAudioEnabled.value = true;
  },
  { immediate: true }
);

watch(
  () =>
    [
      props.visible,
      props.baseForm,
      props.ankiConnectUrl,
      effectiveDeckName.value,
      props.ankiNoteType,
      props.ankiProfile
    ] as const,
  () => {
    scheduleWordLookup();
  },
  { immediate: true }
);

watch(wordAudioEnabled, (enabled) => {
  if (!enabled) {
    stopWordAudioPreview();
    wordAudioPreviewError.value = '';
  }
});

const songIdRef = toRef(props, 'songId');
const grammarDisabled = computed(() => !props.visible);
const { result: grammarResult } = useGrammarSidecar({
  songId: songIdRef,
  disabled: grammarDisabled
});

// The lyric lines to display (all lines of the song)
const displayLines = computed(() => allLines.value);

// Lines with matching base form — used to mark hit lines
const hitTimes = computed(() => {
  const results = new Set<number>();
  // The primary hit time is always a hit
  results.add(props.hitTime);
  return results;
});

const isHitLine = (time: number) => hitTimes.value.has(time);

// 只给命中行计算目标词高亮；非命中行保持原文直出。
const hitLyricSegments = computed(() => {
  const hitLine = allLines.value.find((line) => isHitLine(line.time));
  if (!hitLine) {
    return [];
  }
  return buildAnkiHitHighlightSegments(
    hitLine.rawText,
    hitLine.tokens,
    props.baseForm,
    props.pronunciationSource?.surface
  );
});

// Ordered selected lines for preview / submission
const selectedLines = computed(() => allLines.value.filter((l) => selectedTimes.value.has(l.time)));

const isLocalVideo = computed(() => isVideoSongId(props.songId) && !isWebDavVideoSongId(props.songId));
const hasImageMapping = computed(() => {
  const profile = props.ankiProfile;
  return profile ? getConfiguredImageFields(profile).length > 0 : false;
});
const shouldOfferVideoStill = computed(() => isLocalVideo.value && hasImageMapping.value);
const showVideoStillMappingHint = computed(() => isLocalVideo.value && !hasImageMapping.value);

function resetVideoStillState() {
  videoStillEnabled.value = shouldOfferVideoStill.value;
}

const paragraphCandidates = computed(() =>
  buildAnkiParagraphCandidates({
    result: grammarResult.value,
    lines: allLines.value,
    hitTime: props.hitTime,
    preferredBlockId: props.paragraphBlockId,
    convertSimplifiedContent: shouldConvertSimplifiedContent.value
  })
);

const selectedParagraphCandidate = computed(
  () => paragraphCandidates.value.find((candidate) => candidate.blockId === selectedParagraphBlockId.value) ?? null
);

const selectedAudioRange = computed(() => getAnkiAudioRange(selectedLines.value, timingDisplayLines.value));
const selectionPreviewKey = computed(() => {
  const range = selectedAudioRange.value;
  if (!range) return '';
  const modeKey = paragraphMode.value ? `paragraph:${selectedParagraphCandidate.value?.blockId ?? ''}` : 'lines';
  return `anki-selection:${props.songId}:${modeKey}:${range.startSec}:${range.endSec}`;
});
const isSelectionPreviewActive = computed(
  () =>
    Boolean(selectionPreviewKey.value) &&
    (props.selectionPreviewActiveKey === selectionPreviewKey.value ||
      props.selectionPreviewPendingKey === selectionPreviewKey.value)
);
const canPreviewSelection = computed(
  () => Boolean(selectionPreviewKey.value) && !isLoadingLyrics.value && !isSubmitting.value
);
const submitDisabled = computed(
  () =>
    selectedLines.value.length === 0 ||
    isSubmitting.value ||
    isLoadingWordMetadata.value ||
    submitFeedback.value?.type === 'success' ||
    (paragraphMode.value && !selectedParagraphCandidate.value) ||
    !canSubmitWordTarget.value ||
    definitionEmpty.value ||
    definitionTooLong.value ||
    (showWordAudioOption.value && wordAudioEnabled.value && !wordAudio.value)
);

function stopActiveSelectionPreview() {
  if (!activeSelectionPreviewKey) return;
  props.stopSelectionPreview(activeSelectionPreviewKey);
  activeSelectionPreviewKey = '';
}

function toggleSelectionPreview() {
  const range = selectedAudioRange.value;
  const key = selectionPreviewKey.value;
  if (!range || !key || isLoadingLyrics.value || isSubmitting.value) return;
  stopWordAudioPreview();
  activeSelectionPreviewKey = key;
  props.previewSelection(range.startSec, range.endSec, key, props.songId);
}

watch(selectionPreviewKey, (next) => {
  if (activeSelectionPreviewKey && activeSelectionPreviewKey !== next) {
    stopActiveSelectionPreview();
  }
});

function paragraphOptionLabel(candidate: AnkiParagraphCandidate): string {
  return t('anki.card.paragraphOption', { index: candidate.ordinal, lines: candidate.lines.length });
}

function resetParagraphState() {
  paragraphMode.value = false;
  selectedParagraphBlockId.value = null;
  savedLineSelection.value = null;
}

function applyParagraphCandidate(candidate: AnkiParagraphCandidate) {
  selectedParagraphBlockId.value = candidate.blockId;
  selectedTimes.value = new Set(candidate.lines.map((line) => line.time));
}

function enterParagraphMode() {
  const candidate = selectedParagraphCandidate.value;
  if (!candidate) return;
  savedLineSelection.value = new Set(selectedTimes.value);
  paragraphMode.value = true;
  submitFeedback.value = null;
  applyParagraphCandidate(candidate);
}

function handleParagraphBlockChange(value: unknown) {
  if (typeof value !== 'string') return;
  const candidate = paragraphCandidates.value.find((entry) => entry.blockId === value);
  if (!candidate) return;
  selectedParagraphBlockId.value = candidate.blockId;
  if (paragraphMode.value) {
    applyParagraphCandidate(candidate);
  }
}

function exitParagraphMode() {
  if (!paragraphMode.value) return;
  paragraphMode.value = false;
  if (savedLineSelection.value !== null) {
    selectedTimes.value = new Set(savedLineSelection.value);
  }
  savedLineSelection.value = null;
}

function toggleLine(time: number) {
  if (isHitLine(time)) return;
  const next = toggleContiguousSelection(allLines.value, selectedTimes.value, props.hitTime, time);
  if (next) {
    selectedTimes.value = next;
  }
}

function resetToHitLine() {
  exitParagraphMode();
  selectedTimes.value = selectHitLineOnly(allLines.value, props.hitTime);
}

function scrollToHitLine() {
  const container = lyricListRef.value;
  if (!container) return;
  const target = container.querySelector<HTMLElement>(`[data-line-time="${props.hitTime}"]`);
  if (!target) return;

  const containerRect = container.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const delta = targetRect.top - containerRect.top - (container.clientHeight - targetRect.height) / 2;
  container.scrollTop = Math.max(0, container.scrollTop + delta);
}

async function loadLyrics() {
  const generation = ++lyricsRequestGeneration;
  const songId = props.songId.trim();
  resetParagraphState();
  selectedTimes.value = new Set();
  if (!songId) {
    allLines.value = [];
    timingDisplayLines.value = [];
    isLoadingLyrics.value = false;
    return;
  }
  isLoadingLyrics.value = true;
  try {
    const [payload, songLines] = await Promise.all([
      apiGet<{ entries: LyricsMetadataEntry[] }>(
        `/api/lyrics-metadata?songId=${encodeURIComponent(songId)}`,
        t('anki.card.loadLyricsRequest')
      ),
      apiClient.songLines(songId)
    ]);
    if (generation !== lyricsRequestGeneration || !props.visible || props.songId.trim() !== songId) {
      return;
    }
    // 只保留展示 + 制卡需要的字段：tokens 必须带上（SentFuriganaN 的注音与高亮由它生成）。
    allLines.value = (payload.entries ?? []).map((entry) => ({
      time: entry.time,
      rawText: entry.rawText,
      translationText: entry.translationText,
      ...(entry.tokens?.length
        ? {
            tokens: entry.tokens.map((token) => ({
              surface: token.surface,
              base: token.base,
              ...(token.reading ? { reading: token.reading } : {}),
              ...(token.pos ? { pos: token.pos } : {})
            }))
          }
        : {})
    }));
    const builtDisplayLines = buildDisplayLyricLines(songLines);
    // 在线 / 缓存曲目可能没有 `/api/song-lines` 行：用元信息条目构造仅含时间的展示行，
    // 仍由 getDisplayLineEndTime 走「下一行 − 0.2s / 末行 5s」同一口径。
    timingDisplayLines.value =
      builtDisplayLines.length > 0
        ? builtDisplayLines
        : allLines.value.map((line) => ({ time: line.time, rawText: line.rawText, endTime: null }));
    // 命中行始终是选择锚点；歌词行缺失时保持空选择并禁用提交。
    selectedTimes.value = selectHitLineOnly(allLines.value, props.hitTime);
  } catch {
    if (generation !== lyricsRequestGeneration || !props.visible || props.songId.trim() !== songId) {
      return;
    }
    allLines.value = [];
    timingDisplayLines.value = [];
  } finally {
    if (generation === lyricsRequestGeneration) {
      isLoadingLyrics.value = false;
    }
  }

  if (generation !== lyricsRequestGeneration || !props.visible) {
    return;
  }
  await nextTick();
  if (generation !== lyricsRequestGeneration || !props.visible) {
    return;
  }
  scrollToHitLine();
}

async function handleSubmit() {
  if (submitDisabled.value) return;

  submitFeedback.value = null;
  wordAudioPreviewError.value = '';
  stopWordAudioPreview();
  stopActiveSelectionPreview();

  const deckName = localDeckName.value.trim() || props.ankiProfile?.defaultDeck?.trim() || '';
  if (!deckName) {
    setFeedback('error', t('anki.card.missingDeck'));
    return;
  }
  if (props.ankiProfile && !props.ankiNoteType.trim()) {
    setFeedback('error', t('anki.card.missingNoteType'));
    return;
  }

  // 导出和试听直接使用同一个区间。
  const sorted = [...selectedLines.value].sort((a, b) => a.time - b.time);
  const range = selectedAudioRange.value;
  if (!range) return;
  const videoStillTimeSec =
    shouldOfferVideoStill.value && videoStillEnabled.value
      ? getAnkiVideoStillTimeSec(sorted, timingDisplayLines.value, props.hitTime)
      : null;

  isSubmitting.value = true;

  const paragraphCandidate = paragraphMode.value ? selectedParagraphCandidate.value : null;
  const paragraphDraft: AnkiParagraphDraft | undefined = paragraphCandidate
    ? {
        blockId: paragraphCandidate.blockId,
        text: paragraphCandidate.text,
        translation: paragraphCandidate.meaning
      }
    : undefined;
  // 段落源行按 Suta sourceOrder 提交，使文本与源分词保持同一顺序；音频仍按时间排序计算。
  const submittedLines = paragraphCandidate ? paragraphCandidate.lines : sorted;
  const submittedWordDefinition = showNewWordOptions.value ? wordDefinitionInput.value.trim() : '';

  const payload: AnkiCardPayload = {
    baseForm: props.baseForm,
    reading: wordMetadata.value ? wordMetadata.value.reading : props.reading,
    songId: props.songId,
    selectedLines: submittedLines,
    ...(paragraphDraft ? { paragraphDraft } : {}),
    deckName,
    noteType: props.ankiNoteType,
    ankiConnectUrl: props.ankiConnectUrl,
    audioFilePath: '',
    audioStartSec: range.startSec,
    audioEndSec: range.endSec,
    ...(videoStillTimeSec !== null ? { videoStillTimeSec } : {}),
    ...(showWordAudioOption.value && wordAudioEnabled.value && wordAudio.value ? { wordAudio: wordAudio.value } : {}),
    ...(submittedWordDefinition ? { wordDefinition: submittedWordDefinition } : {}),
    songVolumeGain: props.songVolumeGain,
    ...(props.pos ? { pos: props.pos } : {}),
    ...(props.sourceTitle ? { sourceTitle: props.sourceTitle } : {}),
    ...(props.ankiProfile ? { profile: props.ankiProfile } : {}),
    ...(props.ankiSyncAfterAdd ? { syncAfterAdd: true } : {})
  };

  emit('submit', payload);
}

function handleClose() {
  if (isSubmitting.value) return;
  clearWordLookupTimer();
  wordLookupGeneration += 1;
  isLoadingWordLookup.value = false;
  stopWordAudioPreview();
  stopActiveSelectionPreview();
  resetParagraphState();
  videoStillEnabled.value = false;
  submitFeedback.value = null;
  emit('close');
}

function handleDialogOpenChange(open: boolean) {
  if (!open) {
    handleClose();
  }
}

/** 结果反馈（沿用同一块反馈区）：`warnings` 是软失败提示，逐条排在主文案下面。 */
function setFeedback(type: 'success' | 'error', message: string, warnings: string[] = []) {
  isSubmitting.value = false;
  submitFeedback.value = { type, message, warnings };
  if (type === 'error') {
    scheduleWordLookup(0);
  }
}

// Expose so parent can set feedback after submit resolves
defineExpose({ setFeedback });

watch(
  paragraphCandidates,
  (candidates) => {
    if (paragraphMode.value) {
      if (!candidates.some((candidate) => candidate.blockId === selectedParagraphBlockId.value)) {
        exitParagraphMode();
      }
      return;
    }
    if (candidates.length === 0) {
      selectedParagraphBlockId.value = null;
      return;
    }
    if (!candidates.some((candidate) => candidate.blockId === selectedParagraphBlockId.value)) {
      selectedParagraphBlockId.value = candidates[0].blockId;
    }
  },
  { immediate: true }
);

watch(
  () => [props.visible, props.songId, props.hitTime, props.paragraphBlockId] as const,
  ([visible, songId, hitTime, paragraphBlockId], previous) => {
    if (!visible) {
      stopWordAudioPreview();
      stopActiveSelectionPreview();
      lyricsRequestGeneration += 1;
      isLoadingLyrics.value = false;
      resetParagraphState();
      videoStillEnabled.value = false;
      selectedTimes.value = new Set();
      allLines.value = [];
      timingDisplayLines.value = [];
      return;
    }
    const targetChanged =
      !previous ||
      previous[0] !== visible ||
      previous[1] !== songId ||
      previous[2] !== hitTime ||
      previous[3] !== paragraphBlockId;
    if (!targetChanged) return;
    localDeckName.value = props.ankiDeckName;
    submitFeedback.value = null;
    isSubmitting.value = false;
    resetVideoStillState();
    void loadLyrics();
  },
  { immediate: true }
);

watch(
  () => props.ankiDeckName,
  (val) => {
    localDeckName.value = val;
  }
);

onBeforeUnmount(() => {
  lyricsRequestGeneration += 1;
  clearWordLookupTimer();
  wordLookupGeneration += 1;
  stopWordAudioPreview();
  stopActiveSelectionPreview();
});
</script>
