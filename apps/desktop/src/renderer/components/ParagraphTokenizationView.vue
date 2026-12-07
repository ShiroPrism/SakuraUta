<template>
  <div
    ref="scrollContainerRef"
    data-paragraph-token-scroll
    class="ok-scroll flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-3 pt-2 pb-3"
    style="overflow-anchor: none"
    @wheel.passive="markManualScrollIntent"
    @pointerdown="markManualScrollIntent"
    @touchstart.passive="markManualScrollIntent"
  >
    <div
      v-if="isLoading && lines.length === 0"
      class="flex flex-1 items-center justify-center text-sm text-[var(--ok-text-secondary)]"
    >
      {{ t('lyrics.tokenization.loading') }}
    </div>

    <div
      v-else-if="lines.length === 0"
      class="flex flex-1 items-center justify-center text-sm text-[var(--ok-text-muted)]"
    >
      {{ t('lyrics.tokenization.paragraphEmpty') }}
    </div>

    <div
      v-for="line in lines"
      v-else
      :key="line.lineId"
      :data-paragraph-token-line-id="line.lineId"
      :aria-current="line.active ? 'true' : undefined"
      class="rounded-[10px] border px-3 py-2 transition-colors duration-[var(--ok-motion-quick)]"
      :class="[
        line.active
          ? 'border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)]'
          : 'border-transparent bg-transparent hover:bg-[var(--ok-surface-2)]/50',
        isFlightHidden ? 'opacity-0' : ''
      ]"
    >
      <PlaybackTokenFlow
        data-paragraph-token-line-text
        :line="line"
        :furigana-enabled="furiganaEnabled"
        :show-romaji="showRomaji"
        :active-token-key="activeTokenKey"
        @select-token="(token, tokenKey, event) => forwardTokenSelection(line, token, tokenKey, event)"
      />

      <div
        v-if="!line.hasTokens && line.romajiText"
        class="paragraph-disclosure paragraph-romaji-disclosure"
        :class="{ 'is-collapsed': !showRomaji }"
        :aria-hidden="showRomaji ? undefined : 'true'"
      >
        <div class="paragraph-disclosure-inner">
          <p class="mt-1 text-[12px] leading-5 tracking-wide text-[var(--ok-text-secondary)] [overflow-wrap:anywhere]">
            {{ line.romajiText }}
          </p>
        </div>
      </div>

      <div class="paragraph-token-footer mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div
          v-if="line.translationText"
          class="paragraph-disclosure paragraph-translation-disclosure"
          :class="{ 'is-collapsed': !showTranslation }"
          :aria-hidden="showTranslation ? undefined : 'true'"
        >
          <div class="paragraph-disclosure-inner">
            <p
              class="min-w-0 select-text border-l-2 pl-3 text-[14px] leading-[22px] text-[var(--ok-text-secondary)] [overflow-wrap:anywhere]"
              :class="line.active ? 'border-[var(--ok-brand)]' : 'border-[var(--ok-border)]'"
            >
              {{ line.translationText }}
            </p>
          </div>
        </div>

        <div class="ml-auto flex shrink-0 items-center gap-1.5">
          <span
            v-if="line.active"
            class="border border-[var(--ok-brand-muted)] bg-transparent text-[var(--ok-brand-text)]"
            :class="TOKENIZATION_FOOTER_CONTROL_GEOMETRY_CLASS"
          >
            {{ t('lyrics.tokenization.currentLineBadge') }}
          </span>

          <button
            type="button"
            class="cursor-pointer text-[var(--ok-text-secondary)] transition-colors duration-[var(--ok-motion-quick)] hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)] disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-[var(--ok-surface-2)] disabled:hover:text-[var(--ok-text-secondary)]"
            :class="[
              TOKENIZATION_FOOTER_CONTROL_GEOMETRY_CLASS,
              line.active ? 'bg-[var(--ok-surface-1)]' : 'bg-[var(--ok-surface-2)]'
            ]"
            :disabled="previewDisabled"
            :aria-pressed="previewingLineId === line.lineId"
            :aria-label="
              previewDisabled
                ? t('lyrics.tokenization.previewDisabledTitle')
                : previewingLineId === line.lineId
                  ? t('lyrics.tokenization.stopPreviewLine')
                  : t('lyrics.tokenization.previewLine')
            "
            :title="
              previewDisabled
                ? t('lyrics.tokenization.previewDisabledTitle')
                : previewingLineId === line.lineId
                  ? t('lyrics.tokenization.stopPreviewLine')
                  : t('lyrics.tokenization.previewLine')
            "
            @click="emit('play-line', line.lineId)"
          >
            <RotateCcw v-if="previewingLineId !== line.lineId" class="size-3 shrink-0" aria-hidden="true" />
            <Square v-else class="size-3 shrink-0" aria-hidden="true" />
            <span>
              {{
                previewingLineId === line.lineId
                  ? t('lyrics.tokenization.actionStop')
                  : t('lyrics.tokenization.actionReplay')
              }}
            </span>
          </button>

          <button
            v-if="lineTtsLanguage(line)"
            type="button"
            class="cursor-pointer text-[var(--ok-text-secondary)] transition-colors duration-[var(--ok-motion-quick)] hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)] disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-[var(--ok-surface-2)] disabled:hover:text-[var(--ok-text-secondary)]"
            :class="[
              TOKENIZATION_FOOTER_CONTROL_GEOMETRY_CLASS,
              line.active ? 'bg-[var(--ok-surface-1)]' : 'bg-[var(--ok-surface-2)]'
            ]"
            :disabled="isLineTtsDisabled(line)"
            :aria-pressed="isLineSpeaking(line) || isLineSynthesizing(line)"
            :aria-label="lineTtsTitle(line)"
            :title="lineTtsTitle(line)"
            @click="onSpeakLine(line)"
          >
            <LoaderCircle v-if="isLineSynthesizing(line)" class="size-3 shrink-0 animate-spin" aria-hidden="true" />
            <Square v-else-if="isLineSpeaking(line)" class="size-3 shrink-0" aria-hidden="true" />
            <Volume2 v-else class="size-3 shrink-0" aria-hidden="true" />
            <span>
              {{ isLineSpeaking(line) ? t('lyrics.tokenization.actionStop') : t('lyrics.tokenization.actionRead') }}
            </span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { LoaderCircle, RotateCcw, Square, Volume2 } from '@lucide/vue';
import type { TokenDetail } from '@shared/types/tokenization.js';
import { isTtsLanguage, type TtsLanguage } from '@shared/types/tts.js';
import { useTtsPlayer } from '../composables/useTtsPlayer.js';
import { ttsDisconnectedHint, ttsStopLabel } from '../utils/displayLabels.js';
import { centerRowInScroller, type CenterRowMode } from '../utils/centerRowInScroller.js';
import type { ParagraphTokenLine } from '../utils/paragraphTokenization.js';
import { cancelSmoothScroll } from '../utils/smoothScroll.js';
import { TOKENIZATION_FOOTER_CONTROL_GEOMETRY_CLASS } from '../utils/tokenizationFooterControls.js';
import PlaybackTokenFlow from './PlaybackTokenFlow.vue';

interface Props {
  songId: string;
  lines: ParagraphTokenLine[];
  isLoading: boolean;
  furiganaEnabled: boolean;
  showTranslation: boolean;
  showRomaji: boolean;
  previewDisabled: boolean;
  previewingLineId: string | null;
  activeTokenKey: string | null;
  pauseAutoScroll: boolean;
  isFlightHidden?: boolean;
}

const props = defineProps<Props>();
const { t } = useI18n();

const emit = defineEmits<{
  'select-token': [token: TokenDetail, line: ParagraphTokenLine, tokenKey: string, event: MouseEvent];
  'play-line': [lineId: string];
}>();

const MANUAL_SCROLL_RESUME_MS = 850;
const LAYOUT_CENTER_DEBOUNCE_MS = 70;
const ROMAJI_LAYOUT_HOLD_MS = 650;

const scrollContainerRef = ref<HTMLElement | null>(null);
const activeLineId = computed(() => props.lines.find((line) => line.active)?.lineId ?? null);

let manualScrollUntil = 0;
let suppressLayoutCenterUntil = 0;
let resizeObserver: ResizeObserver | null = null;
let layoutCenterTimer: number | null = null;
const observedRows = new Set<Element>();

function forwardTokenSelection(
  line: ParagraphTokenLine,
  token: TokenDetail,
  tokenKey: string,
  event: MouseEvent
): void {
  emit('select-token', token, line, tokenKey, event);
}

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function clearLayoutCenterTimer(): void {
  if (layoutCenterTimer !== null) {
    window.clearTimeout(layoutCenterTimer);
    layoutCenterTimer = null;
  }
}

function markManualScrollIntent(): void {
  manualScrollUntil = Date.now() + MANUAL_SCROLL_RESUME_MS;
  clearLayoutCenterTimer();
  const container = scrollContainerRef.value;
  if (container) {
    cancelSmoothScroll(container);
  }
}

function centerActiveLine(mode: CenterRowMode = 'smooth'): void {
  const lineId = activeLineId.value;
  if (!lineId || props.pauseAutoScroll || props.isFlightHidden) {
    return;
  }
  if (mode === 'smooth' && Date.now() < manualScrollUntil) {
    return;
  }
  const container = scrollContainerRef.value;
  if (!container || container.clientHeight <= 0) {
    return;
  }
  const target = container.querySelector<HTMLElement>(`[data-paragraph-token-line-id="${CSS.escape(lineId)}"]`);
  if (!target) {
    return;
  }
  centerRowInScroller(container, target, mode);
}

function scheduleCenterAfterLayout(): void {
  if (props.pauseAutoScroll || props.isFlightHidden || Date.now() < suppressLayoutCenterUntil) {
    return;
  }
  clearLayoutCenterTimer();
  layoutCenterTimer = window.setTimeout(
    () => {
      layoutCenterTimer = null;
      void nextTick(() => centerActiveLine('smooth'));
    },
    prefersReducedMotion() ? 0 : LAYOUT_CENTER_DEBOUNCE_MS
  );
}

function syncObservedRows(): void {
  const container = scrollContainerRef.value;
  if (!container || !resizeObserver) {
    return;
  }
  const rows = new Set<Element>(container.querySelectorAll('[data-paragraph-token-line-id]'));
  for (const row of observedRows) {
    if (!rows.has(row)) {
      resizeObserver.unobserve(row);
      observedRows.delete(row);
    }
  }
  for (const row of rows) {
    if (!observedRows.has(row)) {
      resizeObserver.observe(row);
      observedRows.add(row);
    }
  }
}

// ── 逐句朗读（TTS，ADR-0034 插曲的消费者）──────────────────────────────────
const tts = useTtsPlayer();
let activeSpeakKey = '';

function lineTtsLanguage(line: ParagraphTokenLine): TtsLanguage | null {
  return isTtsLanguage(line.language) ? line.language : null;
}

function lineTtsKey(line: ParagraphTokenLine): string {
  return props.songId ? `paragraph-line:${props.songId}:${line.lineId}` : '';
}

function isLineSynthesizing(line: ParagraphTokenLine): boolean {
  const key = lineTtsKey(line);
  return key !== '' && tts.synthesizingKey.value === key;
}

function isLineSpeaking(line: ParagraphTokenLine): boolean {
  const key = lineTtsKey(line);
  return key !== '' && tts.playingKey.value === key;
}

function isLineTtsDisabled(line: ParagraphTokenLine): boolean {
  const lang = lineTtsLanguage(line);
  return !lang || !line.rawText.trim() || tts.isEngineOffline(lang);
}

function lineTtsTitle(line: ParagraphTokenLine): string {
  const lang = lineTtsLanguage(line);
  if (!lang) {
    return t('lyrics.tokenization.ttsUnsupportedLanguage');
  }
  if (tts.isEngineOffline(lang)) {
    return ttsDisconnectedHint();
  }
  if (isLineSpeaking(line) || isLineSynthesizing(line)) {
    return ttsStopLabel();
  }
  return t('lyrics.tokenization.ttsReadThisLine');
}

function onSpeakLine(line: ParagraphTokenLine): void {
  const lang = lineTtsLanguage(line);
  const key = lineTtsKey(line);
  if (!lang || !key) {
    return;
  }
  activeSpeakKey = key;
  void tts.speak(line.rawText, key, 'line', lang);
}

watch(
  [() => props.lines, () => props.showTranslation],
  () => {
    void nextTick(() => {
      syncObservedRows();
      scheduleCenterAfterLayout();
    });
  },
  { flush: 'post' }
);

watch(
  [() => props.showRomaji, () => props.furiganaEnabled],
  () => {
    suppressLayoutCenterUntil = Date.now() + ROMAJI_LAYOUT_HOLD_MS;
    clearLayoutCenterTimer();
    const container = scrollContainerRef.value;
    if (container) {
      cancelSmoothScroll(container);
    }
  },
  { flush: 'sync' }
);

watch(activeLineId, (nextLineId) => {
  if (!nextLineId) {
    return;
  }
  void nextTick(() => centerActiveLine('smooth'));
});

watch(
  () => props.pauseAutoScroll,
  (paused) => {
    if (paused) {
      clearLayoutCenterTimer();
      const container = scrollContainerRef.value;
      if (container) {
        cancelSmoothScroll(container);
      }
      return;
    }
    scheduleCenterAfterLayout();
  }
);

watch(
  () => props.isFlightHidden,
  (hidden) => {
    if (hidden) {
      clearLayoutCenterTimer();
      const container = scrollContainerRef.value;
      if (container) {
        cancelSmoothScroll(container);
      }
      return;
    }
    void nextTick(() => {
      syncObservedRows();
      scheduleCenterAfterLayout();
    });
  }
);

onMounted(() => {
  void tts.refreshEngineState();
  const container = scrollContainerRef.value;
  if (container && typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      scheduleCenterAfterLayout();
    });
    resizeObserver.observe(container);
  }
  void nextTick(() => {
    syncObservedRows();
    if (!props.isFlightHidden) {
      centerActiveLine('instant');
    }
  });
});

onBeforeUnmount(() => {
  clearLayoutCenterTimer();
  resizeObserver?.disconnect();
  resizeObserver = null;
  observedRows.clear();
  if (scrollContainerRef.value) {
    cancelSmoothScroll(scrollContainerRef.value);
  }
  tts.stopKey(activeSpeakKey);
});
</script>

<style scoped>
.paragraph-disclosure {
  display: grid;
  grid-template-rows: 1fr;
  transition: grid-template-rows var(--ok-motion-base) var(--ok-ease);
}

.paragraph-disclosure.is-collapsed {
  grid-template-rows: 0fr;
}

.paragraph-disclosure-inner {
  min-height: 0;
  overflow: hidden;
  opacity: 1;
  transform: translateY(0);
  transition:
    opacity var(--ok-motion-base) var(--ok-ease),
    transform var(--ok-motion-base) var(--ok-ease);
}

.paragraph-disclosure.is-collapsed .paragraph-disclosure-inner {
  opacity: 0;
  transform: translateY(-3px);
}

.paragraph-translation-disclosure {
  flex: 1 0 13rem;
  min-width: min(13rem, 100%);
  max-width: 100%;
}

@media (prefers-reduced-motion: reduce) {
  .paragraph-disclosure,
  .paragraph-disclosure-inner {
    transition: none;
  }
}
</style>
