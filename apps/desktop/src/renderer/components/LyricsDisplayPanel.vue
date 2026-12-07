<template>
  <div class="relative h-full min-h-0 overflow-hidden">
    <div v-show="lyricPanelMode === 'timeline'" class="h-full">
      <div v-if="isLyricTimelineVisible" class="pointer-events-none absolute top-1/2 right-1 z-10 -translate-y-1/2">
        <div
          class="flex items-center gap-2 rounded-lg border border-[var(--ok-chip-active-border)]/45 bg-[color-mix(in_srgb,var(--ok-control-bg)_54%,transparent)] px-2.5 py-1.5 shadow-[0_6px_16px_rgba(0,0,0,0.2)] backdrop-blur-sm"
        >
          <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--ok-brand)]"></span>
          <span class="font-mono text-[15px] font-semibold tracking-[0.01em] text-[var(--ok-text-primary)]">{{
            formatTime(timelineDisplayTime)
          }}</span>
        </div>
      </div>

      <div
        class="ok-scroll h-full overflow-x-hidden overflow-y-auto pr-2 select-none [overflow-anchor:none]"
        :ref="handleLyricsContainerRef"
        @scroll="handleLyricsScroll"
        @wheel.passive="onLyricsWheel"
        @pointerdown="onLyricsPointerDown"
        @touchstart.passive="onLyricsTouchStart"
        @contextmenu.prevent="openLyricsContextMenu"
      >
        <div
          v-if="displayedSongLines.length === 0"
          class="grid h-full place-items-center px-4 text-center text-sm text-[var(--ok-text-secondary)]"
        >
          <p v-if="isSongLinesLoading">{{ t('lyrics.display.loading') }}</p>
          <button
            v-else-if="songLinesError"
            type="button"
            class="cursor-pointer rounded-[10px] border border-[var(--ok-danger)] bg-[var(--ok-surface-3)] px-4 py-3 text-[var(--ok-danger)] transition hover:bg-[var(--ok-chip-hover)]"
            @click="onRetrySongLines"
          >
            {{ t('lyrics.display.retryWithReason', { error: songLinesError }) }}
          </button>
          <p v-else>{{ t('lyrics.display.empty') }}</p>
        </div>

        <div
          v-else
          class="flex flex-col gap-3"
          :style="{
            paddingTop: `${Math.max(0, lyricTopSpacerHeight)}px`,
            paddingBottom: `${Math.max(0, lyricBottomSpacerHeight)}px`
          }"
        >
          <div
            v-for="(line, index) in displayedSongLines"
            :key="`${line.time}-${index}`"
            :ref="lyricLineRefFor(index)"
            class="w-full min-w-0 cursor-pointer"
            @click="onLyricLineClick(line.time)"
          >
            <!-- 内层负责字号/缩放/色彩过渡，外层专门承接 GSAP 译文/罗马音让位位移，避免 transform 冲突。 -->
            <div
              class="flex w-full min-w-0 flex-col items-center text-center transition-[transform,opacity,filter,color,text-shadow,font-size] duration-[360ms] ease-[cubic-bezier(0.22,1,0.36,1)] will-change-[transform,opacity]"
              :class="
                index === activeLyricIndex ? 'font-semibold text-[var(--ok-brand-text)]' : 'text-[var(--ok-text-muted)]'
              "
              :style="getLyricLineStyle(index === activeLyricIndex)"
            >
              <span
                v-if="furiganaEnabled"
                data-lyric-main
                class="block w-full max-w-full furigana-line [overflow-wrap:anywhere]"
                v-html="line.rubyText || line.rawText"
              ></span>
              <span v-else data-lyric-main class="block w-full max-w-full [overflow-wrap:anywhere]">{{
                line.rawText
              }}</span>
              <span
                v-if="renderedShowRomaji && line.romajiText"
                data-lyric-subline="romaji"
                class="mt-1 block w-full max-w-full text-[0.56em] leading-[1.35] text-[var(--ok-text-secondary)] [overflow-wrap:anywhere]"
              >
                {{ line.romajiText }}
              </span>
              <span
                v-if="renderedShowTranslation && line.translationText"
                data-lyric-subline="translation"
                class="mt-1 block w-full max-w-full text-[0.56em] leading-[1.35] text-[var(--ok-text-secondary)] [overflow-wrap:anywhere]"
              >
                {{ displayedTranslations[index] }}
              </span>
            </div>
          </div>
        </div>
      </div>

      <div v-if="canShowLyricTranslation || canShowLyricRomaji" class="absolute right-3 bottom-3 z-20 flex gap-2">
        <button
          v-if="canShowLyricTranslation"
          class="cursor-pointer rounded-full border px-3 py-1.5 text-xs transition"
          :class="
            showLyricTranslation
              ? 'border-[var(--ok-chip-active-border)] bg-[var(--ok-chip-active-bg)] text-[var(--ok-text-primary)]'
              : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)]'
          "
          @click="toggleLyricTranslation"
        >
          {{ t('lyrics.display.translationToggle') }}
        </button>
        <button
          v-if="canShowLyricRomaji"
          class="cursor-pointer rounded-full border px-3 py-1.5 text-xs transition"
          :class="
            showLyricRomaji
              ? 'border-[var(--ok-chip-active-border)] bg-[var(--ok-chip-active-bg)] text-[var(--ok-text-primary)]'
              : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)]'
          "
          @click="toggleLyricRomaji"
        >
          {{ t('lyrics.display.romajiToggle') }}
        </button>
      </div>
    </div>

    <LyricsMetadataPanel
      v-show="lyricPanelMode === 'metadata'"
      :is-active="lyricPanelMode === 'metadata'"
      :is-playing="isPlaying"
      :metadata="lyricsMetadata"
      :is-loading="isLyricsMetadataLoading"
      :error="lyricsMetadataError"
      :can-edit="canEditLyricsTimeline"
      :current-playback-time="currentPlaybackTime"
      :on-timeline-saved="onLyricsTimelineSaved"
      :current-line-time="displayedSongLines[activeLyricIndex]?.time ?? null"
      :show-metadata-translation="showMetadataTranslation"
      :show-metadata-romaji="showMetadataRomaji"
      :show-metadata-timeline="showMetadataTimeline"
      :show-metadata-tokens="showMetadataTokens"
      :toggle-metadata-translation="toggleMetadataTranslation"
      :toggle-metadata-romaji="toggleMetadataRomaji"
      :toggle-metadata-timeline="toggleMetadataTimeline"
      :toggle-metadata-tokens="toggleMetadataTokens"
      :is-shadow-playing="isShadowPlaying"
      :shadow-active-key="shadowActiveKey"
      :shadow-is-looping="shadowIsLooping"
      :play-single-line="playSingleLine"
      :loop-single-line="loopSingleLine"
      :play-multiple-segments="playMultipleSegments"
      :loop-multiple-segments="loopMultipleSegments"
      :stop-shadow-reading="stopShadowReading"
      :open-anki-modal="openAnkiModal"
      :on-word-popup-open="onWordPopupOpen"
      :on-word-popup-close="onWordPopupClose"
      :on-word-popup-dismiss="onWordPopupDismiss"
    />

    <div
      v-if="lyricPanelMode === 'timeline' && isLyricsContextMenuVisible"
      :ref="setLyricsContextMenuRef"
      role="menu"
      :aria-label="t('lyrics.display.contextMenuAria')"
      class="fixed z-40 w-[264px] divide-y divide-[var(--ok-divider)] rounded-[10px] border border-[var(--ok-border-strong)] bg-[var(--ok-surface-1)] p-1.5 text-[var(--ok-text-primary)] shadow-[0_10px_28px_rgba(0,0,0,0.14)] dark:shadow-[0_12px_32px_rgba(0,0,0,0.48)]"
      :style="{ left: `${lyricsContextMenuPosition.x}px`, top: `${lyricsContextMenuPosition.y}px` }"
    >
      <div class="px-2.5 py-2">
        <div class="flex items-center justify-between">
          <span class="text-xs font-medium text-[var(--ok-text-secondary)]">{{ t('lyrics.display.fontSize') }}</span>
          <button
            type="button"
            class="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--ok-text-muted)] transition-colors duration-[var(--ok-motion-quick)] hover:bg-[var(--ok-surface-2)] hover:text-[var(--ok-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
            @click="resetLyricFontSize"
          >
            <RotateCcw class="h-3 w-3" aria-hidden="true" />
            {{ t('lyrics.display.reset') }}
          </button>
        </div>
        <div
          class="mt-2 flex items-center rounded-[8px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)] p-0.5"
        >
          <button
            type="button"
            :aria-label="t('lyrics.display.decreaseFontAria')"
            class="grid size-7 shrink-0 cursor-pointer place-items-center rounded-[6px] text-[var(--ok-text-secondary)] transition-colors duration-[var(--ok-motion-quick)] hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)] active:bg-[var(--ok-surface-active)] focus-visible:outline-2 focus-visible:outline-[var(--ok-brand)]"
            @click="decreaseLyricFontSize"
          >
            <Minus class="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <span class="flex-1 text-center text-xs font-medium tabular-nums text-[var(--ok-text-primary)]">
            {{ lyricFontSize }}px
          </span>
          <button
            type="button"
            :aria-label="t('lyrics.display.increaseFontAria')"
            class="grid size-7 shrink-0 cursor-pointer place-items-center rounded-[6px] text-[var(--ok-text-secondary)] transition-colors duration-[var(--ok-motion-quick)] hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)] active:bg-[var(--ok-surface-active)] focus-visible:outline-2 focus-visible:outline-[var(--ok-brand)]"
            @click="increaseLyricFontSize"
          >
            <Plus class="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div class="px-2.5 py-2">
        <div class="flex items-center justify-between">
          <span class="text-xs font-medium text-[var(--ok-text-secondary)]">{{ t('lyrics.display.clickOffset') }}</span>
          <button
            type="button"
            class="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--ok-text-muted)] transition-colors duration-[var(--ok-motion-quick)] hover:bg-[var(--ok-surface-2)] hover:text-[var(--ok-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
            @click="resetLyricClickOffset"
          >
            <RotateCcw class="h-3 w-3" aria-hidden="true" />
            {{ t('lyrics.display.reset') }}
          </button>
        </div>
        <div
          class="mt-2 flex items-center rounded-[8px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)] p-0.5"
        >
          <button
            type="button"
            :aria-label="t('lyrics.display.clickOffsetEarlierAria')"
            class="grid size-7 shrink-0 cursor-pointer place-items-center rounded-[6px] text-[var(--ok-text-secondary)] transition-colors duration-[var(--ok-motion-quick)] hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)] active:bg-[var(--ok-surface-active)] focus-visible:outline-2 focus-visible:outline-[var(--ok-brand)]"
            @click="adjustLyricClickOffset(-0.5)"
          >
            <ChevronLeft class="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <span
            class="flex-1 text-center text-xs font-medium tabular-nums"
            :class="
              lyricClickOffsetDisplay !== t('lyrics.display.clickOffsetSeconds', { value: '0.0' })
                ? 'text-[var(--ok-brand-text)]'
                : 'text-[var(--ok-text-primary)]'
            "
          >
            {{ lyricClickOffsetDisplay }}
          </span>
          <button
            type="button"
            :aria-label="t('lyrics.display.clickOffsetLaterAria')"
            class="grid size-7 shrink-0 cursor-pointer place-items-center rounded-[6px] text-[var(--ok-text-secondary)] transition-colors duration-[var(--ok-motion-quick)] hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)] active:bg-[var(--ok-surface-active)] focus-visible:outline-2 focus-visible:outline-[var(--ok-brand)]"
            @click="adjustLyricClickOffset(0.5)"
          >
            <ChevronRight class="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div v-if="canShowLyricRuby" class="pt-1.5">
        <label
          class="flex cursor-pointer items-center justify-between gap-3 rounded-[8px] px-2.5 py-2 transition-colors duration-[var(--ok-motion-quick)] hover:bg-[var(--ok-surface-2)]"
        >
          <span class="text-[13px] font-medium text-[var(--ok-text-primary)]">{{ t('lyrics.display.showRuby') }}</span>
          <Switch
            :model-value="furiganaEnabled"
            :aria-label="t('lyrics.display.showRuby')"
            @update:model-value="toggleFuriganaFromContextMenu"
          />
        </label>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, type CSSProperties, type ComponentPublicInstance } from 'vue';
import { useI18n } from 'vue-i18n';
import { ChevronLeft, ChevronRight, Minus, Plus, RotateCcw } from '@lucide/vue';
import LyricsMetadataPanel from './LyricsMetadataPanel.vue';
import { Switch } from './ui/switch';
import { useLyricsSublineMotion } from '../composables/useLyricsSublineMotion.js';
import type { AnkiModalTarget } from '@shared/types/anki.js';
import type { LyricsFileMetadata } from '../composables/useLyricsMetadata.js';
import type { DisplayLyricLine } from '../types/lyrics.js';
import { shouldConvertSimplifiedContent } from '../i18n/index.js';
import { displayLrcTranslations } from '../utils/traditionalChinese.js';
import { hasLyricRomaji, hasLyricRubyHtml, hasLyricTranslation } from '../utils/lyricToggleAvailability.js';

interface Point {
  x: number;
  y: number;
}

interface Props {
  lyricPanelMode: 'timeline' | 'metadata';
  /** 当前媒体是否在播：元信息面板的播放跟随只在播放中生效。 */
  isPlaying: boolean;
  /** 只有播放上下文允许编辑本地 LRC 时间轴。 */
  canEditLyricsTimeline: boolean;
  /** 全局播放器当前时间（秒），供「取当前播放时间」使用。 */
  currentPlaybackTime: number;
  onLyricsTimelineSaved: (metadata: LyricsFileMetadata | null) => void;
  isLyricTimelineVisible: boolean;
  timelineDisplayTime: number;
  displayedSongLines: DisplayLyricLine[];
  isSongLinesLoading: boolean;
  songLinesError: string;
  onRetrySongLines: () => void;
  activeLyricIndex: number;
  lyricTopSpacerHeight: number;
  lyricBottomSpacerHeight: number;
  lyricsMetadata: LyricsFileMetadata | null;
  isLyricsMetadataLoading: boolean;
  lyricsMetadataError: string;
  furiganaEnabled: boolean;
  showLyricTranslation: boolean;
  showLyricRomaji: boolean;
  showMetadataTranslation: boolean;
  showMetadataRomaji: boolean;
  showMetadataTimeline: boolean;
  showMetadataTokens: boolean;
  isLyricsContextMenuVisible: boolean;
  lyricsContextMenuPosition: Point;
  lyricFontSize: number;
  lyricClickOffsetDisplay: string;
  formatTime: (seconds: number) => string;
  setLyricsContainerRef: (element: Element | ComponentPublicInstance | null) => void;
  setLyricsContextMenuRef: (element: Element | ComponentPublicInstance | null) => void;
  setLyricLineRef: (element: Element | ComponentPublicInstance | null, index: number) => void;
  onLyricsScroll: () => void;
  onLyricsWheel: () => void;
  onLyricsPointerDown: () => void;
  onLyricsTouchStart: () => void;
  openLyricsContextMenu: (event: MouseEvent) => void;
  onLyricLineClick: (time: number) => void;
  getLyricLineStyle: (isActive: boolean) => CSSProperties;
  toggleLyricTranslation: () => void;
  toggleLyricRomaji: () => void;
  toggleMetadataTranslation: () => void;
  toggleMetadataRomaji: () => void;
  toggleMetadataTimeline: () => void;
  toggleMetadataTokens: () => void;
  // shadow reading
  isShadowPlaying: boolean;
  shadowActiveKey: string;
  shadowIsLooping: boolean;
  playSingleLine: (startSec: number, endSec: number | null, key: string) => void;
  loopSingleLine: (startSec: number, endSec: number | null, key: string) => void;
  playMultipleSegments: (segments: { start: number; end: number | null }[], key: string) => void;
  loopMultipleSegments: (segments: { start: number; end: number | null }[], key: string) => void;
  stopShadowReading: () => void;
  /** 元信息面板里词卡的释义暂停回调（由组合根的 `usePlaybackInterlude` 实例派生）。 */
  onWordPopupOpen: () => void;
  onWordPopupClose: () => void;
  onWordPopupDismiss: () => void;
  openAnkiModal: (target: AnkiModalTarget) => void;
  decreaseLyricFontSize: () => void;
  increaseLyricFontSize: () => void;
  resetLyricFontSize: () => void;
  adjustLyricClickOffset: (delta: number) => void;
  resetLyricClickOffset: () => void;
  toggleFuriganaFromContextMenu: () => void;
}

const props = defineProps<Props>();
const displayedTranslations = computed(() =>
  displayLrcTranslations(
    props.displayedSongLines.map((line) => line.translationText),
    props.displayedSongLines.map((line) => line.isExternalLrc),
    shouldConvertSimplifiedContent.value
  )
);
const { t } = useI18n();

const canShowLyricTranslation = computed(() => hasLyricTranslation(props.displayedSongLines));
const canShowLyricRomaji = computed(() => hasLyricRomaji(props.displayedSongLines));
const canShowLyricRuby = computed(() => hasLyricRubyHtml(props.displayedSongLines));

const localScrollerRef = ref<HTMLDivElement | null>(null);
const lineElements = new Map<number, HTMLElement>();

const handleLyricsContainerRef = (el: Element | ComponentPublicInstance | null) => {
  localScrollerRef.value = el instanceof HTMLDivElement ? el : null;
  props.setLyricsContainerRef(el);
};

const { renderedShowTranslation, renderedShowRomaji, isAnchoringScroll, resetImmediately } = useLyricsSublineMotion({
  scrollerRef: localScrollerRef,
  lineElements,
  activeLyricIndex: () => props.activeLyricIndex,
  showTranslation: () => props.showLyricTranslation,
  showRomaji: () => props.showLyricRomaji,
  lineCount: () => props.displayedSongLines.length,
  isTimelineMode: () => props.lyricPanelMode === 'timeline'
});

watch(
  () => props.displayedSongLines,
  () => {
    resetImmediately();
  }
);

const handleLyricsScroll = () => {
  if (isAnchoringScroll.value) {
    return;
  }
  props.onLyricsScroll();
};

// Cached per-index function refs: inline arrow refs inside v-for are not supported by Vue.
const lyricLineRefFor = (index: number) => (el: Element | ComponentPublicInstance | null) => {
  if (el instanceof HTMLElement) {
    lineElements.set(index, el);
  } else {
    lineElements.delete(index);
  }
  props.setLyricLineRef(el, index);
};
</script>
