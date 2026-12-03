<template>
  <div
    ref="scrollContainerRef"
    data-paragraph-token-scroll
    class="ok-scroll flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-3 pt-2 pb-3"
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
      <div class="flex items-start gap-2.5">
        <div
          data-paragraph-token-body
          class="min-w-0 flex-1"
          :class="
            showTranslation && sideLayout.useSideTranslation ? 'grid items-center gap-x-5' : 'flex flex-col gap-1.5'
          "
          :style="
            showTranslation && sideLayout.useSideTranslation
              ? { gridTemplateColumns: `${sideLayout.tokenColumnWidth}px minmax(0, 1fr)` }
              : undefined
          "
        >
          <div
            data-paragraph-token-line-text
            class="flex max-w-full flex-wrap items-end"
            :class="line.hasTokens ? 'gap-x-1.5 gap-y-2' : ''"
          >
            <template v-for="(segment, segIndex) in line.segments" :key="`${line.lineId}-${segIndex}`">
              <button
                v-if="segment.kind === 'token'"
                type="button"
                class="inline-flex cursor-pointer flex-col items-center rounded-md text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)]"
                :title="tokenTitle(segment.token)"
                @mouseenter="hoveredTokenKey = segment.tokenKey"
                @mouseleave="clearHoveredToken(segment.tokenKey)"
                @focus="hoveredTokenKey = segment.tokenKey"
                @blur="clearHoveredToken(segment.tokenKey)"
                @click="(event) => emit('select-token', segment.token, line, segment.tokenKey, event)"
              >
                <span
                  class="flex w-full flex-col items-center rounded-t-[6px] px-1.5 pt-0.5 pb-1 transition-colors duration-[var(--ok-motion-quick)]"
                  :class="isTokenHighlighted(segment.tokenKey) ? posCategoryActiveSurfaceClass(segment.token.pos) : ''"
                >
                  <span
                    v-if="furiganaEnabled && line.hasKanjiReading"
                    class="block min-h-[16px] text-center text-[12px] leading-[16px] text-[var(--ok-token-reading)]"
                  >
                    {{ shouldShowTokenFurigana(segment.token, furiganaEnabled) ? segment.token.reading : '' }}
                  </span>
                  <span class="block text-[22px] leading-[30px] font-medium text-[var(--ok-text-primary)]">
                    {{ segment.token.surface }}
                  </span>
                  <span
                    v-if="showRomaji && line.hasTokenRomaji"
                    class="block min-h-[16px] text-center text-[12px] leading-[16px] tracking-wide text-[var(--ok-text-secondary)]"
                  >
                    {{ segment.token.romaji || '' }}
                  </span>
                </span>

                <span class="flex h-[3px] w-full items-center" aria-hidden="true">
                  <span
                    class="w-full rounded-full transition-all duration-[var(--ok-motion-quick)]"
                    :class="[
                      posCategoryBarClass(segment.token.pos),
                      isTokenHighlighted(segment.tokenKey) ? 'h-[3px] opacity-100' : 'h-[2px] opacity-75'
                    ]"
                  ></span>
                </span>

                <span
                  v-if="tokenPosLabel(segment.token)"
                  class="mt-1 inline-block rounded-full px-2.5 py-0.5 text-[11px] leading-[16px] font-medium whitespace-nowrap transition-colors duration-[var(--ok-motion-quick)]"
                  :class="
                    isTokenHighlighted(segment.tokenKey)
                      ? posCategorySolidChipClass(segment.token.pos)
                      : posCategoryChipClass(segment.token.pos)
                  "
                >
                  {{ tokenPosLabel(segment.token) }}
                </span>
              </button>

              <span
                v-else-if="segment.kind === 'spacer'"
                aria-hidden="true"
                data-paragraph-token-spacer
                class="inline-block h-1 w-2.5 shrink-0"
              ></span>

              <span
                v-else
                class="whitespace-pre-wrap text-[var(--ok-text-primary)] [overflow-wrap:anywhere]"
                :class="
                  line.hasTokens
                    ? line.hasTokenRomaji && showRomaji
                      ? 'mb-[47px] px-0.5 text-[22px] leading-[30px]'
                      : 'mb-[31px] px-0.5 text-[22px] leading-[30px]'
                    : 'text-[18px] leading-[28px]'
                "
              >
                {{ segment.text }}
              </span>
            </template>
          </div>

          <p
            v-if="showTranslation && line.translationText"
            class="min-w-0 select-text text-[14px] leading-[22px] text-[var(--ok-text-secondary)] [overflow-wrap:anywhere]"
          >
            {{ line.translationText }}
          </p>
        </div>

        <div class="flex w-[68px] shrink-0 flex-col items-end gap-1 pt-0.5">
          <div class="flex items-center gap-1.5">
            <button
              v-if="lineTtsLanguage(line)"
              type="button"
              class="grid h-7 w-7 cursor-pointer place-items-center rounded-full border border-[var(--ok-border)] bg-[var(--ok-surface-2)] text-[var(--ok-text-secondary)] transition-colors duration-[var(--ok-motion-quick)] hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)] disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-[var(--ok-surface-2)] disabled:hover:text-[var(--ok-text-secondary)]"
              :disabled="isLineTtsDisabled(line)"
              :aria-pressed="isLineSpeaking(line) || isLineSynthesizing(line)"
              :aria-label="lineTtsTitle(line)"
              :title="lineTtsTitle(line)"
              @click="onSpeakLine(line)"
            >
              <LoaderCircle v-if="isLineSynthesizing(line)" class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              <Square v-else-if="isLineSpeaking(line)" class="h-3 w-3" aria-hidden="true" />
              <Volume2 v-else class="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            <button
              type="button"
              class="grid h-7 w-7 cursor-pointer place-items-center rounded-full border border-[var(--ok-border)] bg-[var(--ok-surface-2)] text-[var(--ok-text-secondary)] transition-colors duration-[var(--ok-motion-quick)] hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)] disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-[var(--ok-surface-2)] disabled:hover:text-[var(--ok-text-secondary)]"
              :disabled="previewDisabled"
              :aria-pressed="previewingLineId === line.lineId"
              :aria-label="
                previewingLineId === line.lineId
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
              <Square v-if="previewingLineId === line.lineId" class="h-3 w-3" aria-hidden="true" />
              <Play v-else class="h-3.5 w-3.5 translate-x-[0.5px]" aria-hidden="true" />
            </button>
          </div>

          <span
            v-if="line.active"
            class="inline-flex items-center gap-1 whitespace-nowrap text-[11px] font-medium text-[var(--ok-brand-text)]"
          >
            <Volume2 class="h-3 w-3" aria-hidden="true" />
            {{ t('lyrics.tokenization.currentLineBadge') }}
          </span>
        </div>
      </div>

      <p
        v-if="showRomaji && !line.hasTokens && line.romajiText"
        class="mt-1 text-[12px] leading-5 tracking-wide text-[var(--ok-text-secondary)] [overflow-wrap:anywhere]"
      >
        {{ line.romajiText }}
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { LoaderCircle, Play, Square, Volume2 } from '@lucide/vue';
import type { TokenDetail } from '@shared/types/tokenization.js';
import { isTtsLanguage, type TtsLanguage } from '@shared/types/tts.js';
import { useTtsPlayer } from '../composables/useTtsPlayer.js';
import { ttsDisconnectedHint, ttsStopLabel } from '../utils/displayLabels.js';
import { centerRowInScroller, type CenterRowMode } from '../utils/centerRowInScroller.js';
import {
  resolveParagraphSideTranslationLayout,
  shouldShowTokenFurigana,
  type ParagraphSideTranslationLayout,
  type ParagraphTokenLine
} from '../utils/paragraphTokenization.js';
import { cancelSmoothScroll } from '../utils/smoothScroll.js';
import {
  formatPosLabel,
  posCategoryActiveSurfaceClass,
  posCategoryBarClass,
  posCategoryChipClass,
  posCategorySolidChipClass,
  posHead,
  tokenTitle
} from '../utils/tokenDisplay.js';

const tokenPosLabel = (token: TokenDetail): string =>
  token.lang ? formatPosLabel(token.pos, token.lang) : posHead(token.pos);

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
const TOKEN_INLINE_GAP_PX = 6;

const scrollContainerRef = ref<HTMLElement | null>(null);
const hoveredTokenKey = ref<string | null>(null);
const sideLayout = ref<ParagraphSideTranslationLayout>({ useSideTranslation: false, tokenColumnWidth: 0 });

const activeLineId = computed(() => props.lines.find((line) => line.active)?.lineId ?? null);

let manualScrollUntil = 0;
let resizeObserver: ResizeObserver | null = null;

function isTokenHighlighted(tokenKey: string): boolean {
  return props.activeTokenKey === tokenKey || hoveredTokenKey.value === tokenKey;
}

function clearHoveredToken(tokenKey: string): void {
  if (hoveredTokenKey.value === tokenKey) {
    hoveredTokenKey.value = null;
  }
}

function measureLineNaturalWidth(lineTextEl: HTMLElement): number {
  const children = Array.from(lineTextEl.children) as HTMLElement[];
  const hasTokenButtons = children.some((child) => child.tagName === 'BUTTON');
  if (hasTokenButtons && children.length > 0) {
    let total = TOKEN_INLINE_GAP_PX * Math.max(0, children.length - 1);
    for (const child of children) {
      total += child.getBoundingClientRect().width;
    }
    return Math.ceil(total);
  }
  const range = document.createRange();
  range.selectNodeContents(lineTextEl);
  return Math.ceil(range.getBoundingClientRect().width);
}

function measureSideTranslationLayout(): void {
  if (!props.showTranslation || !props.lines.some((line) => Boolean(line.translationText))) {
    sideLayout.value = { useSideTranslation: false, tokenColumnWidth: 0 };
    return;
  }
  const container = scrollContainerRef.value;
  if (!container) {
    return;
  }
  const firstBody = container.querySelector<HTMLElement>('[data-paragraph-token-body]');
  const lineTextEls = container.querySelectorAll<HTMLElement>('[data-paragraph-token-line-text]');
  if (!firstBody || lineTextEls.length === 0) {
    sideLayout.value = { useSideTranslation: false, tokenColumnWidth: 0 };
    return;
  }

  const availableWidth = firstBody.getBoundingClientRect().width;
  const lineNaturalWidths: number[] = [];
  for (const el of lineTextEls) {
    lineNaturalWidths.push(measureLineNaturalWidth(el));
  }

  sideLayout.value = resolveParagraphSideTranslationLayout({
    availableWidth,
    lineNaturalWidths
  });
}

function markManualScrollIntent(): void {
  manualScrollUntil = Date.now() + MANUAL_SCROLL_RESUME_MS;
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
  [() => props.lines, () => props.showTranslation, () => props.showRomaji, () => props.furiganaEnabled],
  () => {
    void nextTick(() => {
      measureSideTranslationLayout();
    });
  },
  { flush: 'post' }
);

watch(activeLineId, (nextLineId) => {
  if (!nextLineId) {
    return;
  }
  void nextTick(() => {
    centerActiveLine('smooth');
  });
});

watch(
  () => props.isFlightHidden,
  (hidden, wasHidden) => {
    if (wasHidden && !hidden) {
      void nextTick(() => {
        measureSideTranslationLayout();
        centerActiveLine('smooth');
      });
    }
  }
);

onMounted(() => {
  void tts.refreshEngineState();
  const container = scrollContainerRef.value;
  if (container && typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      measureSideTranslationLayout();
    });
    resizeObserver.observe(container);
  }
  void nextTick(() => {
    measureSideTranslationLayout();
    if (!props.isFlightHidden) {
      centerActiveLine('instant');
    }
  });
});

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  resizeObserver = null;
  if (scrollContainerRef.value) {
    cancelSmoothScroll(scrollContainerRef.value);
  }
  tts.stopKey(activeSpeakKey);
});
</script>
