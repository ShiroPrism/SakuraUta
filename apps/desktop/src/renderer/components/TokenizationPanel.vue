<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <div
      class="flex min-h-[48px] flex-none flex-wrap items-center justify-between gap-2 border-b border-[var(--ok-divider)] px-4 py-2"
    >
      <div
        ref="viewToggleRef"
        role="tablist"
        :aria-label="t('lyrics.tokenization.viewToggleAria')"
        class="relative inline-flex items-center rounded-lg border border-[var(--ok-border)] bg-[var(--ok-surface-2)] p-0.5"
      >
        <span
          v-show="viewToggleIndicator.ready.value"
          aria-hidden="true"
          data-tab-indicator="token-view"
          class="token-view-indicator pointer-events-none absolute top-0 left-0 rounded-md bg-[var(--ok-chip-active-bg)]"
          :class="viewToggleIndicator.animated.value ? 'token-view-indicator--animated' : ''"
          :style="viewToggleIndicator.style.value"
        ></span>
        <button
          type="button"
          role="tab"
          data-tab-key="line"
          :aria-selected="activeToggleMode === 'line'"
          class="relative z-10 cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors duration-[var(--ok-motion-quick)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)]"
          :class="
            activeToggleMode === 'line'
              ? ['text-[var(--ok-brand-text)]', viewToggleIndicator.ready.value ? '' : 'bg-[var(--ok-chip-active-bg)]']
              : 'text-[var(--ok-text-secondary)] hover:text-[var(--ok-text-primary)]'
          "
          @click="requestViewMode('line')"
        >
          {{ t('lyrics.tokenization.lineTab') }}
        </button>
        <button
          type="button"
          role="tab"
          data-tab-key="paragraph"
          :disabled="!canSwitchToParagraph"
          :title="!canSwitchToParagraph ? t('lyrics.tokenization.paragraphUnavailableTitle') : undefined"
          :aria-selected="activeToggleMode === 'paragraph'"
          class="relative z-10 cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors duration-[var(--ok-motion-quick)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)] disabled:cursor-not-allowed disabled:opacity-45"
          :class="
            activeToggleMode === 'paragraph'
              ? ['text-[var(--ok-brand-text)]', viewToggleIndicator.ready.value ? '' : 'bg-[var(--ok-chip-active-bg)]']
              : 'text-[var(--ok-text-secondary)] hover:text-[var(--ok-text-primary)]'
          "
          @click="requestViewMode('paragraph')"
        >
          {{ t('lyrics.tokenization.paragraphTab') }}
        </button>
      </div>

      <div
        v-if="canShowFuriganaToggle || canShowTranslationToggle || canShowRomajiToggle"
        class="flex flex-wrap items-center justify-end gap-1.5"
      >
        <button
          v-if="canShowFuriganaToggle"
          type="button"
          :aria-pressed="furiganaEnabled"
          class="cursor-pointer rounded-full border px-2.5 py-1 text-xs transition-colors duration-[var(--ok-motion-quick)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)]"
          :class="
            furiganaEnabled
              ? 'border-[var(--ok-chip-active-border)] bg-[var(--ok-chip-active-bg)] text-[var(--ok-text-primary)]'
              : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)]'
          "
          @click="toggleFurigana"
        >
          {{ t('lyrics.tokenization.furiganaToggle') }}
        </button>
        <button
          v-if="canShowTranslationToggle"
          type="button"
          :aria-pressed="showParagraphTranslation"
          class="cursor-pointer rounded-full border px-2.5 py-1 text-xs transition-colors duration-[var(--ok-motion-quick)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)]"
          :class="
            showParagraphTranslation
              ? 'border-[var(--ok-chip-active-border)] bg-[var(--ok-chip-active-bg)] text-[var(--ok-text-primary)]'
              : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)]'
          "
          @click="toggleParagraphTranslation"
        >
          {{ t('lyrics.tokenization.translationToggle') }}
        </button>
        <button
          v-if="canShowRomajiToggle"
          type="button"
          :aria-pressed="showParagraphRomaji"
          class="cursor-pointer rounded-full border px-2.5 py-1 text-xs transition-colors duration-[var(--ok-motion-quick)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)]"
          :class="
            showParagraphRomaji
              ? 'border-[var(--ok-chip-active-border)] bg-[var(--ok-chip-active-bg)] text-[var(--ok-text-primary)]'
              : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)]'
          "
          @click="toggleParagraphRomaji"
        >
          {{ t('lyrics.tokenization.romajiToggle') }}
        </button>
      </div>
    </div>

    <ParagraphTokenizationView
      v-if="viewMode === 'paragraph' && canSwitchToParagraph"
      :song-id="songId"
      :lines="paragraphLines"
      :is-loading="isParagraphLoading"
      :furigana-enabled="furiganaEnabled"
      :show-translation="showParagraphTranslation"
      :show-romaji="showParagraphRomaji"
      :preview-disabled="paragraphPreviewDisabled"
      :previewing-line-id="paragraphPreviewingLineId"
      :active-token-key="isWordPopupVisible ? activeParagraphTokenKey : null"
      :pause-auto-scroll="isWordPopupVisible"
      :is-flight-hidden="isParagraphLinesHidden"
      @select-token="openParagraphTokenPopup"
      @play-line="playParagraphLine"
    />

    <div
      v-else
      data-token-line-view
      class="flex min-h-0 flex-1 flex-col px-4 pt-2 pb-4"
      :class="isLineViewHidden ? 'opacity-0' : ''"
    >
      <div
        v-if="missingDictionaryLanguageLabel"
        class="mb-2 flex flex-none items-start gap-2 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-2.5 py-2"
        role="status"
      >
        <TriangleAlert class="mt-0.5 size-3.5 shrink-0 text-[var(--ok-text-secondary)]" aria-hidden="true" />
        <p class="min-w-0 text-xs leading-relaxed text-[var(--ok-text-secondary)]">
          {{ t('lyrics.tokenization.missingDictionary', { language: missingDictionaryLanguageLabel }) }}
        </p>
      </div>

      <div v-if="isLoadingTokens" class="flex flex-1 items-center justify-center text-[var(--ok-text-secondary)]">
        <span class="text-sm">{{ t('lyrics.tokenization.loading') }}</span>
      </div>

      <div v-else-if="tokensError" class="flex flex-1 items-center justify-center text-[var(--ok-danger)]">
        <span class="text-sm">{{ tokensError }}</span>
      </div>

      <div v-else-if="!displayedLineTokens" class="flex flex-1 items-center justify-center text-[var(--ok-text-muted)]">
        <span class="text-sm">{{ emptyMessage }}</span>
      </div>

      <div v-else class="min-h-0 flex-1 overflow-y-auto pb-2">
        <div class="pb-3">
          <PlaybackTokenFlow
            v-if="lineFlow"
            :line="lineFlow"
            size="line"
            :furigana-enabled="furiganaEnabled"
            :show-romaji="showParagraphRomaji"
            :active-token-key="isWordPopupVisible ? activeSingleTokenKey : null"
            :fallback-html="displayedLineTokens.rubyText || displayedLineTokens.rawText"
            :fallback-romaji="displayedLineTokens.romajiText"
            @select-token="openSingleTokenPopup"
          />

          <div
            v-if="
              lineLanguage || canReplaySingleLine || (showParagraphTranslation && displayedLineTokens.translationText)
            "
            class="mt-4 flex flex-col gap-2 border-t border-[var(--ok-divider)] pt-3 sm:flex-row sm:items-center"
          >
            <p
              v-if="showParagraphTranslation && displayedLineTokens.translationText"
              class="min-w-0 flex-1 select-text text-sm leading-[22px] text-[var(--ok-text-secondary)] [overflow-wrap:anywhere]"
            >
              {{ displayedLineTranslation }}
            </p>
            <span v-else class="min-w-0 flex-1" aria-hidden="true"></span>
            <div class="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1.5">
              <button
                v-if="canReplaySingleLine"
                type="button"
                class="cursor-pointer text-[var(--ok-text-secondary)] transition-colors duration-[var(--ok-motion-quick)] hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)] disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-[var(--ok-surface-2)] disabled:hover:text-[var(--ok-text-secondary)]"
                :class="[TOKENIZATION_FOOTER_CONTROL_GEOMETRY_CLASS, 'bg-[var(--ok-surface-2)]']"
                :aria-pressed="isSingleLinePreviewActive"
                :title="singleLinePreviewTitle"
                :aria-label="singleLinePreviewTitle"
                @click="replaySingleLine"
              >
                <RotateCcw v-if="!isSingleLinePreviewActive" class="size-3 shrink-0" aria-hidden="true" />
                <Square v-else class="size-3 shrink-0" aria-hidden="true" />
                <span>
                  {{
                    isSingleLinePreviewActive
                      ? t('lyrics.tokenization.actionStop')
                      : t('lyrics.tokenization.actionReplay')
                  }}
                </span>
              </button>
              <button
                v-if="lineLanguage"
                type="button"
                class="cursor-pointer text-[var(--ok-text-secondary)] transition-colors duration-[var(--ok-motion-quick)] hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)] disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-[var(--ok-surface-2)] disabled:hover:text-[var(--ok-text-secondary)]"
                :class="[TOKENIZATION_FOOTER_CONTROL_GEOMETRY_CLASS, 'bg-[var(--ok-surface-2)]']"
                :disabled="lineSpeakDisabled"
                :aria-pressed="isLineReadActive"
                :title="lineSpeakTitle"
                :aria-label="lineSpeakTitle"
                @click="onSpeakLine"
              >
                <LoaderCircle v-if="isLineSynthesizing" class="size-3 shrink-0 animate-spin" aria-hidden="true" />
                <Square v-else-if="isLineSpeaking" class="size-3 shrink-0" aria-hidden="true" />
                <Volume2 v-else class="size-3 shrink-0" aria-hidden="true" />
                <span>
                  {{ isLineSpeaking ? t('lyrics.tokenization.actionStop') : t('lyrics.tokenization.actionRead') }}
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <WordDetailPopup
      v-if="isWordPopupVisible"
      :selected-token="selectedToken"
      :word-detail="wordDetail"
      :is-loading="isLoadingWordDetail"
      :position="wordPopupPosition"
      :can-create-card="canCreateCard"
      @close="closeWordPopup"
      @create-card="createCard"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { LoaderCircle, RotateCcw, Square, TriangleAlert, Volume2 } from '@lucide/vue';
import type { LineTokensResponse, TokenDetail, WordDetailResponse } from '@shared/types/tokenization.js';
import { isTtsLanguage, type TtsLanguage } from '@shared/types/tts.js';
import type { WordPopupOrigin } from '../composables/useWordDetailPopup.js';
import { useTtsPlayer } from '../composables/useTtsPlayer.js';
import { useTokenizerDictionaries } from '../composables/useTokenizerDictionaries.js';
import { useSlidingTabIndicator } from '../composables/useSlidingTabIndicator.js';
import { shouldConvertSimplifiedContent } from '../i18n/index.js';
import type { DisplayLyricLine } from '../types/lyrics.js';
import type { TokenizationEmptyState } from '../types/ui.js';
import { languageLabel, ttsDisconnectedHint, ttsStopLabel } from '../utils/displayLabels.js';
import {
  hasLyricRomaji,
  hasLyricRubyHtml,
  hasLyricTranslation,
  hasParagraphRomaji,
  hasParagraphTranslation
} from '../utils/lyricToggleAvailability.js';
import { buildLinePlaybackKey, findDisplayLineIndex, getDisplayLineEndTime } from '../utils/lyricLines.js';
import {
  buildParagraphTokenSegments,
  shouldShowTokenFurigana,
  type ParagraphTokenLine,
  type TokenizationViewMode
} from '../utils/paragraphTokenization.js';
import { TOKENIZATION_FOOTER_CONTROL_GEOMETRY_CLASS } from '../utils/tokenizationFooterControls.js';
import { displayLrcTranslation } from '../utils/traditionalChinese.js';
import ParagraphTokenizationView from './ParagraphTokenizationView.vue';
import PlaybackTokenFlow from './PlaybackTokenFlow.vue';
import WordDetailPopup from './WordDetailPopup.vue';

interface Point {
  x: number;
  y: number;
}

interface Props {
  songId: string;
  lineTokens: LineTokensResponse | null;
  isLoadingTokens: boolean;
  tokensError: string;
  emptyState: TokenizationEmptyState;
  viewMode: TokenizationViewMode;
  activeTabMode?: TokenizationViewMode;
  canSwitchToParagraph: boolean;
  paragraphLines: ParagraphTokenLine[];
  /** 段落分词当前所属 Suta 块；从该视图打开词卡时透传给重叠段落选择。 */
  paragraphBlockId?: string | null;
  isParagraphLoading: boolean;
  displayedSongLines: DisplayLyricLine[];
  furiganaEnabled: boolean;
  showParagraphTranslation: boolean;
  showParagraphRomaji: boolean;
  paragraphPreviewDisabled: boolean;
  paragraphPreviewingLineId: string | null;
  isParagraphLinesHidden?: boolean;
  isLineViewHidden?: boolean;
  requestViewMode: (mode: TokenizationViewMode) => void;
  toggleFurigana: () => void;
  toggleParagraphTranslation: () => void;
  toggleParagraphRomaji: () => void;
  playParagraphLine: (lineId: string) => void;
  previewLine: (startSec: number, endSec: number | null, key: string) => void;
  stopLinePreview: () => void;
  lineReplaySupported: boolean;
  linePreviewActiveKey: string;
  linePreviewPendingKey: string;
  selectedToken: TokenDetail | null;
  wordDetail: WordDetailResponse | null;
  isLoadingWordDetail: boolean;
  isWordPopupVisible: boolean;
  wordPopupPosition: Point;
  openWordPopup: (token: TokenDetail, event: MouseEvent, origin?: WordPopupOrigin) => void;
  closeWordPopup: () => void;
  canCreateCard: boolean;
  createCard: () => void;
}

const props = defineProps<Props>();
const { t } = useI18n();

const viewToggleRef = ref<HTMLElement | null>(null);
const activeToggleMode = computed(() => props.activeTabMode ?? props.viewMode);
const viewToggleIndicator = useSlidingTabIndicator({
  containerRef: viewToggleRef,
  activeKey: () => activeToggleMode.value,
  isReducedMotion: () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
});

const TOKENIZATION_EMPTY_KEYS: Record<TokenizationEmptyState, string> = {
  'no-song': 'emptyNoSong',
  'lyrics-loading': 'emptyLyricsLoading',
  'no-lyrics': 'emptyNoLyrics',
  'waiting-line': 'emptyWaitingLine',
  'no-tokens': 'emptyNoTokens'
};
const emptyMessage = computed(() => t(`lyrics.tokenization.${TOKENIZATION_EMPTY_KEYS[props.emptyState]}`));

const activeParagraphTokenKey = ref<string | null>(null);
const activeSingleTokenKey = ref<string | null>(null);
watch(
  () => props.isWordPopupVisible,
  (visible) => {
    if (!visible) {
      activeParagraphTokenKey.value = null;
      activeSingleTokenKey.value = null;
    }
  }
);

const openParagraphTokenPopup = (token: TokenDetail, line: ParagraphTokenLine, tokenKey: string, event: MouseEvent) => {
  if (!props.songId) {
    return;
  }
  activeParagraphTokenKey.value = tokenKey;
  props.openWordPopup(token, event, {
    songId: props.songId,
    lineTime: line.time,
    ...(props.paragraphBlockId ? { blockId: props.paragraphBlockId } : {})
  });
};

const canShowParagraphTranslation = computed(() => hasParagraphTranslation(props.paragraphLines));
const canShowParagraphRomaji = computed(() => hasParagraphRomaji(props.paragraphLines));

const displayedLineTokens = computed(() => props.lineTokens);
const displayedLineTranslation = computed(() => {
  const line = displayedLineTokens.value;
  return displayLrcTranslation(line?.translationText, line?.isExternalLrc, shouldConvertSimplifiedContent.value);
});
const isSingleViewActive = computed(() => props.viewMode === 'line' && activeToggleMode.value === 'line');

const lineFlow = computed<Pick<
  ParagraphTokenLine,
  'segments' | 'hasTokens' | 'hasKanjiReading' | 'hasTokenRomaji'
> | null>(() => {
  const line = displayedLineTokens.value;
  if (!line) {
    return null;
  }
  const lineKeyPrefix = `line:${line.songId}:${line.time}`;
  const segments = buildParagraphTokenSegments(line.rawText, line.tokens, lineKeyPrefix);
  return {
    segments,
    hasTokens: segments.some((segment) => segment.kind === 'token'),
    hasKanjiReading: segments.some(
      (segment) => segment.kind === 'token' && shouldShowTokenFurigana(segment.token, true)
    ),
    hasTokenRomaji: segments.some((segment) => segment.kind === 'token' && Boolean(segment.token.romaji?.trim()))
  };
});

const canShowLineTranslation = computed(
  () => hasLyricTranslation(props.displayedSongLines) || Boolean(displayedLineTokens.value?.translationText?.trim())
);
const canShowLineRomaji = computed(
  () =>
    hasLyricRomaji(props.displayedSongLines) ||
    Boolean(lineFlow.value?.hasTokenRomaji || displayedLineTokens.value?.romajiText?.trim())
);
const canShowTranslationToggle = computed(() =>
  isSingleViewActive.value ? canShowLineTranslation.value : canShowParagraphTranslation.value
);
const canShowRomajiToggle = computed(() =>
  isSingleViewActive.value ? canShowLineRomaji.value : canShowParagraphRomaji.value
);
const canShowFuriganaToggle = computed(
  () =>
    hasLyricRubyHtml(props.displayedSongLines) ||
    Boolean(lineFlow.value?.hasKanjiReading) ||
    props.paragraphLines.some((line) => line.hasKanjiReading)
);

const openSingleTokenPopup = (token: TokenDetail, tokenKey: string, event: MouseEvent): void => {
  const line = displayedLineTokens.value;
  if (!isSingleViewActive.value || !line || line.songId !== props.songId) {
    return;
  }
  activeSingleTokenKey.value = tokenKey;
  props.openWordPopup(token, event, { songId: line.songId, lineTime: line.time });
};

watch(
  () => props.songId,
  () => {
    activeParagraphTokenKey.value = null;
    activeSingleTokenKey.value = null;
  }
);

const currentSinglePlaybackRange = computed(() => {
  const line = displayedLineTokens.value;
  if (!props.lineReplaySupported || !line || line.songId !== props.songId) {
    return null;
  }
  const index = findDisplayLineIndex(props.displayedSongLines, line.time);
  if (index < 0) {
    return null;
  }
  const displayLine = props.displayedSongLines[index];
  if (displayLine.rawText.normalize('NFC').trim() !== line.rawText.normalize('NFC').trim()) {
    return null;
  }
  return {
    startSec: displayLine.time,
    endSec: getDisplayLineEndTime(props.displayedSongLines, index),
    key: buildLinePlaybackKey(props.songId, displayLine.time)
  };
});
const canReplaySingleLine = computed(() => currentSinglePlaybackRange.value !== null);
const isSingleLinePreviewing = computed(
  () => currentSinglePlaybackRange.value !== null && props.linePreviewActiveKey === currentSinglePlaybackRange.value.key
);
const isSingleLinePreviewPending = computed(
  () =>
    currentSinglePlaybackRange.value !== null && props.linePreviewPendingKey === currentSinglePlaybackRange.value.key
);
const isSingleLinePreviewActive = computed(() => isSingleLinePreviewing.value || isSingleLinePreviewPending.value);
const singleLinePreviewTitle = computed(() => {
  if (!currentSinglePlaybackRange.value) {
    return t('lyrics.tokenization.previewDisabledTitle');
  }
  return isSingleLinePreviewActive.value
    ? t('lyrics.tokenization.stopPreviewLine')
    : t('lyrics.tokenization.previewLine');
});

const replaySingleLine = (): void => {
  const range = currentSinglePlaybackRange.value;
  if (!range) {
    return;
  }
  if (range.key === props.linePreviewActiveKey || range.key === props.linePreviewPendingKey) {
    props.stopLinePreview();
    return;
  }
  tts.abandon();
  props.previewLine(range.startSec, range.endSec, range.key);
};

const lineLanguage = computed<TtsLanguage | null>(() => {
  const language = displayedLineTokens.value?.language;
  return isTtsLanguage(language) ? language : null;
});

const dictionaryStatus = useTokenizerDictionaries();
const missingDictionaryLanguageLabel = computed(() => {
  const lang = displayedLineTokens.value?.language;
  if (lang === 'ja') {
    const current = dictionaryStatus.items.value.find((item) => item.id === dictionaryStatus.jaState.value.effective);
    return current && !current.usable ? languageLabel('ja') : '';
  }
  if (lang === 'zh') {
    const current = dictionaryStatus.items.value.find((item) => item.id === dictionaryStatus.zhState.value.effective);
    return current && !current.usable ? languageLabel('zh') : '';
  }
  if (lang === 'ko') {
    const current = dictionaryStatus.items.value.find((item) => item.language === 'ko');
    return current && !current.usable ? languageLabel('ko') : '';
  }
  return '';
});

const tts = useTtsPlayer();
let activeLineSpeakKey = '';
const lineSpeakKey = computed(() =>
  displayedLineTokens.value ? `line:${displayedLineTokens.value.songId}:${displayedLineTokens.value.time}` : ''
);
const isLineSynthesizing = computed(
  () => lineSpeakKey.value !== '' && tts.synthesizingKey.value === lineSpeakKey.value
);
const isLineSpeaking = computed(() => lineSpeakKey.value !== '' && tts.playingKey.value === lineSpeakKey.value);
const isLineReadActive = computed(() => isLineSpeaking.value || isLineSynthesizing.value);
const lineSpeakDisabled = computed(
  () => !lineLanguage.value || !displayedLineTokens.value?.rawText.trim() || tts.isEngineOffline(lineLanguage.value)
);
const lineSpeakTitle = computed(() => {
  if (!lineLanguage.value) {
    return t('lyrics.tokenization.ttsUnsupportedLanguage');
  }
  if (tts.isEngineOffline(lineLanguage.value)) {
    return ttsDisconnectedHint();
  }
  if (isLineReadActive.value) {
    return ttsStopLabel();
  }
  return t('lyrics.tokenization.ttsReadThisLine');
});
const onSpeakLine = (): void => {
  if (!lineLanguage.value || !displayedLineTokens.value) {
    return;
  }
  activeLineSpeakKey = lineSpeakKey.value;
  void tts.speak(displayedLineTokens.value.rawText, lineSpeakKey.value, 'line', lineLanguage.value);
};

watch(lineLanguage, (language) => {
  if (language) {
    void tts.refreshEngineState(language);
  }
});

watch(lineSpeakKey, (nextKey) => {
  if (activeLineSpeakKey && activeLineSpeakKey !== nextKey) {
    tts.stopKey(activeLineSpeakKey);
    activeLineSpeakKey = '';
  }
});

watch(isSingleViewActive, (active) => {
  if (!active && activeLineSpeakKey) {
    tts.stopKey(activeLineSpeakKey);
    activeLineSpeakKey = '';
  }
});

onMounted(() => {
  void tts.refreshEngineState(lineLanguage.value ?? undefined);
  void dictionaryStatus.load();
});

onUnmounted(() => {
  tts.stopKey(activeLineSpeakKey);
});
</script>

<style scoped>
.token-view-indicator--animated {
  transition:
    transform 220ms cubic-bezier(0.22, 1, 0.36, 1),
    width 220ms cubic-bezier(0.22, 1, 0.36, 1);
}

@media (prefers-reduced-motion: reduce) {
  .token-view-indicator--animated {
    transition: none;
  }
}
</style>
