<template>
  <!-- `ok-shell-easing` 只存在于「离散尺寸跳变」的过渡窗口内（useShellResizeEasing）：
       带类才声明 width/height 过渡 ⇒ 最大化 / 还原 / 全屏切换缓动，拖拽缩放天然无过渡。 -->
  <div
    class="okashi-theme relative isolate h-screen w-screen overflow-hidden"
    :class="{ 'ok-shell-easing': shellEasing }"
    :style="{ '--ok-sidebar-collapse-shift': sidebarCollapsed ? `${SIDEBAR_COLLAPSE_SHIFT}px` : '0px' }"
    :data-theme="themeMode"
  >
    <RebuildBanner
      v-if="isRebuilding || isIndexing || showEnrichBanner"
      :mode="isRebuilding ? 'rebuild' : isIndexing ? 'index' : 'enrich'"
      :message="isRebuilding ? rebuildStatus.message : isIndexing ? indexStatus.message : ''"
      :phase="
        isRebuilding
          ? rebuildStatus.phase
          : isIndexing
            ? indexStatus.phase
            : enrichStatus.total > 0
              ? 'indexing'
              : 'preparing'
      "
      :processed-songs="
        isRebuilding ? rebuildStatus.processedSongs : isIndexing ? indexStatus.processedSongs : enrichStatus.processed
      "
      :total-songs="isRebuilding ? rebuildStatus.totalSongs : isIndexing ? indexStatus.totalSongs : enrichStatus.total"
      :failed-songs="isRebuilding ? rebuildStatus.failedSongs : isIndexing ? indexStatus.failedSongs : 0"
    />

    <div class="relative z-10 flex h-screen">
      <SidebarNav
        :items="visibleSidebarItems"
        :current-view="currentView"
        :collapsed="sidebarCollapsed"
        :brand-slogan="brandSlogan"
        @select="navigateTo"
      />

      <div class="flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--ok-base)]">
        <CustomTitleBar
          class="relative z-20"
          :page-title="pageTitle"
          :sidebar-collapsed="sidebarCollapsed"
          @toggle-sidebar="toggleSidebar"
        />

        <main class="ok-scroll relative min-h-0 flex-1 overflow-y-auto">
          <!-- 顶层页面由 router 切换（ADR-0021）；各 View 的 props/事件按路由 name 从
               useViewBindings 的绑定表取，数据流不变。 -->
          <RouterView v-slot="{ Component }">
            <!-- 顶层视图全部缓存：切页只 deactivate，不重建本地状态（滚动 / 排序 / 筛选 /
                 展开态 / 未保存表单）。浮层、播放队列、底栏在 RouterView 外，不受影响。 -->
            <KeepAlive>
              <component :is="Component" v-bind="viewBindings" />
            </KeepAlive>
          </RouterView>
        </main>

        <!-- Spacer for the fixed bottom player bar (teleported below so it can sit above the overlay) -->
        <div class="h-[84px] flex-shrink-0"></div>

        <audio
          ref="audioPlayer"
          :src="activeAudioUrl"
          class="hidden"
          @timeupdate="handleAudioTimeUpdate"
          @loadedmetadata="handleLoadedMetadata"
          @play="isPlaying = true"
          @playing="handleAudioPlaying"
          @waiting="handleAudioWaiting"
          @canplay="handleAudioCanPlay"
          @pause="handleAudioPause"
          @error="handleAudioError"
          @ended="onAudioEnded"
        />
      </div>
    </div>

    <Teleport to="body">
      <BottomPlayerBar
        :title="playerTitle"
        :artist="playerArtist"
        :cover-url="playerCoverUrl"
        :media-kind="playerMediaKind"
        :current-play-time="playerCurrentTime"
        :current-play-time-label="formatTime(playerCurrentTime)"
        :duration="playerDuration"
        :duration-label="formatTime(playerDuration)"
        :preview-lines="progressPreviewLines"
        :segment-markers="progressSegmentMarkers"
        :can-play-previous="canPlayPrevious"
        :can-play-next="canPlayNext"
        :is-playing="playerIsPlaying"
        :is-loading="playerIsLoading"
        :playback-rate-display="playbackRateDisplay"
        :playback-rate="playbackRate"
        :volume="volume"
        :is-now-playing-open="isNowPlayingOpen"
        :is-queue-tab-active="isQueueTabActive"
        :queue-mode="queueMode"
        @seek="onPlayerSeek"
        @previous="playPrevious"
        @toggle-play="toggleCurrentMedia"
        @next="playNext"
        @playback-rate-input="onPlaybackRateChange"
        @volume-input="onVolumeChange"
        @playback-rate-change="setPlaybackRate"
        @volume-change="setVolume"
        @toggle-now-playing="toggleNowPlaying"
        @open-queue="openQueueTab"
      />
      <PlaybackErrorToast :message="error" @dismiss="error = ''" />
    </Teleport>

    <NowPlayingOverlay
      :visible="isNowPlayingOpen"
      :theme-mode="themeMode"
      :open-animation="nowPlayingOpenAnimation"
      :tokenization-empty-state="tokenizationEmptyState"
      :is-playing="playerIsPlaying"
      v-model:left-tab="nowPlayingLeftTab"
      :now-playing-title="playerTitle"
      :now-playing-artist="playerArtist"
      :media-kind="playerMediaKind"
      :audio-source="playerAudioSource"
      :current-media-is-video="currentMediaIsVideo"
      :video-panel="nowPlayingVideoPanel"
      :playback-queue="playbackQueue"
      :current-queue-index="currentQueueIndex"
      :queue-mode="queueMode"
      :queue-source="queueSource"
      :queue-revision="queueRevision"
      :hit-queue-total-hits="hitQueueTotalHits"
      :hit-queue-has-more="hitQueueHasMore"
      :hit-queue-is-loading="isLoadingNextPage"
      :hit-queue-load-error="hitQueueLoadError"
      :load-more-hits="loadMoreHits"
      :play-queue-entry="playQueueItem"
      :play-queue-song="playQueueSong"
      :open-anki-modal="openAnkiModal"
      :lyric-panel-mode="lyricPanelMode"
      :current-playback-time="currentPlayTime"
      :can-edit-lyrics-timeline="!currentMediaIsVideo"
      :on-lyrics-timeline-saved="onLyricsTimelineSaved"
      :grammar-result="grammarSidecarResult"
      :grammar-is-loading="grammarSidecarIsLoading"
      :grammar-error="grammarSidecarError"
      :is-lyric-timeline-visible="isLyricTimelineVisible"
      :timeline-display-time="timelineDisplayTime"
      :displayed-song-lines="displayedSongLines"
      :is-song-lines-loading="isSongLinesLoading"
      :song-lines-error="songLinesError"
      :on-retry-song-lines="retrySongLines"
      :active-lyric-index="activeLyricIndex"
      :lyric-top-spacer-height="lyricTopSpacerHeight"
      :lyric-bottom-spacer-height="lyricBottomSpacerHeight"
      :lyrics-metadata="lyricsMetadata"
      :is-lyrics-metadata-loading="isLyricsMetadataLoading"
      :lyrics-metadata-error="lyricsMetadataError"
      :furigana-enabled="furiganaEnabled"
      :show-lyric-translation="showLyricTranslation"
      :show-lyric-romaji="showLyricRomaji"
      :playing-song-id="playingSongId"
      :show-paragraph-token-translation="showParagraphTokenTranslation"
      :show-paragraph-token-romaji="showParagraphTokenRomaji"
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
      :line-tokens="lineTokens"
      :is-loading-tokens="isLoadingTokens"
      :tokens-error="tokensError"
      :selected-token="selectedToken"
      :word-detail="wordDetail"
      :is-loading-word-detail="isLoadingWordDetail"
      :is-word-popup-visible="isWordPopupVisible"
      :word-popup-position="wordPopupPosition"
      :can-create-card="canCreateCard"
      :create-card="createCard"
      :is-shadow-playing="isShadowPlaying"
      :shadow-active-key="shadowActiveKey"
      :shadow-pending-key="shadowPendingKey"
      :shadow-playback-time="grammarShadowPlaybackTime"
      :tokenization-pinned-line-time="tokenizationPinnedLineTime"
      :shadow-is-looping="shadowIsLooping"
      :format-time="formatTime"
      :set-lyrics-container-ref="setLyricsContainerRef"
      :set-lyric-line-ref="setLyricLineRef"
      :on-lyrics-scroll="onLyricsScroll"
      :on-lyrics-wheel="onLyricsWheel"
      :on-lyrics-pointer-down="onLyricsPointerDown"
      :on-lyrics-touch-start="onLyricsTouchStart"
      :on-lyric-line-click="seekToLyricTime"
      :get-lyric-line-style="getLyricLineStyle"
      :toggle-lyric-translation="toggleLyricTranslation"
      :toggle-lyric-romaji="toggleLyricRomaji"
      :toggle-furigana="toggleFurigana"
      :toggle-paragraph-token-translation="toggleParagraphTokenTranslation"
      :toggle-paragraph-token-romaji="toggleParagraphTokenRomaji"
      :toggle-metadata-translation="toggleMetadataTranslation"
      :toggle-metadata-romaji="toggleMetadataRomaji"
      :toggle-metadata-timeline="toggleMetadataTimeline"
      :toggle-metadata-tokens="toggleMetadataTokens"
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
      :open-word-popup="openWordPopup"
      :close-word-popup="closeWordPopup"
      :on-word-popup-open="beginWordPopup"
      :on-word-popup-close="endWordPopup"
      :on-word-popup-dismiss="abandonWordPopup"
      @close="closeNowPlaying"
    />

    <!-- Anki Card Dialog -->
    <AnkiCardDialog
      v-if="isAnkiModalOpen && currentAnkiTarget"
      ref="ankiDialogRef"
      :visible="isAnkiModalOpen"
      :base-form="currentAnkiTarget.baseForm"
      :reading="currentAnkiTarget.reading"
      :pronunciation-source="currentAnkiTarget.pronunciationSource"
      :song-id="currentAnkiTarget.songId"
      :hit-time="currentAnkiTarget.hitTime"
      :paragraph-block-id="currentAnkiTarget.paragraphBlockId"
      :pos="currentAnkiTarget.pos"
      :source-title="ankiSourceTitle"
      :anki-connect-url="ankiConnectUrl"
      :anki-deck-name="ankiDeckName"
      :anki-note-type="ankiNoteType"
      :anki-profile="ankiProfileSettings.activeProfile ?? undefined"
      :anki-sync-after-add="ankiProfileSettings.syncAfterAdd"
      :song-volume-gain="isVideoSongId(currentAnkiTarget.songId) ? videoVolume : songVolume"
      :preview-selection="previewAnkiSelection"
      :stop-selection-preview="stopAnkiSelectionPreview"
      :selection-preview-active-key="ankiSelectionPreviewActiveKey"
      :selection-preview-pending-key="ankiSelectionPreviewPendingKey"
      @close="closeAnkiModal"
      @submit="handleAnkiSubmit"
    />

    <Teleport to="body">
      <div
        v-if="timelineEditPromptOpen"
        :data-theme="themeMode"
        class="fixed inset-0 z-[80] grid place-items-center bg-black/45 p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="timeline-edit-guard-title"
      >
        <div
          class="w-full max-w-md rounded-[14px] border border-[var(--ok-border-strong)] bg-[var(--ok-surface-1)] p-5 shadow-2xl"
        >
          <h2 id="timeline-edit-guard-title" class="text-base font-semibold text-[var(--ok-text-primary)]">
            {{
              timelineEditPromptKind === 'temporary-offset'
                ? t('lyrics.timeline.guard.offsetTitle')
                : t('lyrics.timeline.guard.title')
            }}
          </h2>
          <p class="mt-2 text-sm leading-6 text-[var(--ok-text-secondary)]">
            {{
              timelineEditPromptKind === 'temporary-offset'
                ? t('lyrics.timeline.guard.offsetDescription')
                : t('lyrics.timeline.guard.description')
            }}
          </p>
          <p v-if="timelineEditSaveError" class="mt-2 text-sm text-[var(--ok-danger)]" role="alert">
            {{ timelineEditSaveError }}
          </p>
          <div class="mt-5 flex justify-end gap-2">
            <button
              class="cursor-pointer rounded-lg border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-3 py-2 text-sm text-[var(--ok-control-text)] transition hover:bg-[var(--ok-control-hover)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
              @click="timelineEditGuard.cancel"
            >
              {{ t('lyrics.timeline.guard.cancel') }}
            </button>
            <button
              class="cursor-pointer rounded-lg border border-[var(--ok-danger)] bg-transparent px-3 py-2 text-sm text-[var(--ok-danger)] transition hover:bg-[var(--ok-surface-3)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
              @click="timelineEditGuard.discard"
            >
              {{
                timelineEditPromptKind === 'temporary-offset'
                  ? t('lyrics.timeline.guard.offsetDiscard')
                  : t('lyrics.timeline.guard.discard')
              }}
            </button>
            <button
              class="cursor-pointer rounded-lg bg-[var(--ok-brand)] px-3 py-2 text-sm font-semibold text-[var(--ok-brand-foreground)] transition hover:bg-[var(--ok-brand-hover)] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
              :disabled="timelineEditSaving"
              @click="timelineEditGuard.saveAndContinue"
            >
              {{
                timelineEditSaving
                  ? t('lyrics.timeline.guard.saving')
                  : timelineEditPromptKind === 'temporary-offset'
                    ? t('lyrics.timeline.guard.offsetSaveAndContinue')
                    : t('lyrics.timeline.guard.saveAndContinue')
              }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<script lang="ts">
/**
 * App.vue 是组合根。Vue HMR 替换根组件时会重建 setup 状态，但旧根实例的 DOM/副作用
 * 可能残留，开发态会出现“可见 DOM 与当前 App 状态分叉”。根组件更新直接整页刷新，
 * 用一次受控重载换取单实例、单一状态的确定性。
 */
if (import.meta.hot) {
  import.meta.hot.accept(() => {
    window.location.reload();
  });
}
</script>

<script setup lang="ts">
/**
 * App.vue — 组合根（composition root）。
 *
 * 职责只有三件：装配状态所有者（下方各 composable）、把状态接到模板上、挂载期引导。
 * 具体规则都在对应的 composable 里：
 *   - 导航/标题：useAppNavigation         - 外观/背景：useAppearance
 *   - 播放器：useAudioPlayer              - 队列与游标：usePlaybackQueue
 *   - 浮层开关：usePlaybackPanels         - 歌词行/时间轴/分词同步：useSongLyrics / useLyricsTimeline / useTokenizationSync
 *   - 影子单句：useShadowReading          - UI 偏好持久化：useUiPreferences
 *   - 曲库变更后的派生数据刷新：useDerivedDataRefresh（ADR-0018）
 *   - 进入页面的副作用：useViewEntryEffects
 *   - RouterView 的 props/事件投影：useViewBindings（ADR-0021）
 * 这里不再出现业务规则：只剩「谁调用谁」和跨子系统的接线（播放分派、提示 error）。
 *
 * 设计令牌（`--ok-*`）与全局样式仍留在本文件的 <style> 中：DESIGN.md、ADR-0014、
 * styles/globals.css 与 apps/desktop/AGENTS.md 都以它为归属地，不属于本次拆分范围。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { ComponentPublicInstance } from 'vue';
import SidebarNav from './components/navigation/SidebarNav.vue';
import BottomPlayerBar from './components/navigation/BottomPlayerBar.vue';
import PlaybackErrorToast from './components/navigation/PlaybackErrorToast.vue';
import CustomTitleBar from './components/navigation/CustomTitleBar.vue';
import RebuildBanner from './components/navigation/RebuildBanner.vue';
import NowPlayingOverlay from './components/NowPlayingOverlay.vue';
import AnkiCardDialog from './components/anki/AnkiCardDialog.vue';
import { SIDEBAR_COLLAPSE_SHIFT, useAppNavigation } from './composables/useAppNavigation.js';
import { useAppearance } from './composables/useAppearance.js';
import { useAudioPlayer } from './composables/useAudioPlayer.js';
import { useAnki } from './composables/useAnki.js';
import { useAnkiProfileSettings } from './composables/useAnkiProfileSettings.js';
import { useDerivedDataRefresh } from './composables/useDerivedDataRefresh.js';
import { useImport } from './composables/useImport.js';
import { useNeteaseAccount } from './composables/useNeteaseAccount.js';
import { useOnlinePlaylistEntry } from './composables/useOnlinePlaylistEntry.js';
import { useRemotePlaylists } from './composables/useRemotePlaylists.js';
import { useLibraryFolders } from './composables/useLibraryFolders.js';
import { useLyricsDisplay } from './composables/useLyricsDisplay.js';
import { useLyricsMetadata, type LyricsFileMetadata } from './composables/useLyricsMetadata.js';
import { useCorpusRevision } from './composables/useLibraryRevision.js';
import { useTimelineEditGuard } from './composables/useTimelineEditGuard.js';
import { useLyricsTimeline } from './composables/useLyricsTimeline.js';
import { useNowPlaying } from './composables/useNowPlaying.js';
import { usePlaybackPanels } from './composables/usePlaybackPanels.js';
import { usePlaybackInterlude } from './composables/usePlaybackInterlude.js';
import { usePlaybackDisplayProjection } from './composables/usePlaybackDisplayProjection.js';
import { usePlaybackOrchestrator } from './composables/usePlaybackOrchestrator.js';
import { usePlaybackQueue } from './composables/usePlaybackQueue.js';
import { useSearch } from './composables/useSearch.js';
import { useSearchHitContext } from './composables/useSearchHitContext.js';
import { useSettings } from './composables/useSettings.js';
import { useShadowReading } from './composables/useShadowReading.js';
import { useShellResizeEasing } from './composables/useShellResizeEasing.js';
import { useSongList } from './composables/useSongList.js';
import { useSongLyrics } from './composables/useSongLyrics.js';
import { useTokenization } from './composables/useTokenization.js';
import { useTokenizationSync } from './composables/useTokenizationSync.js';
import { resolveTokenizationEmptyState } from './utils/tokenizationEmptyState.js';
import { useTokenizer } from './composables/useTokenizer.js';
import { useTtsPlayer } from './composables/useTtsPlayer.js';
import { useUiPreferences } from './composables/useUiPreferences.js';
import { usePlaybackStatePersistence } from './composables/usePlaybackStatePersistence.js';
import { useGrammarSidecar } from './composables/useGrammarSidecar.js';
import { useVideoPlayer } from './composables/useVideoPlayer.js';
import { useViewBindings } from './composables/useViewBindings.js';
import { useViewEntryEffects } from './composables/useViewEntryEffects.js';
import { useVolumeTrim } from './composables/useVolumeTrim.js';
import { useWebDefaultsGuard } from './composables/useWebDefaultsGuard.js';
import { useWordStats } from './composables/useWordStats.js';
import { buildProgressSegmentMarkers } from './utils/grammarPanel.js';
import { pickNextBrandSlogan, STARTUP_BRAND_SLOGAN, type BrandSlogan } from './utils/brandSlogan.js';
import { formatTime } from './utils/playbackTime.js';
import { getSongAudioUrl } from './utils/audioUrl.js';
import { buildSongCoverVersion } from './utils/coverUrl.js';
import { getSongVideoUrl } from './utils/mediaUrl.js';
import { composeVolume, dbToLinearGain, isTrimTruncated, normalizeVolumeTrimDb } from './utils/volumeTrim.js';
import { isVideoSongId } from '@okashi/core';
import { ANKI_WARNING_WORD_AUDIO_UNAVAILABLE, type AnkiCardPayload } from '@shared/types/anki.js';
import { SEARCH_PAGE_DEFAULT_HITS } from '@shared/types/search.js';
import {
  applyTemporaryOffsetToDisplayLines,
  applyTemporaryOffsetToSegmentMarkers,
  validateTemporaryOffsetSave
} from './utils/temporaryLyricOffset.js';
import { hasTranslation, t, translateErrorCode } from './i18n/index.js';
import { ApiError, apiClient, apiErrorMessage } from './utils/apiClient.js';

// 提示错误：搜索/播放/设置三条链路共用的界面提示位（SearchView 展示）。
const error = ref('');

// ── 1. 状态所有者 ─────────────────────────────────────────────────────────────
// 创建顺序即依赖顺序：先创建的把 ref 交给后创建的（跨模块且「被调用时才生效」的
// 依赖走运行时回调，见下方注释），避免相互 import 的顺序耦合。

const panels = usePlaybackPanels({
  // openNowPlaying 决定左侧默认页签，点击时才读播放器状态。
  // 读的是**统一后的当前媒体**：视频条目也要落「分词」（它同样是"有东西在播"）。
  getPlayingSongId: () => currentMediaSongId.value
});

const nav = useAppNavigation();

const queue = usePlaybackQueue({
  // 统一后的「当前播放命中」：音频优先，视频兜底（ADR-0023/0026 的唯一口径）。
  getPlayingHit: () => currentPlayingHit.value,
  playEntry: (hit) => playbackOrchestrator.playQueueEntry(hit),
  playTrackEntry: (entry, index) => playbackOrchestrator.playTrackQueueEntry(entry, index),
  // 命中队列续页只更新队列；不写 search 状态（搜词页滚动 / 已加载页保持不变）。
  fetchHitPage: async (pager) => {
    const payload = await apiClient.search(pager.word, pager.mode, {
      cursor: pager.nextCursor,
      limit: SEARCH_PAGE_DEFAULT_HITS,
      mediaFilter: pager.mediaFilter
    });
    return { results: payload.results, page: payload.page };
  }
});

// 重建期间禁用搜索（搜索打到半量索引上没有意义）
const isSearchLocked = computed(() => settings.isRebuilding.value);

const search = useSearch({
  isSearchLocked,
  setError: (message) => {
    error.value = message;
  },
  clearError: () => {
    error.value = '';
  },
  persistUiSettings: () => {
    prefs.persistUiSettings();
  }
});

const wordStats = useWordStats();
const tokenizer = useTokenizer();
const isPlaylistViewActive = computed(() => nav.currentView.value === 'playlists');
const isNeteaseAccountSurfaceActive = computed(
  () => nav.currentView.value === 'playlists' || nav.currentView.value === 'settings'
);
// 账号状态是单一 owner：在线歌单页头、设置页与登录弹窗都读这一份，不再各自实例化。
const neteaseAccount = useNeteaseAccount({ isActive: isNeteaseAccountSurfaceActive });
watch(
  isPlaylistViewActive,
  (active) => {
    if (active) {
      void neteaseAccount.refreshStatus({ loadPlaylists: false });
    }
  },
  { immediate: true }
);
// 在线歌单目录（ADR-0042）：选中歌单是路由 query（`nav.currentPlaylistId`），
// 进入视图/切换选中时取数；离开视图不轮询、只保留已取数据。
const remotePlaylists = useRemotePlaylists({
  selectedId: nav.currentPlaylistId,
  isActive: isPlaylistViewActive,
  selectPlaylist: (id) => nav.navigateToPlaylist(id)
});
const onlinePlaylistEntry = useOnlinePlaylistEntry({
  isActive: isPlaylistViewActive,
  account: neteaseAccount,
  refreshPlaylists: remotePlaylists.refresh,
  getPlaylists: () => remotePlaylists.playlists.value,
  selectPlaylist: (id) => nav.navigateToPlaylist(id)
});
watch(
  () => remotePlaylists.playlists.value,
  () => {
    if (isPlaylistViewActive.value) {
      void onlinePlaylistEntry.syncCompletedImportNavigation();
    }
  }
);
// 外部歌单导入：轮询只在停留于在线歌单视图时开启（离开即停、回到且仍在跑则续）。
// 完成通知复用同一条轮询，页面据此刷新列表并选中新歌单。
const importer = useImport({
  isActive: isPlaylistViewActive,
  onOnlineCompleted: (completion) => {
    void onlinePlaylistEntry.completeImport(completion);
  }
});
onlinePlaylistEntry.setManualImporter({
  importError: importer.error,
  isImportRunning: importer.isRunning,
  onlineProgress: importer.onlineProgress,
  importMode: importer.mode,
  url: importer.url,
  previewPlaylist: importer.previewPlaylist,
  startImport: importer.start,
  resetImport: importer.reset,
  resetImportForm: importer.resetForm,
  syncStatusNow: importer.syncStatusNow,
  refreshStatusNow: importer.refreshStatusNow
});
// 歌词显示状态（字号、偏移、右键菜单、翻译/罗马音开关）
const lyricsContainer = ref<HTMLDivElement | null>(null);
const lyrics = useLyricsDisplay();

// 音量补偿（ADR-0040）：设备级**校准**平面（三路 dB 系数、持久化），与底栏主控（会话级、刻意不持久化）分开持有。
// ⚠️ 必须在 `useAudioPlayer` **之前**创建：歌曲路的合成落在 owner 内部（派生值需要主控本身），
// 放在组合根会形成循环依赖；单句播放的影子共享 owner 导出的同一个 `audio.songVolume`。
const volumeTrim = useVolumeTrim();

// 播放器：时间轴与播放器互相依赖（时间轴要 currentPlayTime，播放器要有效歌词时间），
// 故播放器侧用运行时回调取时间轴的偏移换算。
const audio = useAudioPlayer({
  currentQueueIndex: queue.currentQueueIndex,
  songVolumeTrimDb: volumeTrim.songVolumeTrimDb,
  // 闭包在播放时才求值：songLineStore 依赖 audio.playingSongId，必须等播放器构造完成后再装配。
  ensureSongLines: (songId) => songLineStore.ensureSongLines(songId),
  findQueueIndex: queue.findQueueIndex,
  consumePlaybackTargetTrackIndex: queue.consumePlaybackTargetTrackIndex,
  clearPlaybackTargetTrackIndex: queue.clearPlaybackTargetTrackIndex,
  getEffectiveLyricTime: (lineTime) => lyricsTimeline.getEffectiveLyricTime(lineTime),
  onBeforeSwitchSong: () => {
    lyrics.resetTemporaryLyricOffset();
    clearTemporaryOffsetFeedback();
  },
  // 全局播放器的"开始播放"一律先打断影子播放与视频播放器，保证同一时刻只有一路在响
  // （ADR-0026 的矩阵：主 `<audio>` / 影子 / 视频 三路）。
  // 回调在用户交互时才执行 —— shadow / video 在本模块之后创建，
  // 与 `queue.playEntry: (hit) => playQueueEntry(hit)` 同一个模式，无定义顺序问题。
  stopOtherPlayback: () => {
    shadow.stopShadowReading();
    video.pauseVideo();
  },
  setError: (message) => {
    error.value = message;
  },
  clearError: () => {
    error.value = '';
  }
});

const songLineStore = useSongLyrics({ primarySongId: audio.playingSongId });

// 播放上下文的歌词行投影：从按 songId 归属的缓存里取"当前播放歌曲"那一份（ADR-0023）。
// 搜索侧的命中上下文读同一缓存里的另一首歌，两边不共用 ref，因此互不驱动。
const playbackSongLines = computed(() => songLineStore.getSongLines(audio.playingSongId.value));
// 歌词面板的加载 / 失败态：面板只在音频条目下渲染（视频条目的右栏整体替换为视频面板），
// 因此与 `playbackSongLines` 同源，按 `playingSongId` 取。
const isSongLinesLoading = computed(() => songLineStore.isLoadingSongLines(audio.playingSongId.value));
const songLinesError = computed(() => songLineStore.getSongLinesError(audio.playingSongId.value));
const retrySongLines = () => {
  // 失败由面板的空态呈现；这里接住 rejection，避免 unhandled rejection。
  void songLineStore.ensureSongLines(audio.playingSongId.value).catch(() => undefined);
};

const lyricsTimeline = useLyricsTimeline({
  songLines: playbackSongLines,
  currentPlayTime: audio.currentPlayTime,
  temporaryLyricOffset: lyrics.temporaryLyricOffset,
  lyricsContainer
});

// 歌词元信息的按 songId 键共享缓存（ADR-0023）：播放上下文跟随当前播放歌曲自动加载，
// 搜索上下文按需加载命中歌曲的元信息，两者读同一份缓存、各自投影自己那个 songId。
const lyricsMetadataStore = useLyricsMetadata({ primarySongId: audio.playingSongId });
const lyricsMetadata = computed(() => lyricsMetadataStore.getLyricsMetadata(audio.playingSongId.value));
const isLyricsMetadataLoading = computed(() => lyricsMetadataStore.isLoadingLyricsMetadata(audio.playingSongId.value));
const lyricsMetadataError = computed(() => lyricsMetadataStore.getLyricsMetadataError(audio.playingSongId.value));
const timelineEditGuard = useTimelineEditGuard();
const corpusRevision = useCorpusRevision();
const {
  promptKind: timelineEditPromptKind,
  promptOpen: timelineEditPromptOpen,
  isSaving: timelineEditSaving,
  saveError: timelineEditSaveError
} = timelineEditGuard;

const onLyricsTimelineSaved = (metadata: LyricsFileMetadata | null): void => {
  if (metadata) {
    lyricsMetadataStore.applyLyricsMetadata(metadata);
    return;
  }
  void lyricsMetadataStore.refreshLyricsMetadata(audio.playingSongId.value);
};

// 搜索上下文（ADR-0023）：只由"选中的搜索命中"与"当前结果集"驱动，
// 不读 currentPlayTime / playingSongId / activeLyricIndex。
const hitContext = useSearchHitContext({
  results: search.results,
  ensureSongLines: songLineStore.ensureSongLines,
  getSongLines: songLineStore.getSongLines,
  ensureLyricsMetadata: lyricsMetadataStore.ensureLyricsMetadata,
  getLyricsMetadata: lyricsMetadataStore.getLyricsMetadata,
  isLoadingLyricsMetadata: lyricsMetadataStore.isLoadingLyricsMetadata,
  getLyricsMetadataError: lyricsMetadataStore.getLyricsMetadataError,
  setError: (message) => {
    error.value = message;
  }
});

const songLibrary = useSongList();

const songCoverVersionById = computed(() => {
  const versions = new Map<string, string | undefined>();
  for (const song of songLibrary.songs.value) {
    versions.set(song.songId, buildSongCoverVersion(song.modifiedAt, song.fileSize));
  }
  return versions;
});

const nowPlaying = useNowPlaying({
  playingSongId: audio.playingSongId,
  getSongCoverVersion: (songId) => songCoverVersionById.value.get(songId)
});
const appearance = useAppearance();

// 离散尺寸跳变（最大化 / 还原 / 全屏切换）的过渡窗口开关（0.35.0 R3、DESIGN.md §6 例外 4、
// ADR-0036）。它只**订阅**既有的窗口状态事件来开一个类，不参与 `useWindowControls` 的真值收敛；
// 根容器靠这个类决定「此刻是否声明 width/height 过渡」—— 拖拽连续缩放不在窗口内，故天然无过渡。
const { shellEasing } = useShellResizeEasing();

// 网页遗留键与拖放护栏（0.68.1）：Ctrl+A 只在可编辑元素内生效，文件拖放不触发导航。
// 缩放 / F11 / 外部导航在主进程（`windows/mainWindow.ts` 的 applyWebDefaultsPolicy）。
useWebDefaultsGuard();

// 影子播放（歌词面板逐句朗读 / 搜索命中单句试听）都要求先暂停全局播放器。
// 就是 `useAudioPlayer.pauseAudio` 的领域命名（只 `pause()`、不复位世代号，
// `isPlaying` 由模板的 `@pause` 写回）—— 不要再手写一遍 `element.pause()`。
const pauseMainAudio = () => {
  audio.pauseAudio();
};

// 影子起播时也让视频静默（回调在交互时才执行，video 在下面才创建）——
// 三路（主 `<audio>` / 影子 / 视频）的每一格都显式写出来，不靠"顺带覆盖"（ADR-0026）。
const shadow = useShadowReading({
  resolveAudioUrl: getSongAudioUrl,
  // 与主 `<audio>` 共享 owner 导出的**同一个** songVolume（同源同响度）—— 别在这儿再 compose 一次。
  volume: audio.songVolume,
  pauseMainAudio,
  stopOtherPlayback: () => {
    video.pauseVideo();
  }
});

// 视频与朗读两路的 composed 电平 = clamp(底栏主控 × 10^(补偿 dB / 20), 0, 1)。
// 歌曲路不在这儿 —— 它的合成在 `useAudioPlayer` 内部（派生值需要它自己的主控），由 `audio.songVolume`
// 导出，主 `<audio>` 与单句播放的影子共享那**同一个** computed 对象。
// ⚠️ 每个 computed 各只造**一次**：消费者的 volume watcher 在装配时对着当时拿到的 ref 对象注册一次，
// 重造会分裂身份。启动恢复（onMounted 的 restoreUiPreferences）晚于 watcher 注册也自愈 ——
// computed 惰性重算触发 watcher，元素未 attach 时空转，由 attach / loadedmetadata 落点补值（ADR-0031 决策 3）。
const videoVolume = computed(() =>
  composeVolume(audio.volume.value, dbToLinearGain(volumeTrim.videoVolumeTrimDb.value))
);
const ttsVolume = computed(() => composeVolume(audio.volume.value, dbToLinearGain(volumeTrim.ttsVolumeTrimDb.value)));

// 「已到上限」判据：**补偿确实被 1.0 截掉**才提示。不能写成 `laneVolume >= 1` ——
// 主控推满 + 0 dB 时元素也是 1，但那时没有任何东西被截掉，提示会说谎（isTrimTruncated 的用例钉住这条）。
const trimTruncated = {
  song: computed(() => isTrimTruncated(audio.volume.value, volumeTrim.songVolumeTrimDb.value)),
  video: computed(() => isTrimTruncated(audio.volume.value, volumeTrim.videoVolumeTrimDb.value)),
  tts: computed(() => isTrimTruncated(audio.volume.value, volumeTrim.ttsVolumeTrimDb.value))
};

/**
 * 视频播放器（第三路，ADR-0026/0028）。
 *
 * 它的 `stopOtherPlayback` 必须**显式**调满另两路：主 `<audio>`（`pauseMainAudio` —— 这就是
 * 主音频的"被外部暂停"出口：只 `pause()`、不复位世代号，`isPlaying` 由模板的 `@pause` 写），
 * 影子播放器。回调在交互时才执行，故这里引用后创建的常量是安全的。
 *
 * `playbackRate` 传的仍是**音频侧那同一份 ref**（ADR-0031）；`volume` 传的是 composed 值
 * （底栏主控 × 视频补偿，ADR-0040）—— 补偿是持久化的**校准系数**，不是第二份音量状态：
 * 主控仍只有一份、底栏仍是唯一控件，`<video>` 仍是同一份主控扇出的第三个媒体实例。
 */
const video = useVideoPlayer({
  resolveVideoUrl: getSongVideoUrl,
  // composed 电平 = 底栏主控 × 视频补偿（ADR-0040）；只读注入，播放器侧不写回。
  volume: videoVolume,
  playbackRate: audio.playbackRate,
  stopOtherPlayback: () => {
    pauseMainAudio();
    // 互斥的**身份半边**：视频起播时清掉音频侧"当前播放的命中"。
    // 没有这一步，`currentPlayingHit`（音频 ?? 视频）与 `currentMediaIsVideo` 都会停在
    // 上一次音频落点上 —— 底栏标题、进度来源、面板右栏会一起指向一个已经不在播的音频。
    // 只清身份，不动 `audio.playingSongId`（那是"上一次播的歌"，属于音频侧自己的记忆）。
    audio.currentPlayingHit.value = null;
    shadow.stopShadowReading();
  },
  // 局部试听（搜索命中行）只暂停别路、**不清音频身份**：底栏在试听期间仍显示原来的
  // 全局媒体（暂停在原位），试听不是"接管当前媒体"（ADR-0061 决策 1）。
  silenceOtherPlayback: () => {
    pauseMainAudio();
    shadow.stopShadowReading();
  }
});

/**
 * 局部试听的三个结束出口（ADR-0061）：离开搜索页 / 打开全屏面板 / 选中音频命中。
 * 前两个由组合根统一收口 —— 试听会话属于"搜索上下文"，只要这个上下文被盖住或离开
 * 就该让位；不依赖 SearchView 的子组件生命周期（它在 KeepAlive 里，卸载时机不可靠）。
 */
watch(
  () => panels.isNowPlayingOpen.value,
  (open) => {
    if (open) {
      void video.endPreview();
    }
  }
);
watch(
  () => nav.currentView.value,
  (view) => {
    if (view !== 'search') {
      void video.endPreview();
    }
  }
);

// ── 播放上下文的「当前媒体」：音频与视频合并成同一套概念 ────────────────────────
// 队列游标、底栏、全屏面板与分词都不关心媒体类型，只关心"现在是谁在播"。
// 这三条是**唯一**的合并口径，别在组件里再各判一次。

/** 当前播放的命中：音频优先、视频兜底（`usePlaybackQueue.getPlayingHit` 消费它做游标重对齐）。 */
const currentPlayingHit = computed(() => audio.currentPlayingHit.value ?? video.currentVideoHit.value);

/** 当前媒体是不是视频。两条判据同时成立才为真（音频身份为空的那些时刻才轮到视频）。 */
const currentMediaIsVideo = computed(() => !audio.currentPlayingHit.value && !!video.currentVideoSongId.value);

/** 当前媒体的 songId（底栏标题、分词面板、歌词元信息都按它取数）。 */
const currentMediaSongId = computed(() =>
  currentMediaIsVideo.value ? (video.currentVideoSongId.value ?? '') : audio.playingSongId.value
);

// 「撤销本次保存」只属于当前播放歌曲的这次会话；切到别的歌即不再展示，
// 即使随后切回来也不能复活（底层快照仍由下一次保存覆盖）。
watch(currentMediaSongId, (songId) => {
  const undoSongId = timelineEditGuard.undoAvailableSongId.value;
  if (songId && undoSongId && undoSongId !== songId) {
    timelineEditGuard.undoAvailableSongId.value = '';
  }
});

const isSavingTemporaryOffset = ref(false);
const temporaryOffsetSaveError = ref('');
const temporaryOffsetSaveNotice = ref('');

const clearTemporaryOffsetFeedback = (): void => {
  temporaryOffsetSaveError.value = '';
  temporaryOffsetSaveNotice.value = '';
};

const canSaveTemporaryOffset = computed(() => {
  if (currentMediaIsVideo.value) {
    return false;
  }
  const metadata = lyricsMetadata.value;
  return (
    metadata?.editable === true &&
    typeof metadata.sourceFingerprint === 'string' &&
    metadata.entries.some((entry) => (entry.editGroup?.length ?? 0) > 0)
  );
});

const canUndoTemporaryOffsetSave = computed(() => {
  const songId = audio.playingSongId.value;
  return (
    !currentMediaIsVideo.value &&
    canSaveTemporaryOffset.value &&
    Boolean(songId) &&
    timelineEditGuard.undoAvailableSongId.value === songId
  );
});

const saveTemporaryLyricOffset = async (): Promise<boolean> => {
  if (isSavingTemporaryOffset.value) {
    return false;
  }
  const metadata = lyricsMetadata.value;
  const validation = validateTemporaryOffsetSave(metadata, lyrics.temporaryLyricOffset.value);
  if (!validation.ok) {
    if (validation.reason === 'zero') {
      return true;
    }
    const message =
      validation.reason === 'min-limit'
        ? t('lyrics.timeline.errorMinLimit', { seconds: validation.minLimitSeconds ?? '0.000' })
        : validation.reason === 'max-limit'
          ? t('lyrics.timeline.errorMaxLimit')
          : t('lyrics.timeline.errorNoSourceFile');
    temporaryOffsetSaveError.value = message;
    timelineEditGuard.saveError.value = message;
    return false;
  }
  if (!metadata?.sourceFingerprint || !metadata.songId) {
    return false;
  }

  isSavingTemporaryOffset.value = true;
  temporaryOffsetSaveError.value = '';
  temporaryOffsetSaveNotice.value = '';
  try {
    const result = await apiClient.editLyricsTimeline({
      songId: metadata.songId,
      sourceFingerprint: metadata.sourceFingerprint,
      globalDeltaMs: validation.globalDeltaMs
    });
    timelineEditGuard.undoAvailableSongId.value = result.undoAvailable ? result.songId : '';
    songLineStore.shiftCachedSongLines(result.songId, validation.globalDeltaMs / 1000);
    lyrics.resetTemporaryLyricOffset();
    onLyricsTimelineSaved(result.metadata);
    temporaryOffsetSaveNotice.value = t('lyrics.display.temporaryOffsetSavedNotice');
    return true;
  } catch (saveErr) {
    const message = apiErrorMessage(saveErr, t('lyrics.timeline.saveFailedFallback'));
    temporaryOffsetSaveError.value = message;
    timelineEditGuard.saveError.value = message;
    return false;
  } finally {
    isSavingTemporaryOffset.value = false;
  }
};

const undoTemporaryOffsetSave = async (): Promise<void> => {
  const songId = lyricsMetadata.value?.songId;
  if (!songId || isSavingTemporaryOffset.value) {
    return;
  }
  isSavingTemporaryOffset.value = true;
  temporaryOffsetSaveError.value = '';
  try {
    const result = await apiClient.undoLyricsTimeline(songId);
    timelineEditGuard.undoAvailableSongId.value = '';
    onLyricsTimelineSaved(result.metadata);
    temporaryOffsetSaveNotice.value = t('lyrics.display.temporaryOffsetUndoneNotice');
  } catch (undoErr) {
    if (undoErr instanceof ApiError && undoErr.status === 409) {
      timelineEditGuard.undoAvailableSongId.value = '';
    }
    temporaryOffsetSaveError.value = apiErrorMessage(undoErr, t('lyrics.timeline.undoFailedFallback'));
  } finally {
    isSavingTemporaryOffset.value = false;
  }
};

const consumeTemporaryLyricOffsetForEdit = (): number => {
  const offsetMs = Math.round(lyrics.temporaryLyricOffset.value * 1000);
  if (offsetMs !== 0) {
    lyrics.resetTemporaryLyricOffset();
    clearTemporaryOffsetFeedback();
  }
  return offsetMs;
};

watch([canSaveTemporaryOffset, lyrics.temporaryLyricOffset], ([canSave, offsetSec]) => {
  timelineEditGuard.setTemporaryOffsetGuard(
    canSave && offsetSec !== 0
      ? {
          save: saveTemporaryLyricOffset,
          discard: () => {
            lyrics.resetTemporaryLyricOffset();
            clearTemporaryOffsetFeedback();
          }
        }
      : null
  );
});

watch(corpusRevision, () => {
  if (temporaryOffsetSaveNotice.value) {
    temporaryOffsetSaveNotice.value = '';
  }
});

/**
 * 语法 sidecar 只跟随本地音频条目；视频不发起请求（reader 自己也会拒绝，但入口
 * 在 renderer 提前收窄，避免一次无意义的文件 I/O）。缓存按 songId + 曲库版本归属。
 *
 * 为底栏播放进度条提供常驻的段落分点，本地音频在面板关闭时也保持可用；
 * 每次打开全屏学习面板时静默重验外部 JSON，确保外部修改实时生效。
 */
const grammarSidecar = useGrammarSidecar({
  songId: currentMediaSongId,
  disabled: computed(() => currentMediaIsVideo.value)
});
watch(
  () => panels.isNowPlayingOpen.value,
  (open) => {
    if (open && !currentMediaIsVideo.value) {
      void grammarSidecar.refresh();
    }
  }
);
const grammarSidecarResult = grammarSidecar.result;
const grammarSidecarIsLoading = grammarSidecar.isLoading;
const grammarSidecarError = grammarSidecar.error;

/** 当前媒体的播放态（底栏按钮与分词同步都按它判）。 */
const currentMediaIsPlaying = computed(() =>
  currentMediaIsVideo.value ? video.isVideoPlaying.value : audio.isPlaying.value
);

const { isAnkiModalOpen, currentAnkiTarget, openAnkiModal, closeAnkiModal, submitCard: submitAnkiCard } = useAnki();

/**
 * Anki 选段试听复用既有单句播放通道：音频走 shadow、视频走同一 `<video>` 试听会话，
 * 不新增第三个播放器。关闭/切换选择时只停止本次弹窗发起的 key，避免误停别的试听。
 */
const previewAnkiSelection = (startSec: number, endSec: number | null, key: string, songId: string): void => {
  if (isVideoSongId(songId)) {
    if (video.previewActiveKey.value === key && !video.previewIsPlaying.value) {
      void video.endPreview();
      return;
    }
    void video.previewVideoLine(songId, startSec, endSec, key).catch(() => {});
    return;
  }
  shadow.playSingleLine(startSec, endSec, key, songId);
};

const stopAnkiSelectionPreview = (key: string): void => {
  if (!key) return;
  if (video.previewActiveKey.value === key) {
    void video.endPreview();
    return;
  }
  if (shadow.shadowActiveKey.value === key || shadow.shadowPendingKey.value === key) {
    shadow.stopShadowReading();
  }
};

const ankiSelectionPreviewActiveKey = computed(() => {
  const songId = currentAnkiTarget.value?.songId ?? '';
  return isVideoSongId(songId) ? video.previewActiveKey.value : shadow.shadowActiveKey.value;
});

const ankiSelectionPreviewPendingKey = computed(() => {
  const songId = currentAnkiTarget.value?.songId ?? '';
  return isVideoSongId(songId) ? '' : shadow.shadowPendingKey.value;
});

const displayProjection = usePlaybackDisplayProjection({
  audio,
  video,
  nowPlaying,
  lyrics,
  lyricsMetadataStore,
  songLineStore,
  currentMediaIsVideo,
  currentMediaSongId,
  currentQueueEntry: queue.currentEntry,
  currentAnkiTarget,
  formatTime
});
const {
  videoDisplayLines,
  videoActiveLineIndex,
  playerTitle,
  ankiSourceTitle,
  playerArtist,
  playerCoverUrl,
  playerCurrentTime,
  playerDuration,
  playerIsPlaying,
  playerIsLoading,
  playerMediaKind,
  playerAudioSource,
  nowPlayingVideoPanel,
  playbackRateDisplay
} = displayProjection;

/** 当前媒体的展示行：分词面板同步与底栏进度预览共用这一份投影。 */
const currentMediaDisplayLines = computed(() =>
  currentMediaIsVideo.value ? videoDisplayLines.value : lyricsTimeline.displayedSongLines.value
);
const currentMediaSongLinesLoading = computed(() =>
  currentMediaIsVideo.value
    ? songLineStore.isLoadingSongLines(video.currentVideoSongId.value ?? '')
    : isSongLinesLoading.value
);
/** 底栏播放进度条只预读当前媒体的原文，音频存在临时偏移时同步平移预览时间。 */
const progressPreviewLines = computed(() =>
  currentMediaIsVideo.value
    ? currentMediaDisplayLines.value
    : applyTemporaryOffsetToDisplayLines(currentMediaDisplayLines.value, lyrics.temporaryLyricOffset.value)
);
/** 底栏播放进度条分段坐标：仅本地音频且具备 ready 段落解析时有值，存在临时偏移时同步平移。 */
const progressSegmentMarkers = computed(() =>
  currentMediaIsVideo.value
    ? []
    : applyTemporaryOffsetToSegmentMarkers(
        buildProgressSegmentMarkers(grammarSidecarResult.value, lyricsTimeline.displayedSongLines.value),
        lyrics.temporaryLyricOffset.value
      )
);
const currentMediaActiveLineIndex = computed(() =>
  currentMediaIsVideo.value ? videoActiveLineIndex.value : lyricsTimeline.activeLyricIndex.value
);

const tokenizationSync = useTokenizationSync({
  playingSongId: currentMediaSongId,
  isPlaying: currentMediaIsPlaying,
  isNowPlayingOpen: panels.isNowPlayingOpen,
  nowPlayingLeftTab: panels.nowPlayingLeftTab,
  lyricPanelMode: lyrics.lyricPanelMode,
  displayedSongLines: currentMediaDisplayLines,
  shadowPlaybackTime: shadow.shadowPlaybackTime,
  shadowRequestedSegmentStart: shadow.shadowRequestedSegmentStart,
  shadowCurrentSegmentStart: shadow.shadowCurrentSegmentStart,
  temporaryLyricOffset: lyrics.temporaryLyricOffset
});
const tokenizationEmptyState = computed(() =>
  resolveTokenizationEmptyState({
    hasPlayingSong: Boolean(currentMediaSongId.value),
    isLyricsLoading: currentMediaSongLinesLoading.value,
    hasLyrics: currentMediaDisplayLines.value.length > 0,
    hasCurrentLine: tokenizationSync.forcedLineTime.value !== null || currentMediaActiveLineIndex.value >= 0
  })
);
/** 模板只自动解包顶层 ref；嵌套在 composable 返回对象里的 ref 必须提到顶层。 */
const tokenizationPinnedLineTime = tokenizationSync.metadataPinnedTokenLineTime;

/**
 * 释义暂停（ADR-0034）的三路接线。
 *
 * 作用范围是「**此刻正在响的那一路**」而不是白名单：三路互斥保证至多一路在响，而
 * `openNowPlaying` 只置标志、**不停影子播放**，所以「搜索页点单句试听 → 开面板 → 点词卡」
 * 时在响的是影子一，且它正通过 `forcedLineTime` 驱动着分词面板的当前行 —— 写死
 * 「audio + video」会漏掉它。
 *
 * ⚠️ 各 lane 的 `pause` / `resume` 必须成对取自同一路：`pauseAudio` ↔ `resumeAudio`
 * 这类配对**刻意不复用 `toggleXxx`** —— 恢复不是"切换"，不该有把在播的按停这一半。
 * 视频那条用既有的 `pauseVideo`（自述"只暂停、保留目标与身份、不解除句尾边界"），
 * 恢复走新增的 `resumeVideo`（同样不解除边界，也不打断别路）。
 */
const interlude = usePlaybackInterlude({
  lanes: [
    {
      id: 'audio',
      isSounding: () => audio.isPlaying.value,
      pause: audio.pauseAudio,
      resume: () => void audio.resumeAudio()
    },
    {
      id: 'shadow',
      isSounding: () => shadow.isShadowPlaying.value && !shadow.isShadowPaused.value,
      pause: shadow.pauseShadowReading,
      resume: shadow.resumeShadowReading
    },
    {
      id: 'video',
      isSounding: () => video.isVideoPlaying.value,
      pause: video.pauseVideo,
      resume: video.resumeVideo
    }
  ]
});

/**
 * 词卡的释义暂停回调（ADR-0034）——**同一条插曲**的四个出口，owner 固定 `'popup'`。
 *
 * 提成稳定回调是因为它有两个消费面：`useTokenization` 里的词卡实例，以及两个视图里
 * 「歌词元信息」面板自建的那个实例。各自内联一遍 `interlude.xxxInterlude('popup')`
 * 会变成两套暂停接线，而这本来就是同一个暂停。
 */
const beginWordPopup = () => interlude.beginInterlude('popup');
const endWordPopup = () => interlude.endInterlude('popup');
const abandonWordPopup = () => interlude.abandonInterlude('popup');

const tokenization = useTokenization({
  playingSongId: currentMediaSongId,
  activeLyricIndex: currentMediaActiveLineIndex,
  displayedSongLines: currentMediaDisplayLines,
  forcedLineTime: tokenizationSync.forcedLineTime,
  isTokenizationPanelVisible: tokenizationSync.isTokenizationPanelVisible,
  // 释义暂停（ADR-0034）：点词卡弹出释义弹窗时暂停「此刻正在响的那一路」，用户关闭弹窗后
  // **只恢复它**。两条内部关闭路径（切歌 / 面板不可见）走 onDismissWordPopup —— 播放上下文
  // 已经变了，必须放弃恢复而不是把新播放打断，只注销 popup 这条持有。
  // 三个回调都带 owner（ADR-0037）：弹窗与 TTS 朗读可嵌套持有同一次暂停，
  // 收尾各注销各的，全部松手才恢复 —— 不需要也不允许再靠「先问 TTS 是否在响」的守卫。
  onOpenWordPopup: beginWordPopup,
  onCloseWordPopup: endWordPopup,
  onDismissWordPopup: abandonWordPopup,
  // 词卡「制卡」：先收词卡（dismiss，不恢复播放）再开 Anki 弹窗，由 popup 内部保证顺序。
  onCreateCard: (target) => openAnkiModal(target)
});

/**
 * TTS 朗读（单词 / 整句）—— ADR-0034 插曲机制的**第二个触发源**（消费者，不是第五条 lane）。
 *
 * 装配只做三件事：
 *  1. 音量注入 composed 值 = 底栏主控 × 朗读补偿（ADR-0040）—— 主控仍只有一份（`useAudioPlayer.volume`），
 *     补偿是持久化的校准系数，TTS 不自持第二份音量状态；
 *  2. 插曲回调接入同一个 `usePlaybackInterlude` 实例（ADR-0034 已知债 4：多触发源必须复用
 *     同一实例，否则两条插曲互相覆盖记录）——起播前 begin、播完/停止/失败 end、上下文消失 abandon；
 *  3. 「上下文收走」的出口：弹窗路径（切歌 / 面板不可见 → dismiss）已由上面 useTokenization
 *     的三个回调覆盖，这里补的是**整句朗读**所在的上下文 —— 切歌与分词面板不可见
 *     （关面板 / 切左栏页签）时停掉朗读且**不恢复**（abandon 语义，与 ADR-0034 路径 3/4/5 对齐）。
 *     `tts.abandon()` 在没有朗读在进行时是无操作，不会替弹窗那条插曲收尾。
 */
const tts = useTtsPlayer({
  // composed 电平 = 底栏主控 × 朗读补偿（ADR-0040）；只读注入，播放器侧不写回。
  volume: ttsVolume,
  beginInterlude: () => interlude.beginInterlude('tts'),
  endInterlude: () => interlude.endInterlude('tts'),
  abandonInterlude: () => interlude.abandonInterlude('tts')
});

watch(currentMediaSongId, () => {
  tts.abandon();
});

watch(tokenizationSync.isTokenizationPanelVisible, (visible, wasVisible) => {
  if (wasVisible && !visible) {
    tts.abandon();
  }
});

const settings = useSettings({
  setError: (message) => {
    error.value = message;
  },
  clearError: () => {
    error.value = '';
  },
  persistUiSettings: () => {
    prefs.persistUiSettings();
  }
});

// 默认隐藏「在线歌单」侧栏入口（ADR-0080）：开启设置开关后显示；关闭时离开该视图。
const visibleSidebarItems = computed(() =>
  settings.showOnlinePlaylists.value ? nav.sidebarItems : nav.sidebarItems.filter((item) => item.id !== 'playlists')
);
watch(
  [settings.isBackendSettingsLoaded, settings.showOnlinePlaylists, nav.currentView],
  ([loaded, visible, view]) => {
    if (loaded && !visible && view === 'playlists') {
      nav.navigateTo('search');
    }
  },
  { immediate: true }
);

const folderTree = useLibraryFolders({
  songs: songLibrary.songs,
  roots: songLibrary.roots,
  requestedId: nav.currentFolderId
});

watch(songLibrary.songs, (songs) => {
  queue.syncTrackMetadata(songs);
});

// UI 偏好的持久化适配层（localStorage 单键）。必须在它接管的 ref 全部创建之后。
const prefs = useUiPreferences({
  searchHistoryLimit: search.searchHistoryLimit,
  recordNoResultSearchHistory: search.recordNoResultSearchHistory,
  clampSearchHistoryLimit: search.clampSearchHistoryLimit,
  themeMode: appearance.themeMode,
  nowPlayingOpenAnimation: appearance.nowPlayingOpenAnimation,
  furiganaEnabled: lyrics.furiganaEnabled,
  showLyricTranslation: lyrics.showLyricTranslation,
  showLyricRomaji: lyrics.showLyricRomaji,
  showSubtitleTranslation: lyrics.showSubtitleTranslation,
  showParagraphTokenTranslation: lyrics.showParagraphTokenTranslation,
  showParagraphTokenRomaji: lyrics.showParagraphTokenRomaji,
  lyricPanelMode: lyrics.lyricPanelMode,
  showMetadataTranslation: lyrics.showMetadataTranslation,
  showMetadataRomaji: lyrics.showMetadataRomaji,
  showMetadataTimeline: lyrics.showMetadataTimeline,
  songVolumeTrimDb: volumeTrim.songVolumeTrimDb,
  videoVolumeTrimDb: volumeTrim.videoVolumeTrimDb,
  ttsVolumeTrimDb: volumeTrim.ttsVolumeTrimDb,
  // normalizer 直接取 utils 的导出纯函数（刻意不经 composable 闭包转交：写入侧 setter 与恢复侧共用同一份）。
  normalizeVolumeTrimDb,
  settingsAudioDirs: settings.settingsAudioDirs,
  settingsLyricsDirs: settings.settingsLyricsDirs,
  settingsSubtitleDirs: settings.settingsSubtitleDirs,
  ankiConnectUrl: settings.ankiConnectUrl,
  ankiDeckName: settings.ankiDeckName,
  ankiNoteType: settings.ankiNoteType
});

// 播放状态持久化（当前媒体 / 进度 / 播放队列 / 输出设置，ADR-0088）。
const playbackPersistence = usePlaybackStatePersistence({
  audio,
  video,
  queue,
  currentMediaIsVideo
});

// Anki profile：设置页编辑、制卡弹窗读取同一个全局生效 profile；内置卡组只是可选项。
const ankiProfileSettings = useAnkiProfileSettings({
  connectUrl: settings.ankiConnectUrl,
  deckName: settings.ankiDeckName,
  noteType: settings.ankiNoteType,
  persist: prefs.persistUiSettings
});
watch(isAnkiModalOpen, (open) => {
  if (open) void ankiProfileSettings.loadBuiltinProfiles().catch(() => {});
});

const derived = useDerivedDataRefresh({
  currentView: nav.currentView,
  isRebuilding: settings.isRebuilding,
  playbackQueue: queue.playbackQueue,
  wordStatsScope: wordStats.scope,
  wordStatsLanguage: wordStats.language,
  wordStatsPosFilter: wordStats.posFilter,
  wordStatsSort: wordStats.sort,
  wordStatsInitial: wordStats.initial,
  wordStatsSingleOnly: wordStats.singleOnly,
  currentMediaSongId,
  loadWordStats: wordStats.loadStats,
  loadMoreWordStats: wordStats.loadMore,
  invalidatePlaylistWordStatsCache: wordStats.invalidatePlaylistCache,
  invalidateMediaWordStatsCache: wordStats.invalidateMediaCache,
  refreshSongs: songLibrary.refreshSongs,
  invalidateNowPlayingMetadata: nowPlaying.invalidateMetadata,
  refreshSearchAfterRemoteDelete: search.refreshAfterRemoteDelete
});

useViewEntryEffects({
  currentView: nav.currentView,
  loadTokenizerPreviewOptions: tokenizer.loadPreviewOptions,
  enterWordStatsView: derived.enterWordStatsView
});

// ── 2. 跨子系统接线与视图回调 ─────────────────────────────────────────────────
const playbackOrchestrator = usePlaybackOrchestrator({
  audio,
  video,
  shadow,
  queue,
  panels,
  search,
  hitContext,
  currentMediaIsVideo,
  currentMediaSongId,
  getTemporaryLyricOffset: () => lyrics.temporaryLyricOffset.value,
  onBeforeSwitchToVideo: () => {
    lyrics.resetTemporaryLyricOffset();
    clearTemporaryOffsetFeedback();
  },
  setError: (message) => {
    error.value = message;
  }
});

const {
  playResult,
  playSongById,
  playTrackQueue,
  playNext,
  playPrevious,
  onAudioEnded,
  playSongFromSearchResults,
  playQueueSong,
  playHitLineSingle,
  loopHitLineSingle,
  playHitLines,
  loopHitLines,
  selectSearchHit,
  playSearchHitGlobally,
  seekToLyricTime,
  toggleCurrentMedia,
  onPlayerSeek,
  playSingleLine,
  loopSingleLine,
  playMultipleSegments,
  loopMultipleSegments
} = playbackOrchestrator;

const onSelectStatWord = (word: string) => {
  void search.runSearchFromHistory(word);
  nav.navigateTo('search');
};

const onUpdateSearchHistoryLimit = (value: number) => {
  search.searchHistoryLimit.value = value;
};

const toggleSidebar = () => {
  nav.sidebarCollapsed.value = !nav.sidebarCollapsed.value;
};

// 模板 ref 适配：子组件把元素或组件实例回传过来，这里收敛为具体 DOM 类型
const setLyricsContainerRef = (element: Element | ComponentPublicInstance | null) => {
  lyricsContainer.value = element instanceof HTMLDivElement ? element : null;
};

// ── 3. Anki 提交反馈（弹窗内部状态 + 提交结果）────────────────────────────────
const ankiDialogRef = ref<InstanceType<typeof AnkiCardDialog> | null>(null);

const handleAnkiSubmit = async (payload: AnkiCardPayload) => {
  const target = currentAnkiTarget.value;
  const result = await submitAnkiCard(payload);
  if (currentAnkiTarget.value !== target) return;
  const translatedMessage =
    result.status === 'error'
      ? (translateErrorCode(result.code, result.params) ?? result.message)
      : result.code && hasTranslation(`backend.ankiResult.${result.code}`)
        ? t(`backend.ankiResult.${result.code}`, result.params ?? {})
        : result.message;

  const warnings = (result.warnings ?? []).map((warning) => translateErrorCode(warning) ?? warning);
  if (result.status === 'error') {
    ankiDialogRef.value?.setFeedback('error', translatedMessage, warnings);
  } else if (result.status === 'skipped') {
    // 通用 profile 的 skip 策略：没有写入任何东西，不能按成功自动关窗。
    ankiDialogRef.value?.setFeedback('error', translatedMessage, warnings);
  } else {
    // 服务端文案已带实际使用的笔记类型（自动发现的模型名对用户可见）；
    // warnings（目标词未命中 / 新词无释义）排在主文案下面，不另开面板。
    ankiDialogRef.value?.setFeedback('success', `✓ ${translatedMessage}`, warnings);
    setTimeout(
      () => {
        if (currentAnkiTarget.value === target) closeAnkiModal();
      },
      result.warnings?.includes(ANKI_WARNING_WORD_AUDIO_UNAVAILABLE) ? 4_500 : 1_800
    );
  }
};

// ── 4. 模板绑定 ───────────────────────────────────────────────────────────────
// 模板只解包「顶层 ref」：嵌在对象里的 ref 必须提到顶层，否则传下去的是 Ref 对象本身。
const { sidebarCollapsed, currentView, pageTitle, navigateTo } = nav;
const brandSlogan = ref<BrandSlogan>(STARTUP_BRAND_SLOGAN);
let sloganRotateTimer: number | null = null;
let pendingSloganRotation = false;

const commitPendingSloganRotation = () => {
  if (sloganRotateTimer !== null) {
    window.clearTimeout(sloganRotateTimer);
    sloganRotateTimer = null;
  }
  if (!pendingSloganRotation) {
    return;
  }
  pendingSloganRotation = false;
  brandSlogan.value = pickNextBrandSlogan(brandSlogan.value);
};

watch(
  brandSlogan,
  (next) => {
    document.title = `SakuraUta - ${next.slogan}`;
  },
  { immediate: true }
);

watch(sidebarCollapsed, (collapsed, prevCollapsed) => {
  if (collapsed && prevCollapsed === false) {
    pendingSloganRotation = true;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      commitPendingSloganRotation();
    } else {
      if (sloganRotateTimer !== null) {
        window.clearTimeout(sloganRotateTimer);
      }
      sloganRotateTimer = window.setTimeout(commitPendingSloganRotation, 220);
    }
  } else if (!collapsed && pendingSloganRotation) {
    commitPendingSloganRotation();
  }
});
const { themeMode, nowPlayingOpenAnimation } = appearance;
const { isNowPlayingOpen, nowPlayingLeftTab, toggleNowPlaying, closeNowPlaying, openQueueTab } = panels;
// 底栏队列按钮的高亮：面板打开且左栏停在「播放队列」。按钮只做导航（openQueueTab），不是开关。
const isQueueTabActive = computed(() => isNowPlayingOpen.value && nowPlayingLeftTab.value === 'queue');
// 标题栏/底栏的展示名不再直接取 `nowPlaying` 的三个投影 —— 它们只认音频。
// 统一后的口径见 §2.5 的 playerTitle / playerArtist / playerCoverUrl。
const {
  audioPlayer,
  playingSongId,
  activeAudioUrl,
  currentPlayTime,
  isPlaying,
  volume,
  playbackRate,
  onVolumeChange,
  onPlaybackRateChange,
  setVolume,
  setPlaybackRate,
  handleAudioTimeUpdate,
  handleLoadedMetadata,
  handleAudioWaiting,
  handleAudioPlaying,
  handleAudioCanPlay,
  handleAudioPause,
  handleAudioError
} = audio;
const {
  playbackQueue,
  currentQueueIndex,
  queueMode,
  queueSource,
  queueRevision,
  hitQueueTotalHits,
  hitQueueHasMore,
  hitQueueLoadError,
  isLoadingNextPage,
  loadMoreHits,
  canPlayPrevious,
  canPlayNext,
  playQueueItem
} = queue;
const {
  furiganaEnabled,
  showLyricTranslation,
  showLyricRomaji,
  showParagraphTokenTranslation,
  showParagraphTokenRomaji,
  lyricPanelMode,
  showMetadataTranslation,
  showMetadataRomaji,
  showMetadataTimeline,
  showMetadataTokens,
  temporaryLyricOffset,
  getLyricLineStyle,
  toggleLyricTranslation,
  toggleLyricRomaji,
  toggleFurigana,
  toggleParagraphTokenTranslation,
  toggleParagraphTokenRomaji,
  toggleMetadataTranslation,
  toggleMetadataRomaji,
  toggleMetadataTimeline,
  toggleMetadataTokens,
  adjustTemporaryLyricOffset,
  setTemporaryLyricOffset,
  resetTemporaryLyricOffset
} = lyrics;
const {
  isLyricTimelineVisible,
  timelineDisplayTime,
  displayedSongLines,
  activeLyricIndex,
  lyricTopSpacerHeight,
  lyricBottomSpacerHeight,
  setLyricLineRef,
  onLyricsScroll,
  onLyricsWheel,
  onLyricsPointerDown,
  onLyricsTouchStart
} = lyricsTimeline;
const {
  lineTokens,
  isLoadingTokens,
  tokensError,
  selectedToken,
  wordDetail,
  isLoadingWordDetail,
  isWordPopupVisible,
  wordPopupPosition,
  canCreateCard,
  openWordPopup,
  closeWordPopup,
  createCard
} = tokenization;
const { isShadowPlaying, shadowActiveKey, shadowPendingKey, shadowPlaybackTime, shadowIsLooping, stopShadowReading } =
  shadow;
const grammarShadowPlaybackTime = computed(() => {
  const time = shadowPlaybackTime.value;
  if (time === null || currentMediaIsVideo.value) {
    return time;
  }
  const offset = temporaryLyricOffset.value;
  return offset === 0 ? time : Math.max(0, time - offset);
});
const {
  isRebuilding,
  isIndexing,
  showEnrichBanner,
  rebuildStatus,
  indexStatus,
  enrichStatus,
  ankiConnectUrl,
  ankiDeckName,
  ankiNoteType
} = settings;
const { songVolume } = audio;

// ── 5. RouterView 绑定表（ADR-0021）───────────────────────────────────────────
const viewBindings = useViewBindings({
  nav,
  appearance,
  search,
  songLibrary,
  folders: folderTree,
  importer,
  playlists: remotePlaylists,
  onlinePlaylistEntry,
  account: neteaseAccount,
  wordStats,
  tokenizer,
  settings,
  ankiProfileSettings,
  lyrics,
  hitContext,
  video,
  linePlayback: {
    activeKey: shadow.shadowActiveKey,
    isPlaying: shadow.isShadowPlaying,
    isLooping: shadow.shadowIsLooping
  },
  audio,
  volumeTrim,
  trimTruncated,
  derived,
  shell: {
    error,
    isSearchLocked,
    currentMediaTitle: computed(() => (currentMediaSongId.value ? playerTitle.value : '')),
    formatTime,
    persistUiSettings: prefs.persistUiSettings,
    playResult,
    playSongById,
    playTrackQueue,
    playSongFromSearchResults,
    playQueueSong,
    selectSearchHit,
    playSearchHitGlobally,
    playHitLineSingle,
    loopHitLineSingle,
    playHitLines,
    loopHitLines,
    stopShadowReading,
    seekToLyricTime,
    onSelectStatWord,
    onUpdateSearchHistoryLimit,
    openAnkiModal,
    onWordPopupOpen: beginWordPopup,
    onWordPopupClose: endWordPopup,
    onWordPopupDismiss: abandonWordPopup
  }
});

// ── 6. 挂载引导 ───────────────────────────────────────────────────────────────
const handleTimelineEditBeforeUnload = (event: BeforeUnloadEvent): void => {
  playbackPersistence.flushPlaybackState();
  if (!timelineEditGuard.isDirty.value) {
    return;
  }
  event.preventDefault();
  event.returnValue = '';
};

const handlePlaybackStatePageHide = (): void => {
  playbackPersistence.flushPlaybackState();
};

onMounted(() => {
  window.addEventListener('beforeunload', handleTimelineEditBeforeUnload);
  window.addEventListener('pagehide', handlePlaybackStatePageHide);
  // 启动恢复顺序固定：UI 偏好（含 searchHistoryLimit）→ 播放状态（含输出设置与队列）→ 搜索历史 → 后端设置
  // （后端返回的库路径可能覆盖本地缓存的那份）。
  prefs.restoreUiPreferences();
  playbackPersistence.restorePlaybackState();
  try {
    search.loadSearchHistoryFromStorage();
  } catch {
    search.searchHistory.value = [];
  } finally {
    settings.loadBackendSettings();
  }
});

onBeforeUnmount(() => {
  if (sloganRotateTimer !== null) {
    window.clearTimeout(sloganRotateTimer);
    sloganRotateTimer = null;
  }
  playbackPersistence.flushPlaybackState();
  window.removeEventListener('beforeunload', handleTimelineEditBeforeUnload);
  window.removeEventListener('pagehide', handlePlaybackStatePageHide);
});
</script>

<style>
body {
  margin: 0;
  overflow: hidden;
  background: var(--ok-base);
}

/* 全局兜底焦点环：品牌 2px + offset 1px（DESIGN.md §7）。
   必须放在 base 层：Tailwind v4 的 utilities 在更高层，`outline-none` / `outline-hidden`
   与组件自带的 ring 才能覆盖它。无层样式会压过 utilities，导致输入框「边框 + 焦点环」
   双层高亮（搜词框实测两条粉边）。 */
@layer base {
  :where(
    button:focus-visible,
    a:focus-visible,
    input:focus-visible,
    select:focus-visible,
    textarea:focus-visible,
    [tabindex]:focus-visible
  ) {
    outline: 2px solid var(--ok-brand);
    outline-offset: 1px;
  }
}

.okashi-theme,
:root {
  /* ── Core tokens — ADR-0014 / DESIGN.md ── */
  --ok-base: #111113;
  --ok-surface-1: #18181b;
  --ok-surface-2: #202024;
  --ok-surface-3: #27272a;
  --ok-surface-active: #303035;
  --ok-divider: #212124;
  --ok-border: #27272a;
  --ok-border-strong: #3f3f46;
  --ok-border-emphasis: #52525b;
  --ok-text-primary: #f4f4f5;
  --ok-text-secondary: #a1a1aa;
  --ok-text-muted: #8f8f98;
  --ok-text-disabled: #52525b;
  --ok-brand: #ed2d7a;
  --ok-brand-hover: #f04e8f;
  --ok-brand-active: #d01e67;
  --ok-brand-text: #f06a9c;
  --ok-brand-subtle: rgba(237, 45, 122, 0.12);
  --ok-brand-muted: rgba(237, 45, 122, 0.45);
  /* 当前播放曲目行的实心混色：暗色可用较强洗层；亮色下面单独降到不伤正文对比度的强度。 */
  --ok-current-track-bg: color-mix(in srgb, var(--ok-brand) 22%, var(--ok-surface-1));
  --ok-current-track-bg-hover: color-mix(in srgb, var(--ok-brand) 26%, var(--ok-surface-1));
  --ok-brand-foreground: #ffffff;
  --ok-danger: #e5484d;
  --ok-danger-strong: #dc2626;
  --ok-overlay: rgba(0, 0, 0, 0.5);
  /* 顶边进度条在 hover/拖动时的品牌柔光；置为 transparent 即可整套退回「无发光」契约 */
  --ok-progress-halo: rgba(237, 45, 122, 0.34);
  /* 滚动条槽宽：`ok-scroll` 的 stable both-edges 与滚动容器外的表头补偿共用。 */
  --ok-scrollbar-size: 10px;

  /* ── Motion tokens ── */
  --ok-motion-quick: 120ms;
  --ok-motion-base: 200ms;
  --ok-motion-slow: 320ms;
  --ok-ease: cubic-bezier(0.32, 0.72, 0, 1);

  /* ── Compat aliases: reference core tokens, consumed by not-yet-migrated components ── */
  --ok-chip-hover: rgba(244, 244, 245, 0.06);
  --ok-chip-active-bg: var(--ok-brand-subtle);
  --ok-chip-active-border: color-mix(in srgb, var(--ok-brand-text) 58%, transparent);
  --ok-control-bg: rgba(244, 244, 245, 0.06);
  --ok-control-hover: rgba(244, 244, 245, 0.11);
  --ok-control-border: var(--ok-border);
  --ok-control-text: var(--ok-text-primary);
  --ok-token-reading: var(--ok-brand-text);
  --ok-token-romaji: var(--ok-text-secondary);
  /* ── 词性语义色板（5 色相 + 中性，暗色）──
     只挂在词性标签 / 徽标上（冗余编码：标签文字始终保留）；不是品牌强调色，
     不铺到词形、行背景或边框。供 renderer/utils/tokenDisplay.ts 的
     POS_CATEGORY_*_CLASS 以 arbitrary value 消费，不注册到 globals.css 的
     @theme inline（避免 --color-* 与 Tailwind 内置档位撞名，见 0.33.4）。 */
  --ok-pos-noun: #56b4e9;
  --ok-pos-verb: #ff8a65;
  --ok-pos-adjective: #4fd1a5;
  --ok-pos-modifier: #e39ad0;
  --ok-pos-function: #f5c04a;
  --ok-pos-other: #9a9aa3;
  --ok-pos-solid-fg: #111113;
  --ok-scrollbar-thumb: rgba(161, 161, 170, 0.3);
  --ok-scrollbar-thumb-hover: rgba(161, 161, 170, 0.48);
  --ok-scrollbar-track: rgba(244, 244, 245, 0.05);
}

.okashi-theme[data-theme='light'],
html[data-theme='light'] {
  --ok-base: #fafafa;
  --ok-surface-1: #ffffff;
  --ok-surface-2: #f4f4f5;
  --ok-surface-3: #e4e4e7;
  --ok-surface-active: #d4d4d8;
  --ok-divider: #ececef;
  --ok-border: #e4e4e7;
  --ok-border-strong: #d4d4d8;
  --ok-border-emphasis: #a1a1aa;
  --ok-text-primary: #18181b;
  --ok-text-secondary: #52525b;
  --ok-text-muted: #6b6b73;
  --ok-text-disabled: #a1a1aa;
  --ok-brand: #ed2d7a;
  --ok-brand-hover: #d92068;
  --ok-brand-active: #c21a5d;
  --ok-brand-text: #c71e60;
  --ok-brand-subtle: rgba(237, 45, 122, 0.08);
  --ok-brand-muted: rgba(237, 45, 122, 0.45);
  /* 亮色模式：过深的品牌混色会把 brand-text / muted 正文压到 4.5:1 以下。 */
  --ok-current-track-bg: color-mix(in srgb, var(--ok-brand) 10%, var(--ok-surface-1));
  --ok-current-track-bg-hover: color-mix(in srgb, var(--ok-brand) 14%, var(--ok-surface-1));
  --ok-brand-foreground: #ffffff;
  --ok-danger: #d03b3b;
  --ok-danger-strong: #dc2626;
  --ok-overlay: rgba(255, 255, 255, 0.4);
  --ok-progress-halo: rgba(237, 45, 122, 0.28);

  /* ── 词性语义色板（5 色相 + 中性，亮色）── 与暗色同一套语义，只调明度保 ≥4.5:1 */
  --ok-pos-noun: #00629b;
  --ok-pos-verb: #b33f00;
  --ok-pos-adjective: #006b4f;
  --ok-pos-modifier: #8e3a6d;
  --ok-pos-function: #8a5a00;
  --ok-pos-other: #5f5f69;
  --ok-pos-solid-fg: #ffffff;

  --ok-chip-hover: rgba(24, 24, 27, 0.05);
  --ok-control-bg: rgba(24, 24, 27, 0.04);
  --ok-control-hover: rgba(24, 24, 27, 0.08);
  --ok-scrollbar-thumb: rgba(24, 24, 27, 0.22);
  --ok-scrollbar-thumb-hover: rgba(24, 24, 27, 0.36);
  --ok-scrollbar-track: rgba(24, 24, 27, 0.05);
}

@media (prefers-reduced-motion: reduce) {
  .okashi-theme,
  :root {
    --ok-motion-quick: 0.01ms;
    --ok-motion-base: 0.01ms;
    --ok-motion-slow: 0.01ms;
  }
}

/* 例外 4（DESIGN.md §6）：窗口的【离散】尺寸跳变（最大化 / 还原 / 全屏切换）在根容器上缓动。
   只在过渡窗口内挂类 ⇒ 拖拽连续缩放这条路径【天然】没有过渡声明（内容始终与光标同帧）。
   走 token ⇒ prefers-reduced-motion 下自动归零。类由 useShellResizeEasing 挂 / 摘。 */
.ok-shell-easing {
  transition:
    width var(--ok-motion-base) var(--ok-ease),
    height var(--ok-motion-base) var(--ok-ease);
}

.ok-scroll {
  scrollbar-gutter: stable both-edges;
  scrollbar-width: thin;
  scrollbar-color: var(--ok-scrollbar-thumb) var(--ok-scrollbar-track);
}

.ok-scroll::-webkit-scrollbar {
  width: var(--ok-scrollbar-size);
  height: var(--ok-scrollbar-size);
}

.ok-scroll::-webkit-scrollbar-track {
  background: var(--ok-scrollbar-track);
  border-radius: 999px;
}

.ok-scroll::-webkit-scrollbar-thumb {
  background: var(--ok-scrollbar-thumb);
  border-radius: 999px;
  border: 2px solid transparent;
  background-clip: content-box;
  transition:
    background-color 180ms ease-out,
    box-shadow 180ms ease-out;
}

.ok-scroll::-webkit-scrollbar-thumb:hover {
  background: var(--ok-scrollbar-thumb-hover);
  border-radius: 999px;
  border: 2px solid transparent;
  background-clip: content-box;
  box-shadow: 0 0 0 1px color-mix(in oklab, var(--ok-scrollbar-thumb-hover), transparent 58%);
}

.furigana-line ruby {
  ruby-position: over;
}

.furigana-line rt {
  font-size: 0.45em;
  color: var(--ok-token-reading);
  user-select: none;
  opacity: 1;
  transform: translateY(0);
  transition:
    opacity var(--ok-motion-base) var(--ok-ease),
    transform var(--ok-motion-base) var(--ok-ease),
    font-size var(--ok-motion-base) var(--ok-ease);
}

.furigana-line.is-furigana-hidden rt {
  opacity: 0;
  transform: translateY(0.35em);
  font-size: 0;
  pointer-events: none;
}

@media (prefers-reduced-motion: reduce) {
  .furigana-line rt {
    transition: none;
  }
}
</style>
