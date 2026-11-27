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
      v-if="isRebuilding"
      :message="rebuildStatus.message"
      :processed-songs="rebuildStatus.processedSongs"
      :total-songs="rebuildStatus.totalSongs"
      :failed-songs="rebuildStatus.failedSongs"
    />

    <div class="relative z-10 flex h-screen">
      <SidebarNav
        :items="sidebarItems"
        :current-view="currentView"
        :collapsed="sidebarCollapsed"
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
          @pause="isPlaying = false"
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
        :playback-rate-display="playbackRateDisplay"
        :playback-rate="playbackRate"
        :volume="volume"
        :is-now-playing-open="isNowPlayingOpen"
        :is-queue-tab-active="isQueueTabActive"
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
    </Teleport>

    <PlaybackErrorToast :message="error" @dismiss="error = ''" />

    <NowPlayingOverlay
      :visible="isNowPlayingOpen"
      :theme-mode="themeMode"
      :has-playing-song="!!currentMediaSongId"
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
      :active-lyric-index="activeLyricIndex"
      :lyric-top-spacer-height="lyricTopSpacerHeight"
      :lyric-bottom-spacer-height="lyricBottomSpacerHeight"
      :lyrics-metadata="lyricsMetadata"
      :is-lyrics-metadata-loading="isLyricsMetadataLoading"
      :lyrics-metadata-error="lyricsMetadataError"
      :furigana-enabled="furiganaEnabled"
      :show-lyric-translation="showLyricTranslation"
      :show-lyric-romaji="showLyricRomaji"
      :show-token-sentence-box="showTokenSentenceBox"
      :show-metadata-translation="showMetadataTranslation"
      :show-metadata-romaji="showMetadataRomaji"
      :show-metadata-timeline="showMetadataTimeline"
      :show-metadata-tokens="showMetadataTokens"
      :is-lyrics-context-menu-visible="isLyricsContextMenuVisible"
      :lyrics-context-menu-position="lyricsContextMenuPosition"
      :lyric-font-size="lyricFontSize"
      :lyric-click-offset-display="lyricClickOffsetDisplay"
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
      :shadow-playback-time="shadowPlaybackTime"
      :tokenization-pinned-line-time="tokenizationPinnedLineTime"
      :shadow-is-looping="shadowIsLooping"
      :format-time="formatTime"
      :set-lyrics-container-ref="setLyricsContainerRef"
      :set-lyrics-context-menu-ref="setLyricsContextMenuRef"
      :set-lyric-line-ref="setLyricLineRef"
      :on-lyrics-scroll="onLyricsScroll"
      :on-lyrics-wheel="onLyricsWheel"
      :on-lyrics-pointer-down="onLyricsPointerDown"
      :on-lyrics-touch-start="onLyricsTouchStart"
      :open-lyrics-context-menu="openLyricsContextMenu"
      :on-lyric-line-click="seekToLyricTime"
      :get-lyric-line-style="getLyricLineStyle"
      :toggle-lyric-translation="toggleLyricTranslation"
      :toggle-lyric-romaji="toggleLyricRomaji"
      :toggle-token-sentence-box="toggleTokenSentenceBox"
      :toggle-metadata-translation="toggleMetadataTranslation"
      :toggle-metadata-romaji="toggleMetadataRomaji"
      :toggle-metadata-timeline="toggleMetadataTimeline"
      :toggle-metadata-tokens="toggleMetadataTokens"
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
      :song-id="currentAnkiTarget.songId"
      :hit-time="currentAnkiTarget.hitTime"
      :pos="currentAnkiTarget.pos"
      :source-title="ankiSourceTitle"
      :anki-connect-url="ankiConnectUrl"
      :anki-deck-name="ankiDeckName"
      :anki-note-type="ankiNoteType"
      :anki-profile="ankiProfileSettings.activeProfile"
      :anki-sync-after-add="ankiProfileSettings.syncAfterAdd"
      :song-volume-gain="songVolume"
      @close="closeAnkiModal"
      @submit="handleAnkiSubmit"
    />

    <div
      v-if="timelineEditPromptOpen"
      class="fixed inset-0 z-[80] grid place-items-center bg-black/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="timeline-edit-guard-title"
    >
      <div
        class="w-full max-w-md rounded-[14px] border border-[var(--ok-border-strong)] bg-[var(--ok-surface-1)] p-5 shadow-2xl"
      >
        <h2 id="timeline-edit-guard-title" class="text-base font-semibold text-[var(--ok-text-primary)]">
          歌词时间轴有未保存修改
        </h2>
        <p class="mt-2 text-sm leading-6 text-[var(--ok-text-secondary)]">
          离开当前播放或面板前，请选择保存、放弃或取消。
        </p>
        <p v-if="timelineEditSaveError" class="mt-2 text-sm text-[var(--ok-danger)]" role="alert">
          {{ timelineEditSaveError }}
        </p>
        <div class="mt-5 flex justify-end gap-2">
          <button
            class="cursor-pointer rounded-lg border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-3 py-2 text-sm text-[var(--ok-control-text)] transition hover:bg-[var(--ok-control-hover)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
            @click="timelineEditGuard.cancel"
          >
            取消
          </button>
          <button
            class="cursor-pointer rounded-lg border border-[var(--ok-danger)] bg-transparent px-3 py-2 text-sm text-[var(--ok-danger)] transition hover:bg-[var(--ok-surface-3)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
            @click="timelineEditGuard.discard"
          >
            放弃修改
          </button>
          <button
            class="cursor-pointer rounded-lg bg-[var(--ok-brand)] px-3 py-2 text-sm font-semibold text-[var(--ok-brand-foreground)] transition hover:bg-[var(--ok-brand-hover)] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
            :disabled="timelineEditSaving"
            @click="timelineEditGuard.saveAndContinue"
          >
            {{ timelineEditSaving ? '保存中…' : '保存并继续' }}
          </button>
        </div>
      </div>
    </div>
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
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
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
import { useTimelineEditGuard } from './composables/useTimelineEditGuard.js';
import { useLyricsTimeline } from './composables/useLyricsTimeline.js';
import { useNowPlaying } from './composables/useNowPlaying.js';
import { usePlaybackPanels } from './composables/usePlaybackPanels.js';
import { usePlaybackInterlude } from './composables/usePlaybackInterlude.js';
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
import { useTokenizer } from './composables/useTokenizer.js';
import { useTtsPlayer } from './composables/useTtsPlayer.js';
import { useUiPreferences } from './composables/useUiPreferences.js';
import { useGrammarSidecar } from './composables/useGrammarSidecar.js';
import { useVideoPlayer } from './composables/useVideoPlayer.js';
import { useViewBindings } from './composables/useViewBindings.js';
import { useViewEntryEffects } from './composables/useViewEntryEffects.js';
import { useVolumeTrim } from './composables/useVolumeTrim.js';
import { useWebDefaultsGuard } from './composables/useWebDefaultsGuard.js';
import { useWordStats } from './composables/useWordStats.js';
import { buildProgressSegmentMarkers } from './utils/grammarPanel.js';
import { formatTime } from './utils/playbackTime.js';
import { getSongAudioUrl } from './utils/audioUrl.js';
import { getSongVideoUrl } from './utils/mediaUrl.js';
import { buildDisplayLyricLines } from './utils/lyricLines.js';
import { parseVideoSongIdFallback } from './utils/songId.js';
import { composeVolume, dbToLinearGain, isTrimTruncated, normalizeVolumeTrimDb } from './utils/volumeTrim.js';
import type { MediaKind } from '@okashi/core';
import type { AnkiCardPayload } from '@shared/types/anki.js';
import type { SearchHitItem } from '@shared/types/search.js';
import { SEARCH_PAGE_DEFAULT_HITS } from '@shared/types/search.js';
import type { PlayTrackQueuePayload, TrackQueueEntry } from '@shared/types/playbackQueue.js';
import type { MediaBadgeKind, VideoPanelBinding } from './types/ui.js';
import { apiClient } from './utils/apiClient.js';
import {
  isCurrentPlaybackTarget,
  searchQueueSource,
  shouldAutoAdvanceTrackQueue,
  unplayableTrackMessage
} from './utils/playbackQueue.js';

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
  // ⚠️ 视频起播时会清掉音频侧的身份，所以两者不会同时为真（见 currentMediaIsVideo）。
  getPlayingHit: () => currentPlayingHit.value,
  playEntry: (hit) => playQueueEntry(hit),
  playTrackEntry: (entry, index) => playTrackQueueEntry(entry, index),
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
// 账号状态是单一 owner：页头与弹窗都读这一份，不再各自实例化。
const neteaseAccount = useNeteaseAccount({ isActive: isPlaylistViewActive });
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
const lyrics = useLyricsDisplay({ lyricsContainer });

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
    lyrics.lyricClickOffset.value = 0;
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

const lyricsTimeline = useLyricsTimeline({
  songLines: playbackSongLines,
  currentPlayTime: audio.currentPlayTime,
  lyricClickOffset: lyrics.lyricClickOffset,
  lyricsContainer,
  closeLyricsContextMenu: () => {
    lyrics.closeLyricsContextMenu();
  },
  isAdjustingLyricLayout: lyrics.isAdjustingLyricLayout
});

// 歌词元信息的按 songId 键共享缓存（ADR-0023）：播放上下文跟随当前播放歌曲自动加载，
// 搜索上下文按需加载命中歌曲的元信息，两者读同一份缓存、各自投影自己那个 songId。
const lyricsMetadataStore = useLyricsMetadata({ primarySongId: audio.playingSongId });
const lyricsMetadata = computed(() => lyricsMetadataStore.getLyricsMetadata(audio.playingSongId.value));
const isLyricsMetadataLoading = computed(() => lyricsMetadataStore.isLoadingLyricsMetadata(audio.playingSongId.value));
const lyricsMetadataError = computed(() => lyricsMetadataStore.getLyricsMetadataError(audio.playingSongId.value));
const timelineEditGuard = useTimelineEditGuard();
const {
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

const nowPlaying = useNowPlaying({ playingSongId: audio.playingSongId });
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

// ── 视频条目的字幕数据（与音频同一套共享缓存，不新建数据源）─────────────────────
// `/api/lyrics-metadata` 对视频条目返回同一个 `LyricsFileMetadata` 形状（C1 的字幕分支）；
// `useLyricsMetadata` 的 primarySongId 仍然只跟音频，视频条目的元信息在这里按需补取。
watch(
  () => video.currentVideoSongId.value,
  (songId) => {
    if (songId) {
      void lyricsMetadataStore.ensureLyricsMetadata(songId);
    }
  },
  { immediate: true }
);

// 视频条目的歌词行（`song_lyrics` 里就有，分词面板要用它）。
watch(
  () => video.currentVideoSongId.value,
  (songId) => {
    if (songId) {
      void songLineStore.ensureSongLines(songId);
    }
  },
  { immediate: true }
);

const videoLyricsMetadata = computed(() => {
  const songId = video.currentVideoSongId.value;
  return songId ? lyricsMetadataStore.getLyricsMetadata(songId) : null;
});
const isVideoLyricsMetadataLoading = computed(() => {
  const songId = video.currentVideoSongId.value;
  return songId ? lyricsMetadataStore.isLoadingLyricsMetadata(songId) : false;
});
const videoLyricsMetadataError = computed(() => {
  const songId = video.currentVideoSongId.value;
  return songId ? lyricsMetadataStore.getLyricsMetadataError(songId) : '';
});

/** 视频条目的展示行（与音频同一构造口径），供分词面板同步与底栏进度预览用。 */
const videoDisplayLines = computed(() =>
  buildDisplayLyricLines(songLineStore.getSongLines(video.currentVideoSongId.value ?? ''))
);

/** 视频条目的当前行下标：「最后一个 `time ≤ 当前播放时间`」——全应用同一规则。 */
const videoActiveLineIndex = computed(() => {
  const lines = videoDisplayLines.value;
  if (lines.length === 0) {
    return -1;
  }
  let index = -1;
  for (let cursor = 0; cursor < lines.length; cursor += 1) {
    if (lines[cursor].time <= video.videoCurrentTime.value) {
      index = cursor;
    } else {
      break;
    }
  }
  return index >= 0 ? index : 0;
});

/** 当前媒体的展示行：分词面板同步与底栏进度预览共用这一份投影。 */
const currentMediaDisplayLines = computed(() =>
  currentMediaIsVideo.value ? videoDisplayLines.value : lyricsTimeline.displayedSongLines.value
);
/** 底栏播放进度条只预读当前媒体的原文，不跟随面板开关或附加文本偏好。 */
const progressPreviewLines = computed(() => currentMediaDisplayLines.value);
/** 底栏播放进度条分段坐标：仅本地音频且具备 ready 段落解析时有值。 */
const progressSegmentMarkers = computed(() =>
  currentMediaIsVideo.value
    ? []
    : buildProgressSegmentMarkers(grammarSidecarResult.value, lyricsTimeline.displayedSongLines.value)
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
  shadowCurrentSegmentStart: shadow.shadowCurrentSegmentStart
});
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

const { isAnkiModalOpen, currentAnkiTarget, openAnkiModal, closeAnkiModal, submitCard: submitAnkiCard } = useAnki();

const songLibrary = useSongList();

// 曲库目录树（文件夹视图的派生）：只吃 `songLibrary` 的同一份全量数据与路由 query 里的
// 选中目录，不自己取数 —— 切目录因此不产生新请求（AC4），曲库刷新时随 `songs` 自动重建。
const folderTree = useLibraryFolders({
  songs: songLibrary.songs,
  roots: songLibrary.roots,
  requestedId: nav.currentFolderId
});

// UI 偏好的持久化适配层（localStorage 单键）。必须在它接管的 ref 全部创建之后。
const prefs = useUiPreferences({
  searchHistoryLimit: search.searchHistoryLimit,
  recordNoResultSearchHistory: search.recordNoResultSearchHistory,
  clampSearchHistoryLimit: search.clampSearchHistoryLimit,
  themeMode: appearance.themeMode,
  furiganaEnabled: lyrics.furiganaEnabled,
  showLyricTranslation: lyrics.showLyricTranslation,
  showLyricRomaji: lyrics.showLyricRomaji,
  showSubtitleTranslation: lyrics.showSubtitleTranslation,
  showTokenSentenceBox: lyrics.showTokenSentenceBox,
  lyricPanelMode: lyrics.lyricPanelMode,
  showMetadataTranslation: lyrics.showMetadataTranslation,
  showMetadataRomaji: lyrics.showMetadataRomaji,
  showMetadataTimeline: lyrics.showMetadataTimeline,
  lyricFontSize: lyrics.lyricFontSize,
  lyricClickOffset: lyrics.lyricClickOffset,
  normalizeLyricFontSize: lyrics.normalizeLyricFontSize,
  normalizeLyricClickOffset: lyrics.normalizeLyricClickOffset,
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

// Anki profile：设置页编辑、制卡弹窗读取同一个全局生效 profile；内置卡组只是可选项。
const ankiProfileSettings = useAnkiProfileSettings({
  connectUrl: settings.ankiConnectUrl,
  deckName: settings.ankiDeckName,
  noteType: settings.ankiNoteType,
  persist: prefs.persistUiSettings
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
  refreshSearchAfterRemoteDelete: search.refreshAfterRemoteDelete
});

useViewEntryEffects({
  currentView: nav.currentView,
  loadTokenizerPreviewOptions: tokenizer.loadPreviewOptions,
  enterWordStatsView: derived.enterWordStatsView
});

// ── 2. 跨子系统接线与视图回调 ─────────────────────────────────────────────────

/**
 * 播放一条命中（组合根的统一入口）。
 *
 * 乐观写入「当前播放命中 + 队列游标」与失败回滚都在 `useAudioPlayer.playResult` 里，
 * 组合根这一层只做分派 —— 别把播放状态管理搬到这里。
 */
const playResult = async (hit: SearchHitItem) => {
  await audio.playResult(hit);
};

/**
 * 把音频播放请求指向曲目快照里的准确下标。
 *
 * `playResult` 只拿得到 songId，同曲重复出现时无法区分；先登记意图下标，
 * 乐观写入仍由 `useAudioPlayer` 完成（这里不写游标，否则失败回滚基准会错）。
 */
const playTrackById = async (songId: string, index: number) => {
  queue.setPlaybackTargetTrackIndex(index);
  await playSongById(songId);
};

/** 曲目队列条目（含不可取源条目）的唯一播放入口。 */
const playTrackQueueEntry = async (entry: TrackQueueEntry, index: number) => {
  if (!entry.playable) {
    error.value = unplayableTrackMessage(entry);
    return;
  }
  if (
    isCurrentPlaybackTarget({
      targetSongId: entry.songId,
      currentSongId: currentMediaSongId.value,
      targetQueueIndex: index,
      currentQueueIndex: queue.currentQueueIndex.value
    })
  ) {
    toggleCurrentMedia();
    return;
  }
  await playTrackById(entry.songId, index);
};

/**
 * 列表点击 → 装载曲目队列并立即播放目标曲。
 *
 * 前置可播检查失败时保留队列、不调用播放器、不动游标，并写显式错误；
 * 这是「停在该曲、不静默跳过」的入口半边，播放器内部取源失败仍走既有回滚。
 */
const playTrackQueue = async (payload: PlayTrackQueuePayload) => {
  if (
    isCurrentPlaybackTarget({
      targetSongId: payload.targetSongId,
      currentSongId: currentMediaSongId.value
    })
  ) {
    toggleCurrentMedia();
    return;
  }
  queue.replaceFromTracks(payload.entries, payload.source);
  const index =
    payload.targetIndex !== undefined &&
    payload.targetIndex >= 0 &&
    payload.targetIndex < payload.entries.length &&
    payload.entries[payload.targetIndex]?.songId === payload.targetSongId
      ? payload.targetIndex
      : payload.entries.findIndex((entry) => entry.songId === payload.targetSongId);
  if (index < 0) {
    return;
  }
  const entry = payload.entries[index];
  if (!entry) {
    return;
  }
  if (!entry.playable) {
    error.value = unplayableTrackMessage(entry);
    return;
  }
  await playTrackById(entry.songId, index);
};

/**
 * 入队播放某个队列条目的**唯一分派点**（design §3.2）。
 *
 * 音频与视频的落点纪律不同，所以分派必须在一处，不能靠"两个播放器各自兜底"：
 * - **音频**：`audio.playResult` 自带乐观写入（第一个 `await` 之前就写 `currentPlayingHit`
 *   与队列游标），这里**不要**再写一次游标 —— 重复写会与失败回滚口径分叉。
 * - **视频**：`video.playVideoLine` 只写自己的身份，游标归队列所有 → 必须显式 `setCursorToHit`。
 *
 * 视频的画面宿主是全应用唯一的 `<video>`（ADR-0061）：起播本身不依赖宿主挂载，
 * 但"入队播放"的产品语义是进入全屏学习面板，所以这里仍然先打开面板并等一拍，
 * 让面板的舞台插槽接棒后再起播（视觉上不会先闪一帧搜索页的小窗）。
 */
const playQueueEntry = async (hit: SearchHitItem) => {
  if (hit.mediaKind !== 'video') {
    await playResult(hit);
    return;
  }

  queue.setCursorToHit(hit);
  const openedHere = !panels.isNowPlayingOpen.value;
  if (openedHere) {
    panels.openNowPlaying();
  }
  // 等 Vue 把面板右栏的 `<video>` 挂出来（模板 ref 回调完成 owner 注册）再起播，
  // 否则播放会打在正在卸载的旧宿主元素上。
  await nextTick();
  await video.playVideoLine(hit.songId, hit.time);
  if (openedHere) {
    // 视频身份是 `playVideoLine` 的乐观写入，晚于第一次开面板 —— 左栏默认落点用的是
    // "当前媒体"，所以这里在身份就位后重算一次（与音频侧"进面板第一眼是分词"同一口径）。
    // ⚠️ 只在**本次开的面板**上重算：否则按「下一条」走到视频会把用户手里选好的页签抢走。
    panels.openNowPlaying();
  }
};

/**
 * 上一条 / 下一条。
 *
 * 从 `useAudioPlayer` 上移到组合根（design §3.2）：它们必须按媒体类型分派 ——
 * 队列里可能有视频条目，直接交给 `<audio>` 必然错。顺手补上 `canPlayNext` /
 * `canPlayPrevious` 守卫（ADR-0026 记录的遗留：原来只判下标、不判边界）。
 */
const playNext = async () => {
  if (!queue.canPlayNext.value) {
    return;
  }
  const nextIndex = queue.currentQueueIndex.value + 1;
  let target = queue.playbackQueue.value[nextIndex];
  if (!target) {
    if (!queue.canLoadMoreHits.value) {
      return;
    }
    try {
      const newIndex = await queue.loadNextHitPage();
      if (newIndex === null) {
        return;
      }
      target = queue.playbackQueue.value[newIndex];
    } catch (loadError) {
      error.value = `加载下一页失败: ${loadError instanceof Error ? loadError.message : '未知错误'}`;
      return;
    }
  }
  if (!target) {
    return;
  }
  if (target.mode === 'tracks') {
    await playTrackQueueEntry(target, nextIndex);
    return;
  }
  await playQueueEntry(target);
};

const playPrevious = async () => {
  if (!queue.canPlayPrevious.value) {
    return;
  }
  const previousIndex = queue.currentQueueIndex.value - 1;
  const target = queue.playbackQueue.value[previousIndex];
  if (!target) {
    return;
  }
  if (target.mode === 'tracks') {
    await playTrackQueueEntry(target, previousIndex);
    return;
  }
  await playQueueEntry(target);
};

/**
 * 主 `<audio>` 自然结束的唯一自动推进收口。
 *
 * 只在曲目队列、且刚结束的媒体仍是当前队列项、且后面还有项时推进一次；
 * 命中队列保持「播完不前进」，最后一首停住，迟到事件因身份不匹配直接返回。
 */
const onAudioEnded = async () => {
  const audioElement = audio.audioPlayer.value;
  const currentEntry = queue.currentEntry.value;
  // `playingSongId` 是请求即前进的乐观身份；要挡掉“换源后迟到的旧 ended”，
  // 还必须确认元素当前载入的源就是队列当前项。新源尚未 load 完成时，currentSrc 仍指向旧曲，
  // 这种事件会被这里挡掉；真正自然播完时两者一致。
  if (!audioElement || !currentEntry || audioElement.currentSrc !== getSongAudioUrl(currentEntry.songId)) {
    return;
  }
  if (
    !shouldAutoAdvanceTrackQueue({
      mode: queue.queueMode.value,
      currentIndex: queue.currentQueueIndex.value,
      queueLength: queue.playbackQueue.value.length,
      currentEntrySongId: currentEntry.songId,
      endedSongId: audio.playingSongId.value
    })
  ) {
    return;
  }
  await playNext();
};

const playSongById = async (songId: string) => {
  await playResult({ songId, time: 0, rawText: '', mediaKind: 'audio', tokens: [] });
};

// ── 歌级播放（从 0 秒整曲）───────────────────────────────────────────────────
//
// 两个入口都是"从这首歌的开头播"，区别只在于**队列要不要顺带装载**：
//   · 搜索页的卡片 ▶：这次搜索还没装载过队列，顺带装载（保持"面板里展示的队列 = 当前这首歌所属的结果集"）；
//   · 面板队列里的卡片 ▶：队列已经在位，只播放。
// 两者都**不选中命中、不打开全屏面板** —— 那是「入队播放」按钮的职责（ADR-0023/0025）。
// 「整曲播放没有命中句身份」这件事由 `queue.alignCursorToSongStart` 兜住（否则游标会被写成 -1，
// 高亮消失、底部条上一条/下一条双双变灰）。

/** 搜索结果卡片上的 ▶：装载该次搜索的播放队列 → 游标落到该歌首条命中 → 从 0 秒播放整曲。 */
const playSongFromSearchResults = async (songId: string, mediaKind: MediaKind = 'audio') => {
  queue.replaceFromResults(
    search.results.value,
    searchQueueSource(search.queryMeta.value?.word ?? search.searchQuery.value, search.mediaFilter.value),
    search.pagerSnapshot()
  );
  // ⚠️ 游标要在播放之前落：整曲播放（time = 0）不是队列项，`playResult` 的乐观写入会因
  // `findQueueIndex` 失配而跳过，落点只能由这里给。
  queue.alignCursorToSongStart(songId);
  if (mediaKind === 'video') {
    // 视频条目不能交给 `<audio>`（.mkv 会 404）：▶ 对视频 = 从 0 秒起播，
    // 画面宿主是搜索页右栏（视频条目一旦被选中就会挂出视频面板）。
    await video.playVideoLine(songId, 0);
    return;
  }
  await playSongById(songId);
};

/** 播放队列卡片上的 ▶：队列已在位，游标落到该歌首条命中 → 从 0 秒播放整曲。 */
const playQueueSong = async (songId: string) => {
  queue.alignCursorToSongStart(songId);
  const entry = queue.currentEntry.value;
  if (!entry) {
    return;
  }
  if (entry.mode === 'tracks') {
    await playTrackById(entry.songId, queue.currentQueueIndex.value);
    return;
  }
  if (entry.mediaKind === 'video') {
    queue.setCursorToHit(entry);
    await video.playVideoLine(songId, 0);
    return;
  }
  await playSongById(songId);
};

// ── 搜索上下文 ↔ 播放上下文：只有两条受控交叉边（ADR-0023）─────────────────────

/** 试听命中窗口里的某一行（含命中行自身）。**不触碰任何全局播放状态。** */
const playHitLine = (time: number) => {
  const target = hitContext.buildPreviewTarget(time);
  if (!target) {
    return;
  }
  shadow.playSingleLine(target.start, target.end, target.key, target.songId);
};

// 搜索页内嵌的歌词元信息面板：单句播放的目标恒为"选中命中所在的歌曲"。
// 组件 prop 签名不含 songId（与全屏面板同一套契约），所以按当前命中歌曲注入 ——
// 这样同一个面板组件在两处分别是"当前播放歌曲"与"选中命中歌曲"，不需要第二套 UI。
// 裸播放函数在 §4 解构；这里都是调用时才求值，无定义顺序问题。
const hitSongId = () => hitContext.selectedHit.value?.songId ?? '';

const playHitLineSingle = (startSec: number, endSec: number | null, key: string) =>
  playSingleLineInSong(startSec, endSec, key, hitSongId());

const loopHitLineSingle = (startSec: number, endSec: number | null, key: string) =>
  loopSingleLineInSong(startSec, endSec, key, hitSongId());

const playHitLines = (segments: { start: number; end: number | null }[], key: string) =>
  playMultipleSegmentsInSong(segments, key, hitSongId());

const loopHitLines = (segments: { start: number; end: number | null }[], key: string) =>
  loopMultipleSegmentsInSong(segments, key, hitSongId());

/**
 * 点搜索命中 = 选中命中 + 「试听」这一句。
 *
 * 音频与视频**是同一条语义**（ADR-0032 取代了 0.29.0 的"视频继续往下播"）：
 * 两者都是"只播这一句、播完自停"，且都**不写全局播放身份**：
 * - 音频 = 影子播放（独立 `<audio>` + `timeupdate` 越界自停）；
 * - 视频 = 视频播放器的 `previewVideoLine`（同一个 `<video>` + 句尾边界自停）。
 *   试听会话与全局视频分开持有身份（ADR-0061）：底栏不会因为点了一句视频命中
 *   就切换成这个视频；若它恰好在播另一条视频，则挂起在原位。
 *
 * 结束点的口径两者共用 `hitContext.buildPreviewTarget`：优先用**字幕自带的结束时间**，
 * 没有才退到"下一行 − 0.2s"，再没有才由播放侧兜底 —— 见 `utils/lyricLines.ts`。
 *
 * 两条路径都不写 playingSongId / currentQueueIndex / activeAudioUrl，不改全局音频源，
 * 不写全局播放状态，也不打开全屏面板 —— 打开面板是「入队播放」的职责。
 */
let hitSelectionToken = 0;

const selectSearchHit = async (hit: SearchHitItem & { songId: string }) => {
  const token = (hitSelectionToken += 1);
  await hitContext.selectHit(hit);

  // 选中要等两份数据（元信息 + 展示行）就绪，期间用户可能又点了别的命中。
  // 过期的这次必须放弃试听，否则它会用**新命中**的歌曲去放**旧命中**那一句的时间。
  if (token !== hitSelectionToken) {
    return;
  }

  if (hit.mediaKind === 'video') {
    // 队列游标不在这里动 —— 单句试听不是"入队播放"。
    const target = hitContext.buildPreviewTarget(hit.time);
    if (!target) {
      return;
    }
    await video.previewVideoLine(target.songId, target.start, target.end, target.key);
    return;
  }

  // 选中的是音频命中：上一段视频试听属于旧上下文，先结束它（恢复挂起的全局视频，保持暂停）。
  void video.endPreview();
  playHitLine(hit.time);
};

/**
 * 命中 → 全局播放（唯一显式入口；**界面文案是「入队播放」**，见 ADR-0032）。
 *
 * 装载队列（该次搜索的全部命中）→ 队列游标落在该命中 → 定位到该句时间并播放 →
 * 打开全屏学习面板。媒体分派全在 `playQueueEntry` 里：视频分支会先把面板打开、
 * 等右栏的视频宿主挂出来再起播（组合根只负责"走统一入口"）。
 */
const playSearchHitGlobally = async (hit: SearchHitItem & { songId: string }) => {
  void hitContext.selectHit(hit);
  queue.replaceFromResults(
    search.results.value,
    searchQueueSource(search.queryMeta.value?.word ?? search.searchQuery.value, search.mediaFilter.value),
    search.pagerSnapshot()
  );
  await playQueueEntry({ ...hit });
  panels.openNowPlaying();
};

const seekToLyricTime = (time: number) => {
  void audio.onLyricLineClick(time);
};

const onSelectStatWord = (word: string) => {
  void search.runSearchFromHistory(word);
  nav.navigateTo('search');
};

const onUpdateSearchHistoryLimit = (value: number) => {
  search.searchHistoryLimit.value = value;
};

// ── 2.5 播放上下文的展示投影（底栏播放条 / 全屏面板标题栏）──────────────────────
//
// 视频条目的展示身份只从共享投影派生：完整 basename、无歌手。
// 音频侧维持原样：元数据仍来自 /api/song-metadata，失败才回落 `artist - title`。
const videoDisplayIdentity = computed(() => {
  const songId = video.currentVideoSongId.value;
  return songId ? parseVideoSongIdFallback(songId) : null;
});

const playerTitle = computed(() =>
  currentMediaIsVideo.value ? videoDisplayIdentity.value?.title || '未开始播放' : nowPlaying.nowPlayingTitle.value
);

/** 制卡 `{source}` 只认当前播放媒体：词卡来自其它歌曲时留空，避免写入错误来源。 */
const ankiSourceTitle = computed(() =>
  currentAnkiTarget.value && currentAnkiTarget.value.songId === currentMediaSongId.value ? playerTitle.value : ''
);

const playerArtist = computed(() =>
  currentMediaIsVideo.value ? (videoDisplayIdentity.value?.artist ?? '') : nowPlaying.nowPlayingArtist.value
);

// 视频本期不抽帧（父设计 Out），拿 `/api/cover-file` 只会得到 404 → 回落"无封面"占位。
const playerCoverUrl = computed(() => (currentMediaIsVideo.value ? undefined : nowPlaying.currentCoverUrl.value));

const playerCurrentTime = computed(() =>
  currentMediaIsVideo.value ? video.videoCurrentTime.value : audio.currentPlayTime.value
);
const playerDuration = computed(() => (currentMediaIsVideo.value ? video.videoDuration.value : audio.duration.value));
const playerIsPlaying = computed(() =>
  currentMediaIsVideo.value ? video.isVideoPlaying.value : audio.isPlaying.value
);

/** 当前媒体的类型：底栏用于无封面图标与标题截断，全屏标题栏用于徽标；未播媒体时为 null。 */
const playerMediaKind = computed<MediaBadgeKind>(() =>
  currentMediaSongId.value ? (currentMediaIsVideo.value ? 'video' : 'audio') : null
);

const playerAudioSource = computed(() =>
  currentMediaSongId.value && !currentMediaIsVideo.value ? nowPlaying.currentAudioSource.value : undefined
);

/** 播放/暂停按钮与当前行点击共用的唯一出口（视频时调 `toggleVideo`）。 */
function toggleCurrentMedia(): void {
  if (currentMediaIsVideo.value) {
    video.toggleVideo();
    return;
  }
  void audio.togglePlay();
}

/** 进度条拖动：在音频/视频之间切换执行者。进度条本体仍只有一处（不新增第二套进度条）。 */
const onPlayerSeek = (event: Event) => {
  if (currentMediaIsVideo.value) {
    const target = event.target as HTMLInputElement;
    video.seekVideo(Number(target.value));
    return;
  }
  onSeek(event);
};

/** 全屏播放面板右栏的视频输入面（舞台 = 面板；跟随播放进度，走平滑滚动；优先级压过搜索页）。 */
const nowPlayingVideoPanel = computed<VideoPanelBinding>(() => {
  const songId = video.currentVideoSongId.value ?? '';
  return {
    songId,
    entries: videoLyricsMetadata.value?.entries ?? [],
    isLoading: isVideoLyricsMetadataLoading.value,
    error: videoLyricsMetadataError.value,
    activeTime: video.videoCurrentTime.value,
    follow: true,
    isPlaying: video.isVideoPlaying.value,
    videoError: video.videoError.value,
    videoDecodeFailed: video.videoDecodeFailed.value,
    registerVideoStage: video.registerVideoStage,
    stagePriority: 2,
    aspectRatio: video.videoAspectRatioFor(songId),
    seekVideo: video.seekVideo,
    formatTime,
    getLyricLineStyle: lyrics.getLyricLineStyle,
    // 字幕译文开关：与音频侧 `showLyricTranslation` 刻意独立（ADR-0033）。
    showTranslation: lyrics.showSubtitleTranslation.value,
    toggleTranslation: lyrics.toggleSubtitleTranslation
  };
});

const toggleSidebar = () => {
  nav.sidebarCollapsed.value = !nav.sidebarCollapsed.value;
};

const playbackRateDisplay = computed(() => `${audio.playbackRate.value.toFixed(1)}x`);

// 模板 ref 适配：子组件把元素或组件实例回传过来，这里收敛为具体 DOM 类型
const setLyricsContainerRef = (element: Element | ComponentPublicInstance | null) => {
  lyricsContainer.value = element instanceof HTMLDivElement ? element : null;
};

const setLyricsContextMenuRef = (element: Element | ComponentPublicInstance | null) => {
  lyrics.lyricsContextMenuRef.value = element instanceof HTMLElement ? element : null;
};

// ── 3. Anki 提交反馈（弹窗内部状态 + 提交结果）────────────────────────────────
const ankiDialogRef = ref<InstanceType<typeof AnkiCardDialog> | null>(null);

const handleAnkiSubmit = async (payload: AnkiCardPayload) => {
  const result = await submitAnkiCard(payload);
  if (result.status === 'error') {
    ankiDialogRef.value?.setFeedback('error', result.message, result.warnings ?? []);
  } else if (result.status === 'skipped') {
    // 通用 profile 的 skip 策略：没有写入任何东西，不能按成功自动关窗。
    ankiDialogRef.value?.setFeedback('error', result.message, result.warnings ?? []);
  } else {
    // 服务端文案已带实际使用的笔记类型（自动发现的模型名对用户可见）；
    // warnings（目标词未命中 / 新词无释义）排在主文案下面，不另开面板。
    ankiDialogRef.value?.setFeedback('success', `✓ ${result.message}`, result.warnings ?? []);
    setTimeout(() => closeAnkiModal(), 1800);
  }
};

// ── 4. 模板绑定 ───────────────────────────────────────────────────────────────
// 模板只解包「顶层 ref」：嵌在对象里的 ref 必须提到顶层，否则传下去的是 Ref 对象本身。
const { sidebarItems, sidebarCollapsed, currentView, pageTitle, navigateTo } = nav;
const { themeMode } = appearance;
const { isNowPlayingOpen, nowPlayingLeftTab, toggleNowPlaying, closeNowPlaying, openQueueTab } = panels;
// 底栏队列按钮的高亮：面板打开且左栏停在「播放队列」。按钮只做导航（openQueueTab），不是开关。
const isQueueTabActive = computed(() => isNowPlayingOpen.value && nowPlayingLeftTab.value === 'queue');
// 标题栏/底栏的展示名不再直接取 `nowPlaying` 的三个投影 —— 它们只认音频。
// 统一后的口径见 §2.5 的 playerTitle / playerArtist / playerCoverUrl。
const {
  audioPlayer,
  activeAudioUrl,
  currentPlayTime,
  isPlaying,
  volume,
  playbackRate,
  onSeek,
  onVolumeChange,
  onPlaybackRateChange,
  setVolume,
  setPlaybackRate,
  handleAudioTimeUpdate,
  handleLoadedMetadata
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
  showTokenSentenceBox,
  lyricPanelMode,
  showMetadataTranslation,
  showMetadataRomaji,
  showMetadataTimeline,
  showMetadataTokens,
  lyricFontSize,
  lyricClickOffsetDisplay,
  isLyricsContextMenuVisible,
  lyricsContextMenuPosition,
  openLyricsContextMenu,
  getLyricLineStyle,
  toggleLyricTranslation,
  toggleLyricRomaji,
  toggleTokenSentenceBox,
  toggleMetadataTranslation,
  toggleMetadataRomaji,
  toggleMetadataTimeline,
  toggleMetadataTokens,
  decreaseLyricFontSize,
  increaseLyricFontSize,
  resetLyricFontSize,
  adjustLyricClickOffset,
  resetLyricClickOffset,
  toggleFuriganaFromContextMenu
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
const {
  isShadowPlaying,
  shadowActiveKey,
  shadowPendingKey,
  shadowPlaybackTime,
  shadowIsLooping,
  playSingleLine: playSingleLineInSong,
  loopSingleLine: loopSingleLineInSong,
  playMultipleSegments: playMultipleSegmentsInSong,
  loopMultipleSegments: loopMultipleSegmentsInSong,
  stopShadowReading
} = shadow;

// 歌词面板侧的单句播放目标恒为「当前播放歌曲」：那块面板只呈现这首歌（ADR-0023）。
// 搜索侧的命中上下文不走这四个包装 —— 它自己带上命中歌曲的 songId。
// 包装同时也把组件的 prop 签名（不含 songId）与影子播放的"必须指明歌曲"契约隔开。
const playSingleLine = (startSec: number, endSec: number | null, key: string) =>
  playSingleLineInSong(startSec, endSec, key, audio.playingSongId.value);

const loopSingleLine = (startSec: number, endSec: number | null, key: string) =>
  loopSingleLineInSong(startSec, endSec, key, audio.playingSongId.value);

const playMultipleSegments = (segments: { start: number; end: number | null }[], key: string) =>
  playMultipleSegmentsInSong(segments, key, audio.playingSongId.value);

const loopMultipleSegments = (segments: { start: number; end: number | null }[], key: string) =>
  loopMultipleSegmentsInSong(segments, key, audio.playingSongId.value);
const { isRebuilding, rebuildStatus, ankiConnectUrl, ankiDeckName, ankiNoteType } = settings;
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
  if (!timelineEditGuard.isDirty.value) {
    return;
  }
  event.preventDefault();
  event.returnValue = '';
};

onMounted(() => {
  window.addEventListener('beforeunload', handleTimelineEditBeforeUnload);
  // 启动恢复顺序固定：UI 偏好（含 searchHistoryLimit）→ 搜索历史（按其切片）→ 后端设置
  // （后端返回的库路径可能覆盖本地缓存的那份）。
  prefs.restoreUiPreferences();
  try {
    search.loadSearchHistoryFromStorage();
  } catch {
    search.searchHistory.value = [];
  } finally {
    settings.loadBackendSettings();
  }
});

onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', handleTimelineEditBeforeUnload);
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
  --ok-danger-strong: color-mix(in srgb, var(--ok-danger) 78%, black);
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
  --ok-shell-border: var(--ok-border);
  --ok-shell-divider: var(--ok-divider);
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
  --ok-entry-card-bg: rgba(244, 244, 245, 0.04);
  --ok-badge-accent-bg: var(--ok-brand-subtle);
  --ok-context-menu-bg: var(--ok-surface-3);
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
  --ok-danger-strong: color-mix(in srgb, var(--ok-danger) 78%, black);
  --ok-overlay: rgba(255, 255, 255, 0.4);
  --ok-progress-halo: rgba(237, 45, 122, 0.28);

  /* ── 词性语义色板（5 色相 + 中性，亮色）── 与暗色同一套语义，只调明度保 ≥4.5:1 */
  --ok-pos-noun: #00629b;
  --ok-pos-verb: #b33f00;
  --ok-pos-adjective: #006b4f;
  --ok-pos-modifier: #8e3a6d;
  --ok-pos-function: #8a5a00;
  --ok-pos-other: #5f5f69;

  --ok-chip-hover: rgba(24, 24, 27, 0.05);
  --ok-control-bg: rgba(24, 24, 27, 0.04);
  --ok-control-hover: rgba(24, 24, 27, 0.08);
  --ok-entry-card-bg: rgba(255, 255, 255, 0.72);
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
}
</style>
