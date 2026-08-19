<template>
  <div class="grid h-full grid-rows-[auto_minmax(0,1fr)] p-6">
    <div class="flex items-start justify-between gap-4 text-[var(--ok-text-primary)]">
      <div class="min-w-0">
        <h2 class="mb-1.5 max-w-[500px] truncate text-[38px] leading-[1.1] font-bold" :title="nowPlayingTitle">
          {{ nowPlayingTitle }}
        </h2>
        <p class="max-w-[500px] truncate text-sm text-[var(--ok-text-secondary)]">{{ nowPlayingArtist }}</p>
      </div>

      <div class="flex shrink-0 gap-2">
        <button
          v-for="tab in TABS"
          :key="tab.id"
          class="cursor-pointer rounded-full border px-3 py-1.5 text-xs backdrop-blur-sm transition"
          :class="
            lyricPanelMode === tab.id
              ? 'border-[var(--ok-chip-active-border)] bg-[var(--ok-chip-active-bg)] text-[var(--ok-text-primary)]'
              : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)]'
          "
          @click="setLyricPanelMode(tab.id)"
        >
          {{ tab.label }}
        </button>
      </div>
    </div>

    <LyricsDisplayPanel
      v-show="lyricPanelMode === 'timeline' || lyricPanelMode === 'metadata'"
      :lyric-panel-mode="lyricPanelMode === 'metadata' ? 'metadata' : 'timeline'"
      :is-lyric-timeline-visible="isLyricTimelineVisible"
      :timeline-display-time="timelineDisplayTime"
      :displayed-song-lines="displayedSongLines"
      :active-lyric-index="activeLyricIndex"
      :lyric-top-spacer-height="lyricTopSpacerHeight"
      :lyric-bottom-spacer-height="lyricBottomSpacerHeight"
      :lyrics-metadata="lyricsMetadata"
      :is-lyrics-metadata-loading="isLyricsMetadataLoading"
      :lyrics-metadata-error="lyricsMetadataError"
      :furigana-enabled="furiganaEnabled"
      :show-lyric-translation="showLyricTranslation"
      :show-lyric-romaji="showLyricRomaji"
      :show-metadata-translation="showMetadataTranslation"
      :show-metadata-romaji="showMetadataRomaji"
      :show-metadata-timeline="showMetadataTimeline"
      :metadata-romaji-by-time="metadataRomajiByTime"
      :is-lyrics-context-menu-visible="isLyricsContextMenuVisible"
      :lyrics-context-menu-position="lyricsContextMenuPosition"
      :lyric-font-size="lyricFontSize"
      :lyric-click-offset-display="lyricClickOffsetDisplay"
      :format-time="formatTime"
      :set-lyrics-container-ref="setLyricsContainerRef"
      :set-lyrics-context-menu-ref="setLyricsContextMenuRef"
      :set-lyric-line-ref="setLyricLineRef"
      :on-lyrics-scroll="onLyricsScroll"
      :on-lyrics-wheel="onLyricsWheel"
      :on-lyrics-pointer-down="onLyricsPointerDown"
      :on-lyrics-touch-start="onLyricsTouchStart"
      :open-lyrics-context-menu="openLyricsContextMenu"
      :on-lyric-line-click="onLyricLineClick"
      :get-lyric-line-style="getLyricLineStyle"
      :toggle-lyric-translation="toggleLyricTranslation"
      :toggle-lyric-romaji="toggleLyricRomaji"
      :toggle-metadata-translation="toggleMetadataTranslation"
      :toggle-metadata-romaji="toggleMetadataRomaji"
      :toggle-metadata-timeline="toggleMetadataTimeline"
      :is-shadow-playing="isShadowPlaying"
      :shadow-active-key="shadowActiveKey ?? ''"
      :shadow-is-looping="shadowIsLooping"
      :play-single-line="playSingleLine"
      :loop-single-line="loopSingleLine"
      :play-multiple-segments="playMultipleSegments"
      :loop-multiple-segments="loopMultipleSegments"
      :stop-shadow-reading="stopShadowReading"
      :decrease-lyric-font-size="decreaseLyricFontSize"
      :increase-lyric-font-size="increaseLyricFontSize"
      :reset-lyric-font-size="resetLyricFontSize"
      :adjust-lyric-click-offset="adjustLyricClickOffset"
      :reset-lyric-click-offset="resetLyricClickOffset"
      :toggle-furigana-from-context-menu="toggleFuriganaFromContextMenu"
    />

    <TokenizationPanel
      v-show="lyricPanelMode === 'tokenization'"
      :line-tokens="lineTokens"
      :is-loading-tokens="isLoadingTokens"
      :tokens-error="tokensError"
      :selected-token="selectedToken"
      :word-detail="wordDetail"
      :is-loading-word-detail="isLoadingWordDetail"
      :is-word-popup-visible="isWordPopupVisible"
      :word-popup-position="wordPopupPosition"
      :open-word-popup="openWordPopup"
      :close-word-popup="closeWordPopup"
    />
  </div>
</template>

<script setup lang="ts">
import type { ComponentPublicInstance, CSSProperties } from 'vue';
import LyricsDisplayPanel from '../components/LyricsDisplayPanel.vue';
import TokenizationPanel from '../components/TokenizationPanel.vue';
import type { LyricsFileMetadata } from '../composables/useLyricsMetadata.js';
import type { LineTokensResponse, TokenDetail, WordDetailResponse } from '../../types/tokenization.js';
import type { LyricPanelMode } from '../composables/useLyricsDisplay.js';

interface DisplaySongLine {
  time: number;
  rawText: string;
  rubyText?: string;
  romajiText?: string;
  translationText?: string;
}

const TABS: { id: LyricPanelMode; label: string }[] = [
  { id: 'timeline', label: '滚动歌词' },
  { id: 'tokenization', label: '分词' },
  { id: 'metadata', label: '歌词元信息' }
];

interface Props {
  nowPlayingTitle: string;
  nowPlayingArtist: string;
  lyricPanelMode: LyricPanelMode;
  isLyricTimelineVisible: boolean;
  timelineDisplayTime: number;
  displayedSongLines: DisplaySongLine[];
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
  metadataRomajiByTime: Record<string, string>;
  isLyricsContextMenuVisible: boolean;
  lyricsContextMenuPosition: { x: number; y: number };
  lyricFontSize: number;
  lyricClickOffsetDisplay: string;
  lineTokens: LineTokensResponse | null;
  isLoadingTokens: boolean;
  tokensError: string;
  selectedToken: TokenDetail | null;
  wordDetail: WordDetailResponse | null;
  isLoadingWordDetail: boolean;
  isWordPopupVisible: boolean;
  wordPopupPosition: { x: number; y: number };
  isShadowPlaying: boolean;
  shadowActiveKey: string | null;
  shadowIsLooping: boolean;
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
  openWordPopup: (token: TokenDetail, event: MouseEvent) => void;
  closeWordPopup: () => void;
  setLyricPanelMode: (mode: LyricPanelMode) => void;
}

defineProps<Props>();
</script>
