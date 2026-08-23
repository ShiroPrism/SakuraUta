<template>
  <div class="flex h-full flex-col p-6">
    <div class="grid h-full min-h-0 flex-1 grid-cols-2 gap-4">
      <!-- Left: search input + results -->
      <div class="flex min-h-0 flex-col gap-4">
        <SearchInputHistoryPanel
          :search-query="searchQuery"
          :is-searching="isSearching"
          :is-search-locked="isSearchLocked"
          :search-history="searchHistory"
          :on-search-input="onSearchInput"
          :handle-search="handleSearch"
          :clear-search-history="clearSearchHistory"
          :run-search-from-history="runSearchFromHistory"
          :remove-search-history-item="removeSearchHistoryItem"
        />

        <SearchResultsPanel
          :query-info="queryInfo"
          :should-show-english-gloss="shouldShowEnglishGloss"
          :query-gloss-loading="queryGlossLoading"
          :query-english-glosses="queryEnglishGlosses"
          :error="error"
          :is-searching="isSearching"
          :has-searched="hasSearched"
          :results="results"
          :format-time="formatTime"
          :play-result="playResult"
          :open-anki-modal="openAnkiModal"
        />
      </div>

      <!-- Right: live scrolling lyrics -->
      <div
        class="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-[var(--ok-shell-border)] bg-[var(--ok-shell-strong)]"
      >
        <div class="border-b border-[var(--ok-shell-border)] px-4 py-3">
          <h3 class="text-sm font-semibold text-[var(--ok-text-primary)]">当前歌词</h3>
          <p class="text-xs text-[var(--ok-text-muted)]">跟随播放实时滚动</p>
        </div>
        <div class="min-h-0 flex-1 p-3">
          <div
            v-if="displayedSongLines.length === 0"
            class="flex h-full flex-col items-center justify-center text-[var(--ok-text-muted)]"
          >
            <Music :size="32" class="mb-3 opacity-40" />
            <p class="text-sm">未播放歌曲</p>
            <p class="mt-1 text-xs">搜索并播放歌曲后显示歌词</p>
          </div>
          <SimpleLyricsPanel
            v-else
            :displayed-song-lines="displayedSongLines"
            :active-lyric-index="activeLyricIndex"
            :furigana-enabled="furiganaEnabled"
            :show-romaji="showLyricRomaji"
            :show-translation="showLyricTranslation"
            :is-manual-scroll-active="isManualLyricScrollActive"
            @line-click="onLyricLineClick"
            @manual-scroll="onLyricsManualScroll"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { Music } from 'lucide-vue-next';
import SearchInputHistoryPanel from '../components/SearchInputHistoryPanel.vue';
import SearchResultsPanel from '../components/SearchResultsPanel.vue';
import SimpleLyricsPanel from '../components/SimpleLyricsPanel.vue';
import type { SearchHitItem } from '../types/search.js';

interface DisplaySongLine {
  time: number;
  rawText: string;
  rubyText?: string;
  romajiText?: string;
  translationText?: string;
}

interface Props {
  searchQuery: string;
  isSearching: boolean;
  isSearchLocked: boolean;
  searchHistory: string[];
  queryInfo: {
    primaryToken: { base?: string; surface?: string; reading?: string } | null;
    displayBase: string;
    displayWord: string;
    originalWord: string;
    normalizedByWanakana: string | undefined;
  } | null;
  shouldShowEnglishGloss: boolean;
  queryGlossLoading: boolean;
  queryEnglishGlosses: string[];
  error: string;
  hasSearched: boolean;
  results: { songId: string; hits: SearchHitItem[] }[];
  formatTime: (seconds: number) => string;
  playResult: (hit: SearchHitItem & { songId: string }) => Promise<void>;
  openAnkiModal: (target: { baseForm: string; reading: string; songId: string; hitTime: number }) => void;
  onSearchInput: (value: string) => void;
  handleSearch: () => Promise<void>;
  clearSearchHistory: () => void;
  runSearchFromHistory: (term: string) => void;
  removeSearchHistoryItem: (term: string) => void;
  // Lyrics panel state
  displayedSongLines: DisplaySongLine[];
  activeLyricIndex: number;
  furiganaEnabled: boolean;
  showLyricTranslation: boolean;
  showLyricRomaji: boolean;
  onLyricLineClick: (time: number) => void;
  isManualLyricScrollActive: () => boolean;
  onLyricsManualScroll: () => void;
}

defineProps<Props>();
</script>
