<template>
  <div class="flex h-full flex-col p-6">
    <PageHeader title="搜词" subtitle="通过歌词中的单词寻找例句与歌曲" />

    <div class="mt-5 flex min-h-0 flex-1 flex-col gap-4">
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
  </div>
</template>

<script setup lang="ts">
import PageHeader from '../components/common/PageHeader.vue';
import SearchInputHistoryPanel from '../components/SearchInputHistoryPanel.vue';
import SearchResultsPanel from '../components/SearchResultsPanel.vue';
import type { SearchHitItem } from '../types/search.js';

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
}

defineProps<Props>();
</script>
