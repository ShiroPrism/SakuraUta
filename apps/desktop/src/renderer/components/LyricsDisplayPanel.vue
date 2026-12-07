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
                v-if="line.rubyText"
                data-lyric-main
                class="block w-full max-w-full furigana-line [overflow-wrap:anywhere]"
                :class="{ 'is-furigana-hidden': !furiganaEnabled }"
                v-html="line.rubyText"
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

      <div v-if="displayedSongLines.length > 0" class="absolute bottom-3 left-3 z-20">
        <TemporaryOffsetControl
          :song-id="playingSongId"
          :offset-seconds="temporaryLyricOffset"
          :can-save-to-source="canSaveTemporaryOffset"
          :is-saving="isSavingTemporaryOffset"
          :save-error="temporaryOffsetSaveError"
          :save-notice="temporaryOffsetSaveNotice"
          :can-undo-save="canUndoTemporaryOffsetSave"
          :on-adjust-offset="adjustTemporaryLyricOffset"
          :on-set-offset="setTemporaryLyricOffset"
          :on-reset-offset="resetTemporaryLyricOffset"
          :on-save-to-source="saveTemporaryLyricOffset"
          :on-undo-save="undoTemporaryOffsetSave"
          :on-clear-feedback="clearTemporaryOffsetFeedback"
        />
      </div>

      <div
        v-if="canShowLyricRuby || canShowLyricTranslation || canShowLyricRomaji"
        class="absolute right-3 bottom-3 z-20 flex gap-2"
      >
        <button
          v-if="canShowLyricRuby"
          type="button"
          :aria-pressed="furiganaEnabled"
          class="cursor-pointer rounded-full border px-3 py-1.5 text-xs transition"
          :class="
            furiganaEnabled
              ? 'border-[var(--ok-chip-active-border)] bg-[var(--ok-chip-active-bg)] text-[var(--ok-text-primary)]'
              : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)]'
          "
          @click="toggleFurigana"
        >
          {{ t('lyrics.display.furiganaToggle') }}
        </button>
        <button
          v-if="canShowLyricTranslation"
          type="button"
          :aria-pressed="showLyricTranslation"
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
          type="button"
          :aria-pressed="showLyricRomaji"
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
      :temporary-lyric-offset="temporaryLyricOffset"
      :consume-temporary-lyric-offset-for-edit="consumeTemporaryLyricOffsetForEdit"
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
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, type CSSProperties, type ComponentPublicInstance } from 'vue';
import { useI18n } from 'vue-i18n';
import LyricsMetadataPanel from './LyricsMetadataPanel.vue';
import TemporaryOffsetControl from './lyrics/TemporaryOffsetControl.vue';
import { useLyricsSublineMotion } from '../composables/useLyricsSublineMotion.js';
import type { AnkiModalTarget } from '@shared/types/anki.js';
import type { LyricsFileMetadata } from '../composables/useLyricsMetadata.js';
import type { DisplayLyricLine } from '../types/lyrics.js';
import { shouldConvertSimplifiedContent } from '../i18n/index.js';
import { displayLrcTranslations } from '../utils/traditionalChinese.js';
import { hasLyricRomaji, hasLyricRubyHtml, hasLyricTranslation } from '../utils/lyricToggleAvailability.js';

interface Props {
  lyricPanelMode: 'timeline' | 'metadata';
  playingSongId: string;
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
  temporaryLyricOffset: number;
  canSaveTemporaryOffset: boolean;
  isSavingTemporaryOffset: boolean;
  temporaryOffsetSaveError: string;
  temporaryOffsetSaveNotice: string;
  canUndoTemporaryOffsetSave: boolean;
  formatTime: (seconds: number) => string;
  setLyricsContainerRef: (element: Element | ComponentPublicInstance | null) => void;
  setLyricLineRef: (element: Element | ComponentPublicInstance | null, index: number) => void;
  onLyricsScroll: () => void;
  onLyricsWheel: () => void;
  onLyricsPointerDown: () => void;
  onLyricsTouchStart: () => void;
  onLyricLineClick: (time: number) => void;
  getLyricLineStyle: (isActive: boolean) => CSSProperties;
  toggleLyricTranslation: () => void;
  toggleLyricRomaji: () => void;
  toggleFurigana: () => void;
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
  adjustTemporaryLyricOffset: (delta: number) => void;
  setTemporaryLyricOffset: (value: number) => void;
  resetTemporaryLyricOffset: () => void;
  saveTemporaryLyricOffset: () => void;
  undoTemporaryOffsetSave: () => void;
  clearTemporaryOffsetFeedback: () => void;
  consumeTemporaryLyricOffsetForEdit: () => number;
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
