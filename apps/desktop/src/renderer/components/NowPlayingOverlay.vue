<template>
  <Teleport to="body">
    <div
      v-if="rendered"
      ref="panelRootRef"
      class="fixed inset-0 z-40 flex flex-col bg-[var(--ok-base)]"
      :class="leaving ? 'pointer-events-none' : ''"
      :data-theme="themeMode"
    >
      <NowPlayingTitleBar
        :revealed="chromeRevealed"
        :title="nowPlayingTitle"
        :artist="nowPlayingArtist"
        :media-kind="mediaKind"
        :audio-source="audioSource"
        @close="requestClose"
      />

      <!-- Main content (bottom padding keeps content clear of the player bar above) -->
      <div class="np-content grid min-h-0 flex-1 gap-6 p-4 pb-[100px]">
        <!-- Left panel -->
        <div
          data-np-col="left"
          class="flex min-h-0 flex-col overflow-hidden rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]"
        >
          <div ref="leftTabsRef" class="np-tabs relative flex border-b border-[var(--ok-border)] p-2">
            <span
              v-show="leftTabIndicator.ready.value"
              aria-hidden="true"
              data-tab-indicator="left"
              class="np-tab-indicator pointer-events-none absolute top-0 left-0 rounded-xl bg-[var(--ok-chip-active-bg)]"
              :class="leftTabIndicator.animated.value ? 'np-tab-indicator--animated' : ''"
              :style="leftTabIndicator.style.value"
            ></span>
            <button
              v-for="tab in leftTabs"
              :key="tab.id"
              :data-tab-key="tab.id"
              class="relative z-10 flex-1 cursor-pointer rounded-xl px-3 py-2 text-xs font-medium transition-colors"
              :class="
                leftTab === tab.id
                  ? [
                      'text-[var(--ok-text-primary)]',
                      leftTabIndicator.ready.value ? '' : 'bg-[var(--ok-chip-active-bg)]'
                    ]
                  : 'text-[var(--ok-text-secondary)] hover:bg-[var(--ok-chip-hover)] hover:text-[var(--ok-text-primary)]'
              "
              @click="$emit('update:leftTab', tab.id)"
            >
              {{ tab.label }}
            </button>
          </div>
          <div class="flex min-h-0 flex-1 flex-col" :class="leftTab === 'tokenization' ? '' : 'p-4'">
            <PlaybackQueueList
              v-if="leftTab === 'queue'"
              :queue="playbackQueue"
              :current-index="currentQueueIndex"
              :queue-mode="queueMode"
              :queue-source="queueSource"
              :queue-revision="queueRevision"
              :hit-queue-total-hits="hitQueueTotalHits"
              :hit-queue-has-more="hitQueueHasMore"
              :hit-queue-is-loading="hitQueueIsLoading"
              :hit-queue-load-error="hitQueueLoadError"
              :load-more-hits="loadMoreHits"
              :format-time="formatTime"
              :on-play-entry="playQueueEntry"
              :on-play-song="playQueueSong"
              :open-anki-modal="openAnkiModal"
            />
            <TokenizationPanel
              v-else
              :song-id="playingSongId"
              :empty-state="tokenizationEmptyState"
              :line-tokens="lineTokens"
              :is-loading-tokens="isLoadingTokens"
              :tokens-error="tokensError"
              :view-mode="effectiveTokenViewMode"
              :active-tab-mode="displayedTokenViewMode"
              :can-switch-to-paragraph="canSwitchToParagraph"
              :paragraph-lines="paragraphLines"
              :paragraph-block-id="activeGrammarDetail?.block.block.blockId ?? null"
              :is-paragraph-loading="isLyricsMetadataLoading"
              :displayed-song-lines="displayedSongLines"
              :furigana-enabled="furiganaEnabled"
              :show-paragraph-translation="showParagraphTokenTranslation"
              :show-paragraph-romaji="showParagraphTokenRomaji"
              :paragraph-preview-disabled="activeGrammarDetail?.previewDisabled ?? true"
              :paragraph-previewing-line-id="paragraphPreviewingLineId"
              :is-paragraph-lines-hidden="paragraphLinesHiddenForFlight"
              :is-line-view-hidden="lineViewHiddenForFlight"
              :request-view-mode="requestTokenViewMode"
              :toggle-furigana="toggleFurigana"
              :toggle-paragraph-translation="toggleParagraphTokenTranslation"
              :toggle-paragraph-romaji="toggleParagraphTokenRomaji"
              :play-paragraph-line="playParagraphLine"
              :preview-line="playSingleLine"
              :stop-line-preview="stopShadowReading"
              :line-replay-supported="!currentMediaIsVideo"
              :line-preview-active-key="currentMediaIsVideo ? '' : (shadowActiveKey ?? '')"
              :line-preview-pending-key="currentMediaIsVideo ? '' : shadowPendingKey"
              :selected-token="selectedToken"
              :word-detail="wordDetail"
              :is-loading-word-detail="isLoadingWordDetail"
              :is-word-popup-visible="isWordPopupVisible"
              :word-popup-position="wordPopupPosition"
              :open-word-popup="openWordPopup"
              :close-word-popup="closeWordPopup"
              :can-create-card="canCreateCard"
              :create-card="createCard"
            />
          </div>
        </div>

        <!-- Right panel：当前条目是**视频**时整体替换（不渲染右栏页签）——
             「滚动歌词 / 歌词元信息」那套只服务音频条目。左栏（队列 / 分词）不变：
             视频条目的分词面板照常可用（它的行就在 song_lyrics 里）。 -->
        <div
          v-if="currentMediaIsVideo"
          data-np-col="right"
          class="flex min-h-0 flex-col overflow-hidden rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)] p-4"
          data-testid="now-playing-right-video"
        >
          <VideoPlaybackPanel v-bind="videoPanel" />
        </div>

        <div
          v-else
          data-np-col="right"
          class="flex min-h-0 flex-col overflow-hidden rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]"
        >
          <div ref="rightTabsRef" class="np-tabs relative flex border-b border-[var(--ok-border)] p-2">
            <span
              v-show="rightTabIndicator.ready.value"
              aria-hidden="true"
              data-tab-indicator="right"
              class="np-tab-indicator pointer-events-none absolute top-0 left-0 rounded-xl bg-[var(--ok-chip-active-bg)]"
              :class="rightTabIndicator.animated.value ? 'np-tab-indicator--animated' : ''"
              :style="rightTabIndicator.style.value"
            ></span>
            <button
              v-for="tab in rightTabs"
              :key="tab.id"
              :data-tab-key="tab.id"
              class="relative z-10 flex-1 cursor-pointer rounded-xl px-3 py-2 text-xs font-medium transition-colors"
              :class="
                rightTab === tab.id
                  ? [
                      'text-[var(--ok-text-primary)]',
                      rightTabIndicator.ready.value ? '' : 'bg-[var(--ok-chip-active-bg)]'
                    ]
                  : 'text-[var(--ok-text-secondary)] hover:bg-[var(--ok-chip-hover)] hover:text-[var(--ok-text-primary)]'
              "
              @click="requestRightTab(tab.id)"
            >
              {{ tab.label }}
            </button>
          </div>
          <!-- 元信息页签与「段落解析」一样收紧上下内边距，把纵向空间让给歌词。 -->
          <div
            class="min-h-0 flex-1"
            :class="rightTab === 'grammar' ? 'flex flex-col' : rightTab === 'metadata' ? 'px-4 py-2' : 'p-4'"
          >
            <LyricsDisplayPanel
              v-show="rightTab !== 'grammar'"
              class="min-h-0 flex-1"
              :lyric-panel-mode="lyricsPanelMode"
              :playing-song-id="playingSongId"
              :is-playing="isPlaying"
              :can-edit-lyrics-timeline="canEditLyricsTimeline"
              :current-playback-time="currentPlaybackTime"
              :on-lyrics-timeline-saved="onLyricsTimelineSaved"
              :is-lyric-timeline-visible="isLyricTimelineVisible"
              :timeline-display-time="timelineDisplayTime"
              :displayed-song-lines="displayedSongLines"
              :is-song-lines-loading="isSongLinesLoading"
              :song-lines-error="songLinesError"
              :on-retry-song-lines="onRetrySongLines"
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
              :show-metadata-tokens="showMetadataTokens"
              :temporary-lyric-offset="temporaryLyricOffset"
              :can-save-temporary-offset="canSaveTemporaryOffset"
              :is-saving-temporary-offset="isSavingTemporaryOffset"
              :temporary-offset-save-error="temporaryOffsetSaveError"
              :temporary-offset-save-notice="temporaryOffsetSaveNotice"
              :can-undo-temporary-offset-save="canUndoTemporaryOffsetSave"
              :format-time="formatTime"
              :set-lyrics-container-ref="setLyricsContainerRef"
              :set-lyric-line-ref="setLyricLineRef"
              :on-lyrics-scroll="onLyricsScroll"
              :on-lyrics-wheel="onLyricsWheel"
              :on-lyrics-pointer-down="onLyricsPointerDown"
              :on-lyrics-touch-start="onLyricsTouchStart"
              :on-lyric-line-click="onLyricLineClick"
              :get-lyric-line-style="getLyricLineStyle"
              :toggle-lyric-translation="toggleLyricTranslation"
              :toggle-lyric-romaji="toggleLyricRomaji"
              :toggle-furigana="toggleFurigana"
              :toggle-metadata-translation="toggleMetadataTranslation"
              :toggle-metadata-romaji="toggleMetadataRomaji"
              :toggle-metadata-timeline="toggleMetadataTimeline"
              :toggle-metadata-tokens="toggleMetadataTokens"
              :is-shadow-playing="isShadowPlaying"
              :shadow-active-key="shadowActiveKey ?? ''"
              :shadow-is-looping="shadowIsLooping"
              :play-single-line="playSingleLine"
              :loop-single-line="loopSingleLine"
              :play-multiple-segments="playMultipleSegments"
              :loop-multiple-segments="loopMultipleSegments"
              :stop-shadow-reading="stopShadowReading"
              :adjust-temporary-lyric-offset="adjustTemporaryLyricOffset"
              :set-temporary-lyric-offset="setTemporaryLyricOffset"
              :reset-temporary-lyric-offset="resetTemporaryLyricOffset"
              :save-temporary-lyric-offset="saveTemporaryLyricOffset"
              :undo-temporary-offset-save="undoTemporaryOffsetSave"
              :clear-temporary-offset-feedback="clearTemporaryOffsetFeedback"
              :consume-temporary-lyric-offset-for-edit="consumeTemporaryLyricOffsetForEdit"
              :open-anki-modal="openAnkiModal"
              :on-word-popup-open="onWordPopupOpen"
              :on-word-popup-close="onWordPopupClose"
              :on-word-popup-dismiss="onWordPopupDismiss"
            />
            <GrammarSidecarPanel
              v-if="rightTab === 'grammar'"
              ref="grammarPanelRef"
              class="min-h-0 flex-1"
              :result="grammarResult"
              :display-lines="displayedSongLines"
              :active-lyric-index="activeLyricIndex"
              :is-loading="grammarIsLoading"
              :error="grammarError"
              :is-shadow-playing="isShadowPlaying"
              :shadow-active-key="shadowActiveKey ?? ''"
              :shadow-pending-key="shadowPendingKey"
              :shadow-playback-time="shadowPlaybackTime"
              :pinned-preview-line-time="tokenizationPinnedLineTime"
              :play-single-line="playSingleLine"
              :stop-shadow-reading="stopShadowReading"
              :hide-source="hideGrammarSource"
              :source-visually-hidden="grammarSourceVisuallyHidden"
              @detail-context-change="onGrammarDetailContextChange"
            />
          </div>
        </div>
      </div>

      <div class="pointer-events-none fixed inset-x-0 bottom-2 z-20 flex justify-center" aria-live="polite">
        <p
          v-if="grammarError && rightTab !== 'grammar'"
          class="pointer-events-auto rounded-full border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-3 py-1 text-[11px] text-[var(--ok-danger)]"
          role="status"
        >
          {{ grammarError }}
        </p>
      </div>

      <div ref="flightLayerRef" class="pointer-events-none fixed inset-0 z-50 overflow-hidden" aria-hidden="true"></div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  type ComponentPublicInstance,
  type CSSProperties
} from 'vue';
import { useI18n } from 'vue-i18n';
import gsap from 'gsap';
import type { NowPlayingOpenAnimation } from '../composables/useAppearance.js';
import NowPlayingTitleBar from './NowPlayingTitleBar.vue';
import PlaybackQueueList from './PlaybackQueueList.vue';
import TokenizationPanel from './TokenizationPanel.vue';
import LyricsDisplayPanel from './LyricsDisplayPanel.vue';
import GrammarSidecarPanel from './GrammarSidecarPanel.vue';
import VideoPlaybackPanel from './VideoPlaybackPanel.vue';
import type { LyricsFileMetadata } from '../composables/useLyricsMetadata.js';
import { isConvertibleLyricSource } from '@shared/types/lyrics.js';
import type { WordPopupOrigin } from '../composables/useWordDetailPopup.js';
import type { LineTokensResponse, TokenDetail, WordDetailResponse } from '@shared/types/tokenization.js';
import type { AnkiModalTarget } from '@shared/types/anki.js';
import type { PlaybackQueueEntry, PlaybackQueueMode, PlaybackQueueSource } from '@shared/types/playbackQueue.js';
import type { LyricPanelMode } from '../composables/useLyricsDisplay.js';
import type { DisplayLyricLine } from '../types/lyrics.js';
import type { MediaBadgeKind, NowPlayingLeftTab, TokenizationEmptyState, VideoPanelBinding } from '../types/ui.js';
import { isGrammarPanelEntryVisible, shouldResetGrammarTab } from '../utils/grammarPanel.js';
import {
  buildParagraphTokenLinePreviewKey,
  buildParagraphTokenLines,
  readParagraphTokenLinePreviewLineId,
  resolveEffectiveTokenizationView,
  type ActiveGrammarDetailContext,
  type TokenizationViewMode
} from '../utils/paragraphTokenization.js';
import { findDisplayLineIndex, getDisplayLineEndTime } from '../utils/lyricLines.js';
import { useParagraphFlightTransition } from '../composables/useParagraphFlightTransition.js';
import { writeGrammarPanelView } from '../composables/useGrammarPanelView.js';
import { useSlidingTabIndicator } from '../composables/useSlidingTabIndicator.js';
import { useTimelineEditGuard } from '../composables/useTimelineEditGuard.js';
import { shouldConvertSimplifiedContent } from '../i18n/index.js';

interface Point {
  x: number;
  y: number;
}

const { t } = useI18n();

const leftTabs = computed<{ id: NowPlayingLeftTab; label: string }[]>(() => [
  { id: 'queue', label: t('player.tabs.queue') },
  { id: 'tokenization', label: t('player.tabs.tokenization') }
]);

type RightPanelTab = 'timeline' | 'metadata' | 'grammar';

const baseRightTabs = computed<{ id: RightPanelTab; label: string }[]>(() => [
  { id: 'timeline', label: t('player.tabs.timeline') },
  { id: 'metadata', label: t('player.tabs.metadata') }
]);

interface Props {
  visible: boolean;
  themeMode: 'dark' | 'light';
  openAnimation?: NowPlayingOpenAnimation;
  tokenizationEmptyState: TokenizationEmptyState;
  /** 当前媒体是否在播：歌词元信息面板的播放跟随只在播放中生效。 */
  isPlaying: boolean;
  /** 全局播放器当前时间（秒）；歌词时间轴行编辑的「取当前播放时间」使用它。 */
  currentPlaybackTime: number;
  /** 只有播放上下文的歌词元信息面板允许编辑源文件。 */
  canEditLyricsTimeline: boolean;
  onLyricsTimelineSaved: (metadata: LyricsFileMetadata | null) => void;
  leftTab: NowPlayingLeftTab;
  nowPlayingTitle: string;
  nowPlayingArtist: string;
  /** 当前媒体的类型徽标（底栏与这里共用同一个 atom）；未播任何媒体时为 null。 */
  mediaKind: MediaBadgeKind;
  /** 当前音频的来源类型（local / youtube）。 */
  audioSource?: import('@okashi/core').SongAudioSourceKind;
  /**
   * 当前媒体是不是视频。为真时右栏**整体替换**为视频播放面板、不渲染右栏页签（U2 后半）。
   */
  currentMediaIsVideo: boolean;
  /**
   * 视频播放面板的输入面（组合根组装）。`currentMediaIsVideo` 为真时必定有值。
   */
  videoPanel: VideoPanelBinding;
  /** 左栏「播放队列」数据（命中句级的自持有队列，播放上下文）。 */
  playbackQueue: PlaybackQueueEntry[];
  currentQueueIndex: number;
  queueMode: PlaybackQueueMode;
  queueSource: PlaybackQueueSource;
  /** 队列整体替换的世代：队列列表滚动记忆用它区分新旧队列。 */
  queueRevision: number;
  /** 命中队列：后端结果总数 / 是否还有下一页（用于「已加载 X / Y」）。 */
  hitQueueTotalHits: number;
  hitQueueHasMore: boolean;
  hitQueueIsLoading: boolean;
  hitQueueLoadError: string;
  /** 播放队列底部的网络续页入口；返回第一条新命中下标或 null。 */
  loadMoreHits: () => Promise<number | null>;
  /** 点队列项 = 从该行播到曲末（`usePlaybackQueue.playQueueItem`）。 */
  playQueueEntry: (index: number) => void;
  /** 队列卡片的歌级播放按钮 = 从 0 秒播整曲（队列已在位，只播放并回落游标）。 */
  playQueueSong: (songId: string) => void;
  openAnkiModal: (target: AnkiModalTarget) => void;
  lyricPanelMode: LyricPanelMode;
  grammarResult: import('@okashi/core').GrammarSidecarResult | null;
  grammarIsLoading: boolean;
  grammarError: string;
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
  playingSongId: string;
  showParagraphTokenTranslation: boolean;
  showParagraphTokenRomaji: boolean;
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
  lineTokens: LineTokensResponse | null;
  isLoadingTokens: boolean;
  tokensError: string;
  selectedToken: TokenDetail | null;
  wordDetail: WordDetailResponse | null;
  isLoadingWordDetail: boolean;
  isWordPopupVisible: boolean;
  wordPopupPosition: Point;
  /** 分词页签的词卡能否直接制卡（词元带歌词行出处 + 组合根提供了制卡回调）。 */
  canCreateCard: boolean;
  createCard: () => void;
  isShadowPlaying: boolean;
  shadowActiveKey: string | null;
  shadowPendingKey: string;
  shadowPlaybackTime: number | null;
  tokenizationPinnedLineTime: number | null;
  shadowIsLooping: boolean;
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
  toggleParagraphTokenTranslation: () => void;
  toggleParagraphTokenRomaji: () => void;
  toggleMetadataTranslation: () => void;
  toggleMetadataRomaji: () => void;
  toggleMetadataTimeline: () => void;
  toggleMetadataTokens: () => void;
  playSingleLine: (startSec: number, endSec: number | null, key: string) => void;
  loopSingleLine: (startSec: number, endSec: number | null, key: string) => void;
  playMultipleSegments: (segments: { start: number; end: number | null }[], key: string) => void;
  loopMultipleSegments: (segments: { start: number; end: number | null }[], key: string) => void;
  stopShadowReading: () => void;
  adjustTemporaryLyricOffset: (delta: number) => void;
  setTemporaryLyricOffset: (value: number) => void;
  resetTemporaryLyricOffset: () => void;
  saveTemporaryLyricOffset: () => void;
  undoTemporaryOffsetSave: () => void;
  clearTemporaryOffsetFeedback: () => void;
  consumeTemporaryLyricOffsetForEdit: () => number;
  openWordPopup: (token: TokenDetail, event: MouseEvent, origin?: WordPopupOrigin) => void;
  closeWordPopup: () => void;
  /** 右栏「歌词元信息」面板自建词卡的释义暂停回调：与左栏分词页签共用同一条插曲。 */
  onWordPopupOpen: () => void;
  onWordPopupClose: () => void;
  onWordPopupDismiss: () => void;
}

const props = withDefaults(defineProps<Props>(), {
  openAnimation: 'dock-morph'
});

const emit = defineEmits<{
  close: [];
  'update:leftTab': [tab: NowPlayingLeftTab];
}>();

const rightTab = ref<RightPanelTab>(props.lyricPanelMode === 'metadata' ? 'metadata' : 'timeline');
const timelineEditGuard = useTimelineEditGuard();

const requestRightTab = async (tab: RightPanelTab): Promise<void> => {
  if (tab === rightTab.value) {
    return;
  }
  if (!(await timelineEditGuard.confirmLeave('tab-switch'))) {
    return;
  }
  rightTab.value = tab;
};

const requestClose = async (): Promise<void> => {
  if (!(await timelineEditGuard.confirmLeave('panel-close'))) {
    return;
  }
  emit('close');
};
const lyricsPanelMode = computed<'timeline' | 'metadata'>(() =>
  rightTab.value === 'metadata' ? 'metadata' : 'timeline'
);
const grammarEntryVisible = computed(() => isGrammarPanelEntryVisible(props.grammarResult));
const rightTabs = computed(() =>
  grammarEntryVisible.value || rightTab.value === 'grammar'
    ? [...baseRightTabs.value, { id: 'grammar' as const, label: t('player.tabs.grammar') }]
    : baseRightTabs.value
);

/**
 * 页签回退只在「明确不可用」时发生：加载中/请求出错/重取期间结果短暂为空都不回退，
 * 否则曲库事件会让用户正看着的「段落解析」跳回「滚动歌词」（0.56.1 实机事故）。
 */
watch(
  [() => props.grammarResult, () => props.grammarIsLoading, () => props.grammarError],
  () => {
    if (rightTab.value !== 'grammar') {
      return;
    }
    if (
      shouldResetGrammarTab({
        result: props.grammarResult,
        isLoading: props.grammarIsLoading,
        error: props.grammarError
      })
    ) {
      rightTab.value = 'timeline';
    }
  },
  { immediate: true }
);

watch(
  () => props.lyricPanelMode,
  (mode) => {
    if (rightTab.value !== 'grammar') {
      rightTab.value = mode === 'metadata' ? 'metadata' : 'timeline';
    }
  }
);

// 面板开合动效统一由 GSAP 编排（ADR-0081），支持「底栏展开 dock-morph / 分镜展开 editorial-split」两套方案。
const PANEL_BOTTOM_BAR_HEIGHT_PX = 72;
const DOCK_MORPH_ENTER_MS = 380;
const DOCK_MORPH_LEAVE_MS = 240;
const EDITORIAL_SPLIT_ENTER_MS = 360;
const EDITORIAL_SPLIT_LEAVE_MS = 220;
const REVEAL_FUSE_EXTRA_MS = 400;

const isReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const rendered = ref(props.visible);
const leaving = ref(false);
const panelRootRef = ref<HTMLElement | null>(null);
const flightLayerRef = ref<HTMLElement | null>(null);
const leftTabsRef = ref<HTMLElement | null>(null);
const rightTabsRef = ref<HTMLElement | null>(null);
const grammarPanelRef = ref<{
  openActiveBlockDetail: () => boolean;
} | null>(null);

const leftTabIndicator = useSlidingTabIndicator({
  containerRef: leftTabsRef,
  activeKey: () => props.leftTab,
  isReducedMotion: () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
});

const rightTabIndicator = useSlidingTabIndicator({
  containerRef: rightTabsRef,
  activeKey: () => rightTab.value,
  deps: () => [rightTabs.value.map((tab) => tab.id).join('|'), props.currentMediaIsVideo],
  isReducedMotion: () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
});

const activeGrammarDetail = ref<ActiveGrammarDetailContext | null>(null);
const requestedTokenViewMode = ref<TokenizationViewMode>('line');
const pendingTokenViewMode = ref<TokenizationViewMode | null>(null);
const TAB_SLIDE_BEFORE_FLIGHT_MS = 120;
let paragraphSwitchToken = 0;
let isPreparingParagraphSwitch = false;

const canSwitchToParagraph = computed(() => !props.currentMediaIsVideo && props.grammarResult?.status === 'ready');
const isGrammarTabReady = computed(
  () => !props.currentMediaIsVideo && rightTab.value === 'grammar' && activeGrammarDetail.value !== null
);
const isGrammarDetailView = computed(() => isGrammarTabReady.value && activeGrammarDetail.value?.inDetailView === true);

const effectiveTokenViewState = computed(() =>
  resolveEffectiveTokenizationView({
    requestedView: requestedTokenViewMode.value,
    isGrammarReady: isGrammarTabReady.value,
    isGrammarDetailView: isGrammarDetailView.value,
    leftTab: props.leftTab
  })
);
const effectiveTokenViewMode = computed(() => effectiveTokenViewState.value.effectiveView);
const displayedTokenViewMode = computed(() => pendingTokenViewMode.value ?? effectiveTokenViewMode.value);
const hideGrammarSource = computed(() => effectiveTokenViewState.value.hideGrammarSource);

const paragraphLines = computed(() => {
  if (!activeGrammarDetail.value) {
    return [];
  }
  return buildParagraphTokenLines(
    activeGrammarDetail.value.block,
    props.lyricsMetadata?.entries ?? [],
    activeGrammarDetail.value.currentLineId,
    {
      isExternalLrc: props.lyricsMetadata
        ? isConvertibleLyricSource(props.lyricsMetadata.sourceKind, props.lyricsMetadata.sourcePath)
        : false,
      convertSimplifiedContent: shouldConvertSimplifiedContent.value
    }
  );
});
const paragraphPreviewingLineId = computed(() => {
  const activeLineId = readParagraphTokenLinePreviewLineId(props.shadowActiveKey, props.playingSongId);
  if (activeLineId) {
    return activeLineId;
  }
  return readParagraphTokenLinePreviewLineId(props.shadowPendingKey, props.playingSongId);
});

const {
  paragraphLinesHiddenForFlight,
  grammarSourceVisuallyHidden,
  lineViewHiddenForFlight,
  flyLineToParagraph,
  flyParagraphToLine,
  cancelActiveFlight
} = useParagraphFlightTransition({
  panelRootRef,
  flightLayerRef,
  isReducedMotion: () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
});

const onGrammarDetailContextChange = (context: ActiveGrammarDetailContext | null): void => {
  activeGrammarDetail.value = context;
};

const cancelParagraphSwitch = (): void => {
  paragraphSwitchToken += 1;
  isPreparingParagraphSwitch = false;
  pendingTokenViewMode.value = null;
  cancelActiveFlight();
};

const requestTokenViewMode = async (targetMode: TokenizationViewMode): Promise<void> => {
  if (targetMode === 'line') {
    if (effectiveTokenViewMode.value === 'line' && pendingTokenViewMode.value === null) {
      cancelParagraphSwitch();
      requestedTokenViewMode.value = 'line';
      return;
    }
    const switchToken = ++paragraphSwitchToken;
    pendingTokenViewMode.value = 'line';
    await flyParagraphToLine(() => {
      if (switchToken !== paragraphSwitchToken) {
        return;
      }
      pendingTokenViewMode.value = null;
      requestedTokenViewMode.value = 'line';
    });
    if (switchToken === paragraphSwitchToken) {
      pendingTokenViewMode.value = null;
    }
    return;
  }

  if (!canSwitchToParagraph.value || props.leftTab !== 'tokenization') {
    cancelParagraphSwitch();
    requestedTokenViewMode.value = 'line';
    return;
  }
  if (effectiveTokenViewMode.value === 'paragraph' && pendingTokenViewMode.value === null) {
    return;
  }

  if (rightTab.value !== 'grammar' && !(await timelineEditGuard.confirmLeave('tab-switch'))) {
    return;
  }

  const switchToken = ++paragraphSwitchToken;
  pendingTokenViewMode.value = 'paragraph';

  if (rightTab.value !== 'grammar') {
    isPreparingParagraphSwitch = true;
    const identity = props.grammarResult?.status === 'ready' ? props.grammarResult.contentHash : null;
    if (identity) {
      writeGrammarPanelView(identity, 'detail', null);
    }
    rightTab.value = 'grammar';
    await nextTick();
    isPreparingParagraphSwitch = false;
    if (switchToken !== paragraphSwitchToken || rightTab.value !== 'grammar') {
      return;
    }
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, TAB_SLIDE_BEFORE_FLIGHT_MS);
      });
      if (switchToken !== paragraphSwitchToken || rightTab.value !== 'grammar') {
        return;
      }
    }
  } else if (activeGrammarDetail.value?.inDetailView !== true) {
    isPreparingParagraphSwitch = true;
    grammarPanelRef.value?.openActiveBlockDetail();
    await nextTick();
    isPreparingParagraphSwitch = false;
    if (switchToken !== paragraphSwitchToken || rightTab.value !== 'grammar') {
      return;
    }
  }

  if (!isGrammarTabReady.value || props.leftTab !== 'tokenization') {
    if (switchToken === paragraphSwitchToken) {
      pendingTokenViewMode.value = null;
    }
    return;
  }

  await flyLineToParagraph(() => {
    if (switchToken !== paragraphSwitchToken) {
      return;
    }
    pendingTokenViewMode.value = null;
    requestedTokenViewMode.value = 'paragraph';
  });
  if (switchToken === paragraphSwitchToken) {
    pendingTokenViewMode.value = null;
  }
};

const playParagraphLine = (lineId: string): void => {
  const line = paragraphLines.value.find((candidate) => candidate.lineId === lineId);
  if (!line) {
    return;
  }
  const displayLineIndex = findDisplayLineIndex(props.displayedSongLines, line.time);
  if (displayLineIndex < 0) {
    return;
  }
  const displayLine = props.displayedSongLines[displayLineIndex];
  props.playSingleLine(
    displayLine.time,
    getDisplayLineEndTime(props.displayedSongLines, displayLineIndex),
    buildParagraphTokenLinePreviewKey(props.playingSongId, line.lineId)
  );
};

watch(
  [
    rightTab,
    () => props.currentMediaIsVideo,
    () => props.grammarResult,
    () => props.grammarIsLoading,
    () => props.grammarError
  ],
  ([tab, isVideo, result, isLoading, error]) => {
    if (isVideo || tab !== 'grammar') {
      cancelParagraphSwitch();
      requestedTokenViewMode.value = 'line';
      return;
    }
    if (!isLoading && !error && result && result.status !== 'ready') {
      cancelParagraphSwitch();
      requestedTokenViewMode.value = 'line';
    }
  }
);

watch(
  [() => props.visible, () => props.leftTab, rightTab, () => activeGrammarDetail.value?.inDetailView ?? false],
  () => {
    if (
      isPreparingParagraphSwitch &&
      props.visible &&
      props.leftTab === 'tokenization' &&
      rightTab.value === 'grammar'
    ) {
      return;
    }
    cancelParagraphSwitch();
  }
);

watch(
  () => activeGrammarDetail.value?.block.block.blockId ?? null,
  () => {
    cancelActiveFlight();
  }
);

/**
 * 标题栏入场闸门：面板入场动画**真正结束**之后才置 true，标题栏据此把透明度从 0 过渡到 1。
 * 面板每次打开都会重播入场动画，所以每次都先归零；归零与「面板开始入场」落在同一拍渲染里，
 * 浏览器不会把它读成一次过渡，因此不会闪一下。
 */
const chromeRevealed = ref(false);
let leaveTimer: number | null = null;
let revealTimer: number | null = null;
let panelMotionTimeline: gsap.core.Timeline | null = null;
let panelMotionSeq = 0;

const clearLeaveTimer = () => {
  if (leaveTimer !== null) {
    window.clearTimeout(leaveTimer);
    leaveTimer = null;
  }
};

const clearPanelMotionProps = () => {
  const root = panelRootRef.value;
  if (!root) {
    return;
  }
  const cols = [...root.querySelectorAll<HTMLElement>('[data-np-col]')];
  const targets = [root, ...cols];
  gsap.killTweensOf(targets);
  // 直接按属性移除而非 `gsap.set({ clearProps: '...visibility...' })`，避免 Chromium 在重算样式时将右栏 `.ok-scroll` 的 scrollTop 重置为 0。
  for (const el of targets) {
    el.style.removeProperty('transform');
    el.style.removeProperty('opacity');
    el.style.removeProperty('visibility');
    el.style.removeProperty('clip-path');
    el.style.removeProperty('will-change');
  }
};

const killPanelMotionTimeline = () => {
  if (panelMotionTimeline) {
    panelMotionTimeline.kill();
    panelMotionTimeline = null;
  }
};

const revealChrome = () => {
  if (revealTimer !== null) {
    window.clearTimeout(revealTimer);
    revealTimer = null;
  }
  chromeRevealed.value = true;
};

const scheduleChromeReveal = (enterMs: number) => {
  if (revealTimer !== null) {
    window.clearTimeout(revealTimer);
  }
  chromeRevealed.value = false;
  revealTimer = window.setTimeout(revealChrome, enterMs + REVEAL_FUSE_EXTRA_MS);
};

const playPanelEnter = async () => {
  const seq = ++panelMotionSeq;
  clearLeaveTimer();
  killPanelMotionTimeline();
  leaving.value = false;
  rendered.value = true;

  if (isReducedMotion()) {
    await nextTick();
    if (seq !== panelMotionSeq) {
      return;
    }
    clearPanelMotionProps();
    revealChrome();
    return;
  }

  const mode: NowPlayingOpenAnimation = props.openAnimation ?? 'dock-morph';
  const expectedEnterMs = mode === 'editorial-split' ? EDITORIAL_SPLIT_ENTER_MS : DOCK_MORPH_ENTER_MS;
  scheduleChromeReveal(expectedEnterMs);

  await nextTick();
  if (seq !== panelMotionSeq) {
    return;
  }

  const root = panelRootRef.value;
  if (!root) {
    revealChrome();
    return;
  }

  clearPanelMotionProps();
  const leftCol = root.querySelector<HTMLElement>('[data-np-col="left"]');
  const rightCol = root.querySelector<HTMLElement>('[data-np-col="right"]');
  const cols = [leftCol, rightCol].filter((el): el is HTMLElement => el !== null);

  const timeline = gsap.timeline({
    onComplete: () => {
      if (panelMotionTimeline === timeline) {
        panelMotionTimeline = null;
      }
      if (seq !== panelMotionSeq) {
        return;
      }
      clearPanelMotionProps();
      revealChrome();
    }
  });
  panelMotionTimeline = timeline;

  if (mode === 'editorial-split') {
    gsap.set(root, { opacity: 0, willChange: 'opacity' });
    if (leftCol) {
      gsap.set(leftCol, { opacity: 0, x: -24, willChange: 'transform,opacity' });
    }
    if (rightCol) {
      gsap.set(rightCol, { opacity: 0, x: 24, willChange: 'transform,opacity' });
    }

    timeline.to(root, { opacity: 1, duration: 0.22, ease: 'power2.out' }, 0);
    if (leftCol) {
      timeline.to(leftCol, { opacity: 1, x: 0, duration: 0.32, ease: 'power3.out' }, 0.04);
    }
    if (rightCol) {
      timeline.to(rightCol, { opacity: 1, x: 0, duration: 0.32, ease: 'power3.out' }, 0.07);
    }
    return;
  }

  const bottomInset = Math.max(0, window.innerHeight - PANEL_BOTTOM_BAR_HEIGHT_PX);
  gsap.set(root, {
    opacity: 1,
    clipPath: `inset(${bottomInset}px 0px 0px 0px round 16px 16px 0px 0px)`,
    willChange: 'clip-path'
  });
  if (cols.length > 0) {
    gsap.set(cols, { opacity: 0, y: 20, willChange: 'transform,opacity' });
  }

  timeline.to(
    root,
    {
      clipPath: 'inset(0px 0px 0px 0px round 0px 0px 0px 0px)',
      duration: DOCK_MORPH_ENTER_MS / 1000,
      ease: 'expo.out'
    },
    0
  );
  if (cols.length > 0) {
    timeline.to(
      cols,
      {
        opacity: 1,
        y: 0,
        duration: 0.26,
        stagger: 0.05,
        ease: 'power2.out'
      },
      0.09
    );
  }
};

const finishPanelLeave = () => {
  clearLeaveTimer();
  killPanelMotionTimeline();
  clearPanelMotionProps();
  leaving.value = false;
  rendered.value = false;
  // ⚠️ 这里**刻意不做任何全屏补偿**：全屏是纯用户态 —— 内外两个全屏按钮都只是「即时切换
  // 当次状态」，谁点的谁负责，面板的开关生命周期完全不参与。
  //
  // 0.25.0–0.32.0 期间此处曾无条件 `exitFullScreen()`，前提是「全屏只可能是本面板申请的」。
  // 0.26.0 给外层标题栏加了全屏按钮（外加 F11 / 系统手势）后该前提已不成立，于是在全屏
  // 状态下关面板会把**不是面板申请的**那次全屏一并归还 —— 关面板变成隐式的退出全屏。
  // 见 change-log/0.32.1.md。别再把全屏状态塞回面板的生命周期。
};

const playPanelLeave = () => {
  const seq = ++panelMotionSeq;
  clearLeaveTimer();
  killPanelMotionTimeline();
  if (!rendered.value) {
    return;
  }

  // 入场没播完就被关掉：补齐标题栏，让退场的是一块完整的面板。
  revealChrome();

  const root = panelRootRef.value;
  if (!root || isReducedMotion()) {
    finishPanelLeave();
    return;
  }

  const mode: NowPlayingOpenAnimation = props.openAnimation ?? 'dock-morph';
  const expectedLeaveMs = mode === 'editorial-split' ? EDITORIAL_SPLIT_LEAVE_MS : DOCK_MORPH_LEAVE_MS;
  leaving.value = true;

  // 保险丝：窗口隐藏或 ticker 被节流时确保面板最终正常卸除。
  leaveTimer = window.setTimeout(() => {
    if (seq === panelMotionSeq) {
      finishPanelLeave();
    }
  }, expectedLeaveMs + 160);

  const leftCol = root.querySelector<HTMLElement>('[data-np-col="left"]');
  const rightCol = root.querySelector<HTMLElement>('[data-np-col="right"]');
  const cols = [leftCol, rightCol].filter((el): el is HTMLElement => el !== null);

  const timeline = gsap.timeline({
    onComplete: () => {
      if (panelMotionTimeline === timeline) {
        panelMotionTimeline = null;
      }
      if (seq === panelMotionSeq) {
        finishPanelLeave();
      }
    }
  });
  panelMotionTimeline = timeline;

  if (mode === 'editorial-split') {
    if (leftCol) {
      timeline.to(leftCol, { opacity: 0, x: -18, duration: 0.18, ease: 'power2.in' }, 0);
    }
    if (rightCol) {
      timeline.to(rightCol, { opacity: 0, x: 18, duration: 0.18, ease: 'power2.in' }, 0);
    }
    timeline.to(root, { opacity: 0, duration: 0.22, ease: 'power2.in' }, 0.02);
    return;
  }

  const bottomInset = Math.max(0, window.innerHeight - PANEL_BOTTOM_BAR_HEIGHT_PX);
  if (cols.length > 0) {
    timeline.to(cols, { opacity: 0, duration: 0.14, ease: 'power1.in' }, 0);
  }
  timeline.to(
    root,
    {
      clipPath: `inset(${bottomInset}px 0px 0px 0px round 16px 16px 0px 0px)`,
      duration: DOCK_MORPH_LEAVE_MS / 1000,
      ease: 'power3.inOut'
    },
    0.02
  );
};

watch(
  () => props.visible,
  (isVisible) => {
    if (isVisible) {
      void playPanelEnter();
      return;
    }
    playPanelLeave();
  }
);

onMounted(() => {
  if (props.visible) {
    void playPanelEnter();
  }
});

onBeforeUnmount(() => {
  panelMotionSeq += 1;
  clearLeaveTimer();
  if (revealTimer !== null) {
    window.clearTimeout(revealTimer);
    revealTimer = null;
  }
  killPanelMotionTimeline();
  clearPanelMotionProps();
});
</script>

<style scoped>
.np-content {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.np-tab-indicator--animated {
  transition:
    transform 240ms cubic-bezier(0.22, 1, 0.36, 1),
    width 240ms cubic-bezier(0.22, 1, 0.36, 1);
}

@media (prefers-reduced-motion: reduce) {
  .np-tab-indicator--animated {
    transition: none;
  }
}

/* 全屏面板固定 inset-0，viewport 比例就是面板比例。竖屏时两栏并排会把两侧压到
   不可读的宽度，改为上下两行；行高由可用高度等分，两栏各自保留内部滚动。 */
@media (max-aspect-ratio: 1/1) {
  .np-content {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: repeat(2, minmax(0, 1fr));
    gap: 12px;
    padding: 12px 12px 100px;
  }

  .np-tabs > button {
    flex: 0 0 auto;
    min-width: 120px;
  }
}
</style>
