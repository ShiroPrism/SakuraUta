<template>
  <div class="relative h-full min-h-0 overflow-hidden">
    <div v-show="lyricPanelMode === 'timeline'" class="h-full">
      <div v-if="isLyricTimelineVisible" class="pointer-events-none absolute top-1/2 right-1 z-10 -translate-y-1/2">
        <div
          class="flex w-[118px] items-center justify-between rounded-lg border border-[var(--ok-chip-active-border)]/45 bg-[color-mix(in_srgb,var(--ok-control-bg)_54%,transparent)] px-2 py-1.5 shadow-[0_6px_16px_rgba(0,0,0,0.2)] backdrop-blur-sm"
        >
          <div class="flex flex-col leading-none">
            <span class="text-[7px] tracking-[0.18em] text-[var(--ok-text-secondary)]">TIME</span>
            <span class="font-mono text-[15px] font-semibold tracking-[0.01em] text-[var(--ok-text-primary)]">{{
              formatTime(timelineDisplayTime)
            }}</span>
          </div>
          <div class="flex items-center gap-1 text-[7px] tracking-[0.1em] text-[var(--ok-text-secondary)]">
            <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--ok-brand)]"></span>
            <span>ON</span>
          </div>
        </div>
      </div>

      <div
        class="ok-scroll h-full overflow-x-hidden overflow-y-auto pr-2 select-none"
        :ref="setLyricsContainerRef"
        @scroll="onLyricsScroll"
        @wheel.passive="onLyricsWheel"
        @pointerdown="onLyricsPointerDown"
        @touchstart.passive="onLyricsTouchStart"
        @contextmenu.prevent="openLyricsContextMenu"
      >
        <div
          v-if="displayedSongLines.length === 0"
          class="grid h-full place-items-center px-4 text-center text-sm text-[var(--ok-text-secondary)]"
        >
          <p v-if="isSongLinesLoading">歌词加载中...</p>
          <button
            v-else-if="songLinesError"
            type="button"
            class="cursor-pointer rounded-[10px] border border-[var(--ok-danger)] bg-[var(--ok-surface-3)] px-4 py-3 text-[var(--ok-danger)] transition hover:bg-[var(--ok-chip-hover)]"
            @click="onRetrySongLines"
          >
            {{ songLinesError }} · 点击重试
          </button>
          <p v-else>当前歌曲没有可显示的歌词。</p>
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
            class="flex w-full min-w-0 cursor-pointer flex-col items-center text-center transition-[transform,opacity,filter,color,text-shadow,font-size] duration-[360ms] ease-[cubic-bezier(0.22,1,0.36,1)] will-change-[transform,opacity]"
            :class="
              index === activeLyricIndex ? 'font-semibold text-[var(--ok-brand-text)]' : 'text-[var(--ok-text-muted)]'
            "
            :style="getLyricLineStyle(index === activeLyricIndex)"
            @click="onLyricLineClick(line.time)"
          >
            <span
              v-if="furiganaEnabled"
              class="block w-full max-w-full furigana-line [overflow-wrap:anywhere]"
              v-html="line.rubyText || line.rawText"
            ></span>
            <span v-else class="block w-full max-w-full [overflow-wrap:anywhere]">{{ line.rawText }}</span>
            <span
              v-if="showLyricRomaji && line.romajiText"
              class="mt-1 block w-full max-w-full text-[0.56em] leading-[1.35] text-[var(--ok-text-secondary)] [overflow-wrap:anywhere]"
            >
              {{ line.romajiText }}
            </span>
            <span
              v-if="showLyricTranslation && line.translationText"
              class="mt-1 block w-full max-w-full text-[0.56em] leading-[1.35] text-[var(--ok-text-secondary)] [overflow-wrap:anywhere]"
            >
              {{ line.translationText }}
            </span>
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
          翻译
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
          罗马音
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
      aria-label="歌词显示设置"
      class="fixed z-40 w-[264px] divide-y divide-[var(--ok-divider)] rounded-[10px] border border-[var(--ok-border-strong)] bg-[var(--ok-surface-1)] p-1.5 text-[var(--ok-text-primary)] shadow-[0_10px_28px_rgba(0,0,0,0.14)] dark:shadow-[0_12px_32px_rgba(0,0,0,0.48)]"
      :style="{ left: `${lyricsContextMenuPosition.x}px`, top: `${lyricsContextMenuPosition.y}px` }"
    >
      <div class="px-2.5 py-2">
        <div class="flex items-center justify-between">
          <span class="text-xs font-medium text-[var(--ok-text-secondary)]">字体大小</span>
          <button
            type="button"
            class="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--ok-text-muted)] transition-colors duration-[var(--ok-motion-quick)] hover:bg-[var(--ok-surface-2)] hover:text-[var(--ok-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
            @click="resetLyricFontSize"
          >
            <RotateCcw class="h-3 w-3" aria-hidden="true" />
            默认
          </button>
        </div>
        <div
          class="mt-2 flex items-center rounded-[8px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)] p-0.5"
        >
          <button
            type="button"
            aria-label="减小歌词字体"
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
            aria-label="增大歌词字体"
            class="grid size-7 shrink-0 cursor-pointer place-items-center rounded-[6px] text-[var(--ok-text-secondary)] transition-colors duration-[var(--ok-motion-quick)] hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)] active:bg-[var(--ok-surface-active)] focus-visible:outline-2 focus-visible:outline-[var(--ok-brand)]"
            @click="increaseLyricFontSize"
          >
            <Plus class="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div class="px-2.5 py-2">
        <div class="flex items-center justify-between">
          <span class="text-xs font-medium text-[var(--ok-text-secondary)]">点击时间偏移</span>
          <button
            type="button"
            class="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--ok-text-muted)] transition-colors duration-[var(--ok-motion-quick)] hover:bg-[var(--ok-surface-2)] hover:text-[var(--ok-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
            @click="resetLyricClickOffset"
          >
            <RotateCcw class="h-3 w-3" aria-hidden="true" />
            归零
          </button>
        </div>
        <div
          class="mt-2 flex items-center rounded-[8px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)] p-0.5"
        >
          <button
            type="button"
            aria-label="歌词点击提前 0.5 秒"
            class="grid size-7 shrink-0 cursor-pointer place-items-center rounded-[6px] text-[var(--ok-text-secondary)] transition-colors duration-[var(--ok-motion-quick)] hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)] active:bg-[var(--ok-surface-active)] focus-visible:outline-2 focus-visible:outline-[var(--ok-brand)]"
            @click="adjustLyricClickOffset(-0.5)"
          >
            <ChevronLeft class="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <span
            class="flex-1 text-center text-xs font-medium tabular-nums"
            :class="
              lyricClickOffsetDisplay !== '0.0s' ? 'text-[var(--ok-brand-text)]' : 'text-[var(--ok-text-primary)]'
            "
          >
            {{ lyricClickOffsetDisplay }}
          </span>
          <button
            type="button"
            aria-label="歌词点击延后 0.5 秒"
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
          <span class="text-[13px] font-medium text-[var(--ok-text-primary)]">显示注音</span>
          <Switch
            :model-value="furiganaEnabled"
            aria-label="显示注音"
            @update:model-value="toggleFuriganaFromContextMenu"
          />
        </label>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, type CSSProperties, type ComponentPublicInstance } from 'vue';
import { ChevronLeft, ChevronRight, Minus, Plus, RotateCcw } from '@lucide/vue';
import LyricsMetadataPanel from './LyricsMetadataPanel.vue';
import { Switch } from './ui/switch';
import type { AnkiModalTarget } from '@shared/types/anki.js';
import type { LyricsFileMetadata } from '../composables/useLyricsMetadata.js';
import type { DisplayLyricLine } from '../types/lyrics.js';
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

const canShowLyricTranslation = computed(() => hasLyricTranslation(props.displayedSongLines));
const canShowLyricRomaji = computed(() => hasLyricRomaji(props.displayedSongLines));
const canShowLyricRuby = computed(() => hasLyricRubyHtml(props.displayedSongLines));

// Cached per-index function refs: inline arrow refs inside v-for are not supported by Vue.
const lyricLineRefFor = (index: number) => (el: Element | ComponentPublicInstance | null) => {
  props.setLyricLineRef(el, index);
};
</script>
