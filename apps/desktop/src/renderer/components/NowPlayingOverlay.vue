<template>
  <Teleport to="body">
    <div
      v-if="rendered"
      class="fixed left-0 right-0 top-[38px] bottom-0 z-40 flex flex-col"
      :class="[themeMode === 'dark' ? 'bg-[#0d0b18]' : 'bg-[#f5f0ff]', leaving ? 'ok-np-leave' : 'ok-np-enter']"
      :data-theme="themeMode"
    >
      <!-- Overlay header -->
      <div
        class="flex h-[38px] flex-shrink-0 items-center justify-between border-b border-[var(--ok-shell-border)] bg-[var(--ok-shell-strong)] px-3"
      >
        <button
          class="flex h-7 w-7 items-center justify-center rounded-md text-[var(--ok-text-secondary)] transition hover:bg-[var(--ok-control-hover)] hover:text-[var(--ok-text-primary)]"
          @click="$emit('close')"
        >
          <ChevronDown :size="20" />
        </button>
        <span class="text-xs text-[var(--ok-text-secondary)]">正在播放</span>
        <div class="h-7 w-7"></div>
      </div>

      <!-- Main two-column content (bottom padding keeps content clear of the player bar above) -->
      <div class="grid min-h-0 flex-1 grid-cols-2 gap-6 p-6 pb-[100px]">
        <!-- Left panel -->
        <div
          class="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-[var(--ok-shell-border)] bg-[var(--ok-shell-strong)]"
        >
          <div class="flex border-b border-[var(--ok-shell-border)] p-2">
            <button
              v-for="tab in LEFT_TABS"
              :key="tab.id"
              class="flex-1 cursor-pointer rounded-xl px-3 py-2 text-xs font-medium transition"
              :class="
                leftTab === tab.id
                  ? 'bg-[var(--ok-chip-active-bg)] text-[var(--ok-text-primary)]'
                  : 'text-[var(--ok-text-secondary)] hover:bg-[var(--ok-chip-hover)] hover:text-[var(--ok-text-primary)]'
              "
              @click="$emit('update:leftTab', tab.id)"
            >
              {{ tab.label }}
            </button>
          </div>
          <div class="min-h-0 flex-1 p-4">
            <AlbumCoverView
              v-if="leftTab === 'cover'"
              :title="nowPlayingTitle"
              :artist="nowPlayingArtist"
              :cover-url="coverUrl"
            />
            <TokenizationPanel
              v-else
              :has-playing-song="hasPlayingSong"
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
        </div>

        <!-- Right panel -->
        <div
          class="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-[var(--ok-shell-border)] bg-[var(--ok-shell-strong)]"
        >
          <div class="flex border-b border-[var(--ok-shell-border)] p-2">
            <button
              v-for="tab in RIGHT_TABS"
              :key="tab.id"
              class="flex-1 cursor-pointer rounded-xl px-3 py-2 text-xs font-medium transition"
              :class="
                rightTab === tab.id
                  ? 'bg-[var(--ok-chip-active-bg)] text-[var(--ok-text-primary)]'
                  : 'text-[var(--ok-text-secondary)] hover:bg-[var(--ok-chip-hover)] hover:text-[var(--ok-text-primary)]'
              "
              @click="rightTab = tab.id"
            >
              {{ tab.label }}
            </button>
          </div>
          <div class="min-h-0 flex-1 p-4">
            <LyricsDisplayPanel
              :lyric-panel-mode="rightTab"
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
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, watch, type ComponentPublicInstance, type CSSProperties } from 'vue';
import { ChevronDown } from 'lucide-vue-next';
import AlbumCoverView from './AlbumCoverView.vue';
import TokenizationPanel from './TokenizationPanel.vue';
import LyricsDisplayPanel from './LyricsDisplayPanel.vue';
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

interface Point {
  x: number;
  y: number;
}

const LEFT_TABS: { id: 'cover' | 'tokenization'; label: string }[] = [
  { id: 'cover', label: '专辑图' },
  { id: 'tokenization', label: '分词' }
];

const RIGHT_TABS: { id: LyricPanelMode; label: string }[] = [
  { id: 'timeline', label: '滚动歌词' },
  { id: 'metadata', label: '歌词元信息' }
];

interface Props {
  visible: boolean;
  themeMode: 'dark' | 'light';
  hasPlayingSong: boolean;
  leftTab: 'cover' | 'tokenization';
  nowPlayingTitle: string;
  nowPlayingArtist: string;
  coverUrl?: string;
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
  lyricsContextMenuPosition: Point;
  lyricFontSize: number;
  lyricClickOffsetDisplay: string;
  lineTokens: LineTokensResponse | null;
  isLoadingTokens: boolean;
  tokensError: string;
  selectedToken: TokenDetail | null;
  wordDetail: WordDetailResponse | null;
  isLoadingWordDetail: boolean;
  isWordPopupVisible: boolean;
  wordPopupPosition: Point;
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
}

const props = defineProps<Props>();

defineEmits<{
  close: [];
  'update:leftTab': [tab: 'cover' | 'tokenization'];
}>();

const rightTab = ref<LyricPanelMode>(props.lyricPanelMode === 'metadata' ? 'metadata' : 'timeline');

// Self-timed slide animation: Vue <Transition> transitionend detection proved unreliable
// in this shell, so drive enter/leave with CSS keyframes and explicit timers instead.
const rendered = ref(props.visible);
const leaving = ref(false);
let leaveTimer: number | null = null;

watch(
  () => props.visible,
  (isVisible) => {
    if (leaveTimer !== null) {
      window.clearTimeout(leaveTimer);
      leaveTimer = null;
    }

    if (isVisible) {
      leaving.value = false;
      rendered.value = true;
      return;
    }

    if (!rendered.value) {
      return;
    }

    leaving.value = true;
    leaveTimer = window.setTimeout(() => {
      leaving.value = false;
      rendered.value = false;
      leaveTimer = null;
    }, 220);
  }
);
</script>

<style scoped>
.ok-np-enter {
  animation: ok-np-slide-in 300ms cubic-bezier(0.22, 1, 0.36, 1) both;
}

.ok-np-leave {
  animation: ok-np-slide-out 220ms ease-in both;
}

@keyframes ok-np-slide-in {
  from {
    opacity: 0;
    transform: translateY(100%);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@keyframes ok-np-slide-out {
  from {
    opacity: 1;
    transform: translateY(0);
  }
  to {
    opacity: 0;
    transform: translateY(100%);
  }
}
</style>
