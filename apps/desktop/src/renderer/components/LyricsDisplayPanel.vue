<template>
  <div class="relative mt-5 min-h-0">
    <div class="absolute top-0 right-3 z-20 flex gap-2">
      <button
        class="cursor-pointer rounded-full border px-3 py-1.5 text-xs backdrop-blur-sm transition"
        :class="lyricPanelMode === 'timeline' ? 'border-white bg-white/20 text-white' : 'border-white/22 bg-[rgba(12,20,40,0.56)] text-[rgba(226,236,255,0.9)] hover:bg-[rgba(18,30,58,0.66)]'"
        @click="setLyricPanelMode('timeline')"
      >
        滚动歌词
      </button>
      <button
        class="cursor-pointer rounded-full border px-3 py-1.5 text-xs backdrop-blur-sm transition"
        :class="lyricPanelMode === 'metadata' ? 'border-white bg-white/20 text-white' : 'border-white/22 bg-[rgba(12,20,40,0.56)] text-[rgba(226,236,255,0.9)] hover:bg-[rgba(18,30,58,0.66)]'"
        @click="setLyricPanelMode('metadata')"
      >
        歌词元信息
      </button>
    </div>

    <template v-if="lyricPanelMode === 'timeline'">
    <div
      v-if="isLyricTimelineVisible"
      class="pointer-events-none absolute inset-x-0 top-1/2 z-10 flex -translate-y-1/2 items-center justify-between px-2 text-[rgba(214,224,252,0.66)]"
    >
      <span class="text-[30px] leading-none font-light tracking-[0.02em]">{{ formatTime(timelineDisplayTime) }}</span>
      <div class="flex items-center gap-2 text-[rgba(214,224,252,0.6)]">
        <span class="text-xl tracking-[0.3em]">······</span>
        <span class="grid h-7 w-7 place-items-center rounded-full border border-[rgba(214,224,252,0.38)] text-sm">▶</span>
      </div>
    </div>

    <div
      class="h-full overflow-y-auto pr-2"
      :ref="setLyricsContainerRef"
      @scroll="onLyricsScroll"
      @wheel.passive="onLyricsWheel"
      @pointerdown="onLyricsPointerDown"
      @touchstart.passive="onLyricsTouchStart"
      @contextmenu.prevent="openLyricsContextMenu"
    >
      <div class="flex flex-col gap-3 py-[52px] pb-[90px]">
        <div
          v-for="(line, index) in displayedSongLines"
          :key="`${line.time}-${index}`"
          :ref="(el) => setLyricLineRef(el, index)"
          class="flex cursor-pointer flex-col items-center text-center transition-all duration-200"
          :class="
            index === activeLyricIndex
              ? 'font-semibold text-white drop-shadow-[0_0_24px_rgba(140,181,255,0.45)]'
              : 'text-[rgba(212,222,248,0.52)]'
          "
          :style="getLyricLineStyle(index === activeLyricIndex)"
          @click="onLyricLineClick(line.time)"
        >
          <span v-if="furiganaEnabled" class="block furigana-line" v-html="line.rubyText || line.rawText"></span>
          <span v-else class="block">{{ line.rawText }}</span>
          <span
            v-if="showLyricRomaji && line.romajiText"
            class="mt-1 block text-[0.56em] leading-[1.35] text-[rgba(198,212,244,0.86)]"
          >
            {{ line.romajiText }}
          </span>
          <span
            v-if="showLyricTranslation && line.translationText"
            class="mt-1 block text-[0.56em] leading-[1.35] text-[rgba(198,212,244,0.86)]"
          >
            {{ line.translationText }}
          </span>
        </div>
      </div>
    </div>

    <div class="absolute right-3 bottom-3 z-20 flex gap-2">
      <button
        class="cursor-pointer rounded-full border px-3 py-1.5 text-xs backdrop-blur-sm transition"
        :class="
          showLyricTranslation
            ? 'border-white bg-white/20 text-white'
            : 'border-white/22 bg-[rgba(12,20,40,0.56)] text-[rgba(226,236,255,0.9)] hover:bg-[rgba(18,30,58,0.66)]'
        "
        @click="toggleLyricTranslation"
      >
        翻译
      </button>
      <button
        class="cursor-pointer rounded-full border px-3 py-1.5 text-xs backdrop-blur-sm transition"
        :class="
          showLyricRomaji
            ? 'border-white bg-white/20 text-white'
            : 'border-white/22 bg-[rgba(12,20,40,0.56)] text-[rgba(226,236,255,0.9)] hover:bg-[rgba(18,30,58,0.66)]'
        "
        @click="toggleLyricRomaji"
      >
        罗马音
      </button>
    </div>
    </template>

    <LyricsMetadataPanel
      v-else
      :metadata="lyricsMetadata"
      :is-loading="isLyricsMetadataLoading"
      :error="lyricsMetadataError"
      :show-metadata-translation="showMetadataTranslation"
      :show-metadata-romaji="showMetadataRomaji"
      :show-metadata-timeline="showMetadataTimeline"
      :toggle-metadata-translation="toggleMetadataTranslation"
      :toggle-metadata-romaji="toggleMetadataRomaji"
      :toggle-metadata-timeline="toggleMetadataTimeline"
      :metadata-romaji-by-time="metadataRomajiByTime"
      :is-shadow-playing="isShadowPlaying"
      :shadow-active-key="shadowActiveKey"
      :shadow-is-looping="shadowIsLooping"
      :play-single-line="playSingleLine"
      :loop-single-line="loopSingleLine"
      :play-multiple-segments="playMultipleSegments"
      :loop-multiple-segments="loopMultipleSegments"
      :stop-shadow-reading="stopShadowReading"
    />

    <div
      v-if="lyricPanelMode === 'timeline' && isLyricsContextMenuVisible"
      :ref="setLyricsContextMenuRef"
      class="fixed z-40 min-w-[220px] rounded-xl border border-white/20 bg-[rgba(18,26,48,0.94)] p-2 text-sm text-[rgba(227,236,255,0.95)] shadow-[0_10px_30px_rgba(0,0,0,0.35)] backdrop-blur"
      :style="{ left: `${lyricsContextMenuPosition.x}px`, top: `${lyricsContextMenuPosition.y}px` }"
    >
      <div class="px-2 py-1 text-xs text-[rgba(196,212,245,0.75)]">歌词字体大小</div>
      <div class="flex items-center gap-2 px-2 py-1">
        <button
          class="grid h-7 w-7 place-items-center rounded-md border border-white/20 bg-white/8 text-base hover:bg-white/16"
          @click="decreaseLyricFontSize"
        >
          −
        </button>
        <span class="min-w-[58px] text-center text-xs">{{ lyricFontSize }}px</span>
        <button
          class="grid h-7 w-7 place-items-center rounded-md border border-white/20 bg-white/8 text-base hover:bg-white/16"
          @click="increaseLyricFontSize"
        >
          +
        </button>
        <button
          class="ml-auto rounded-md border border-white/20 bg-white/8 px-2 py-1 text-xs hover:bg-white/16"
          @click="resetLyricFontSize"
        >
          默认
        </button>
      </div>

      <div class="my-1 h-px bg-white/10"></div>

      <div class="px-2 py-1 text-xs text-[rgba(196,212,245,0.75)]">歌词点击时间偏移</div>
      <div class="flex items-center gap-2 px-2 py-1">
        <button
          class="grid h-7 w-7 place-items-center rounded-md border border-white/20 bg-white/8 text-base hover:bg-white/16"
          @click="adjustLyricClickOffset(-0.5)"
        >
          ←
        </button>
        <div class="min-w-[90px] text-center text-xs text-sky-300">{{ lyricClickOffsetDisplay }}</div>
        <button
          class="grid h-7 w-7 place-items-center rounded-md border border-white/20 bg-white/8 text-base hover:bg-white/16"
          @click="adjustLyricClickOffset(0.5)"
        >
          →
        </button>
        <button
          class="ml-auto rounded-md border border-white/20 bg-white/8 px-2 py-1 text-xs hover:bg-white/16"
          @click="resetLyricClickOffset"
        >
          归零
        </button>
      </div>

      <div class="my-1 h-px bg-white/10"></div>

      <button
        class="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left hover:bg-white/12"
        @click="toggleFuriganaFromContextMenu"
      >
        <span>显示日语注音</span>
        <span class="text-xs text-sky-300">{{ furiganaEnabled ? '✓' : '' }}</span>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { CSSProperties, ComponentPublicInstance } from 'vue';
import LyricsMetadataPanel from './LyricsMetadataPanel.vue';
import type { LyricsFileMetadata } from '../composables/useLyricsMetadata.js';

interface DisplaySongLine {
  time: number;
  rawText: string;
  rubyText?: string;
  romajiText?: string;
  translationText?: string;
}

interface Point {
  x: number;
  y: number;
}

interface Props {
  lyricPanelMode: 'timeline' | 'metadata';
  isLyricTimelineVisible: boolean;
  timelineDisplayTime: number;
  displayedSongLines: DisplaySongLine[];
  activeLyricIndex: number;
  lyricsMetadata: LyricsFileMetadata | null;
  isLyricsMetadataLoading: boolean;
  lyricsMetadataError: string;
  furiganaEnabled: boolean;
  showLyricTranslation: boolean;
  showLyricRomaji: boolean;
  showMetadataTranslation: boolean;
  showMetadataRomaji: boolean;
  showMetadataTimeline: boolean;
  metadataRomajiByTime: Record<string, string>;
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
  setLyricPanelMode: (mode: 'timeline' | 'metadata') => void;
  toggleLyricTranslation: () => void;
  toggleLyricRomaji: () => void;
  toggleMetadataTranslation: () => void;
  toggleMetadataRomaji: () => void;
  toggleMetadataTimeline: () => void;
  // shadow reading
  isShadowPlaying: boolean;
  shadowActiveKey: string;
  shadowIsLooping: boolean;
  playSingleLine: (startSec: number, endSec: number | null, key: string) => void;
  loopSingleLine: (startSec: number, endSec: number | null, key: string) => void;
  playMultipleSegments: (segments: { start: number; end: number | null }[], key: string) => void;
  loopMultipleSegments: (segments: { start: number; end: number | null }[], key: string) => void;
  stopShadowReading: () => void;
  decreaseLyricFontSize: () => void;
  increaseLyricFontSize: () => void;
  resetLyricFontSize: () => void;
  adjustLyricClickOffset: (delta: number) => void;
  resetLyricClickOffset: () => void;
  toggleFuriganaFromContextMenu: () => void;
}

defineProps<Props>();
</script>
