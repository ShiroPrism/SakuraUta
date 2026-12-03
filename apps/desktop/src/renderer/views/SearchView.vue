<template>
  <div class="flex h-full flex-col p-4">
    <div class="grid h-full min-h-0 flex-1 grid-cols-2 gap-4">
      <!-- Left: search input + results -->
      <div class="flex min-h-0 flex-col gap-4">
        <SearchInputHistoryPanel
          :search-query="searchQuery"
          :search-mode="searchMode"
          :set-search-mode="setSearchMode"
          :media-filter="mediaFilter"
          :set-media-filter="setMediaFilter"
          :is-searching="isSearching"
          :is-search-locked="isSearchLocked"
          :search-history="searchHistory"
          :on-search-input="onSearchInput"
          :clear-search-query="clearSearchQuery"
          :handle-search="handleSearch"
          :clear-search-history="clearSearchHistory"
          :run-search-from-history="runSearchFromHistory"
          :remove-search-history-item="removeSearchHistoryItem"
        />

        <SearchResultsPanel
          ref="resultsPanelRef"
          :query-info="queryInfo"
          :search-mode="searchMode"
          :set-search-mode="setSearchMode"
          :media-filter="mediaFilter"
          :set-media-filter="setMediaFilter"
          :error="error"
          :is-searching="isSearching"
          :has-searched="hasSearched"
          :results="results"
          :total-hits="totalHits"
          :has-more="hasMore"
          :is-loading-more="isLoadingMore"
          :load-more-error="loadMoreError"
          :load-more="loadMore"
          :format-time="formatTime"
          :active-hit="hitEntry"
          :play-hit="playHit"
          :play-hit-globally="playHitGlobally"
          :on-play-song="onPlaySong"
          :open-anki-modal="openAnkiModal"
        />
      </div>

      <!-- Right: 命中歌曲的完整歌词元信息，命中句被定位并高亮；
           内容由选中的搜索命中驱动，与 currentTime 无关。 -->
      <div
        class="flex h-full min-h-0 flex-col overflow-hidden rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]"
      >
        <div
          v-if="!hitSelected"
          class="flex min-h-0 flex-1 flex-col items-center justify-center text-[var(--ok-text-muted)]"
        >
          <MousePointerClick :size="32" class="mb-3 opacity-40" />
          <p class="text-sm">{{ t('search.noHitSelectedTitle') }}</p>
          <p class="mt-1 text-xs">{{ t('search.noHitSelectedHint') }}</p>
        </div>

        <!-- 右栏按**媒体类型**切换：
             视频命中 → 视频播放面板（同一个组件，全屏面板右栏也用它）；
             音频命中 → 原样的歌词元信息面板（音频路径零变化）。 -->
        <div v-else class="min-h-0 flex-1 p-3">
          <VideoPlaybackPanel v-if="hitVideo" v-bind="hitVideo" />
          <LyricsMetadataPanel
            v-else
            :metadata="hitMetadata"
            :is-loading="isHitMetadataLoading"
            :error="hitMetadataError"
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
            :selected-entry-time="hitEntry?.time ?? null"
            :open-anki-modal="openAnkiModal"
            :on-word-popup-open="onWordPopupOpen"
            :on-word-popup-close="onWordPopupClose"
            :on-word-popup-dismiss="onWordPopupDismiss"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onActivated, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { onBeforeRouteLeave } from 'vue-router';
import { MousePointerClick } from '@lucide/vue';

const { t } = useI18n();
import SearchInputHistoryPanel from '../components/SearchInputHistoryPanel.vue';
import SearchResultsPanel from '../components/SearchResultsPanel.vue';
import LyricsMetadataPanel from '../components/LyricsMetadataPanel.vue';
import VideoPlaybackPanel from '../components/VideoPlaybackPanel.vue';
import type { MediaKind } from '@okashi/core';
import type { SearchHitItem, SearchMediaFilter, SearchMode } from '@shared/types/search.js';
import type { GroupedSearchResult } from '@shared/types/search.js';
import type { AnkiModalTarget } from '@shared/types/anki.js';
import type { VideoPanelBinding } from '../types/ui.js';
import type { LyricsFileMetadata } from '../composables/useLyricsMetadata.js';

// KeepAlive 只缓存 SearchView（App.vue 的 include）；显式命名，避免依赖文件名推断。
defineOptions({ name: 'SearchView' });

interface ResultsPanelHandle {
  captureScrollTop: () => void;
  restoreScrollTop: () => void;
}

const resultsPanelRef = ref<ResultsPanelHandle | null>(null);

// KeepAlive 的 activated/deactivated 只对缓存根组件触发；滚动位置由本视图在路由切换前捕获、
// 回到本页后恢复。结果面板的 onActivated / onDeactivated 作为子组件不会执行。
onBeforeRouteLeave(() => resultsPanelRef.value?.captureScrollTop());
onActivated(() => resultsPanelRef.value?.restoreScrollTop());

/**
 * 搜索视图：搜索、搜索结果，以及**选中命中在整首歌里的位置**（ADR-0023）。
 *
 * 右栏完整复用歌词元信息面板 —— 不做行窗口裁剪，命中句靠滚动定位 + 选中高亮指出。
 * 右栏内容由选中的搜索命中驱动，与 `currentTime` 无关；本视图也不含任何播放控制器。
 * 两个进全局播放器的入口（ADR-0023/0025）：命中条目的「入队播放」按钮（装队列 + 从该句起播 + 打开
 * 全屏学习面板），以及歌曲卡片标题行右侧的 ▶（装队列 + 从 0 秒起播，不选中命中、不打开面板）。
 */

interface Props {
  searchQuery: string;
  searchMode: SearchMode;
  setSearchMode: (mode: SearchMode) => void | Promise<void>;
  mediaFilter: SearchMediaFilter;
  setMediaFilter: (filter: SearchMediaFilter) => void | Promise<void>;
  isSearching: boolean;
  isSearchLocked: boolean;
  searchHistory: string[];
  queryInfo: {
    mode: SearchMode;
    primaryToken: { base: string; surface: string; reading?: string; pos?: string } | null;
    displayBase: string;
    displayWord: string;
    originalWord: string;
    normalizedByWanakana: boolean;
  } | null;
  error: string;
  hasSearched: boolean;
  results: GroupedSearchResult[];
  totalHits: number;
  hasMore: boolean;
  isLoadingMore: boolean;
  loadMoreError: string;
  loadMore: () => void | Promise<void>;
  formatTime: (seconds: number) => string;
  /** 点命中本体：选中命中 + 单句播放（试听），不碰全局播放状态。 */
  playHit: (hit: SearchHitItem & { songId: string }) => Promise<void>;
  /** 命中条目上的「入队播放」：装队列 + 定位播放 + 打开全屏学习面板。 */
  playHitGlobally: (hit: SearchHitItem & { songId: string }) => Promise<void>;
  /** 歌曲卡片标题行右侧的 ▶：装队列 + 从 0 秒播放整曲，不选中命中、不打开面板（ADR-0025）。 */
  onPlaySong: (songId: string) => void | Promise<void>;
  openAnkiModal: (target: AnkiModalTarget) => void;
  onSearchInput: (event: Event) => void;
  clearSearchQuery: () => void;
  handleSearch: () => Promise<void>;
  clearSearchHistory: () => void;
  runSearchFromHistory: (term: string) => void;
  removeSearchHistoryItem: (term: string) => void;
  // ── 命中上下文（搜索上下文，与播放状态无关）────────────────────────────────
  hitSelected: boolean;
  /** 选中命中的媒体类型（读命中数据的 `mediaKind`）；未选中为 null。 */
  hitMediaKind: MediaKind | null;
  /**
   * 选中命中是视频条目时的视频播放面板输入面（由组合根组装，`v-bind` 一次性投进组件）；
   * 音频条目或未选中时为 null。
   */
  hitVideo: VideoPanelBinding | null;
  /**
   * 选中命中句的身份（`songId + time`）。**两个消费者，一份事实**：① 右栏歌词元信息面板据此定位并高亮命中句
   * （`selectedEntryTime`）；② 左栏结果列表据此给那一行打选中态（`activeHit` → `SongHitsCard`）。
   * 与播放进度（`currentTime`）无关 —— 搜索页不得由播放状态派生任何东西（ADR-0023）。
   */
  hitEntry: { songId: string; time: number } | null;
  hitMetadata: LyricsFileMetadata | null;
  isHitMetadataLoading: boolean;
  hitMetadataError: string;
  showMetadataTranslation: boolean;
  showMetadataRomaji: boolean;
  showMetadataTimeline: boolean;
  showMetadataTokens: boolean;
  toggleMetadataTranslation: () => void;
  toggleMetadataRomaji: () => void;
  toggleMetadataTimeline: () => void;
  toggleMetadataTokens: () => void;
  // 唯一的影子播放实例（与全屏面板共用），活动键指向"哪一句正在被试听"
  isShadowPlaying: boolean;
  shadowActiveKey: string;
  shadowIsLooping: boolean;
  playSingleLine: (startSec: number, endSec: number | null, key: string) => void;
  loopSingleLine: (startSec: number, endSec: number | null, key: string) => void;
  playMultipleSegments: (segments: { start: number; end: number | null }[], key: string) => void;
  loopMultipleSegments: (segments: { start: number; end: number | null }[], key: string) => void;
  stopShadowReading: () => void;
  /**
   * 右栏歌词元信息面板的词卡释义暂停回调（ADR-0034）：与全屏播放面板的词卡共用同一条
   * 插曲（owner 固定 `'popup'`），搜索页不自己暂停播放。
   */
  onWordPopupOpen: () => void;
  onWordPopupClose: () => void;
  onWordPopupDismiss: () => void;
}

defineProps<Props>();
</script>
