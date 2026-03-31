<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <!-- Loading state -->
    <div v-if="isLoadingTokens" class="flex flex-1 items-center justify-center text-[rgba(220,231,255,0.75)]">
      <span class="text-sm">加载分词中...</span>
    </div>

    <!-- Error state -->
    <div v-else-if="tokensError" class="flex flex-1 items-center justify-center text-[rgba(255,160,160,0.9)]">
      <span class="text-sm">{{ tokensError }}</span>
    </div>

    <!-- No song playing -->
    <div v-else-if="!lineTokens" class="flex flex-1 items-center justify-center text-[rgba(220,231,255,0.6)]">
      <span class="text-sm">播放歌曲后显示当前歌词分词</span>
    </div>

    <!-- Content -->
    <div v-else class="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <!-- Current line display - Enhanced prominent section -->
      <div class="mb-5 rounded-2xl border border-white/15 bg-gradient-to-br from-[rgba(180,140,220,0.2)] via-[rgba(140,180,220,0.18)] to-[rgba(140,220,200,0.2)] p-5 shadow-lg shadow-[rgba(140,180,220,0.1)]">
        <!-- Raw text with ruby - Larger and more prominent -->
        <div
          class="text-2xl font-semibold leading-relaxed tracking-wide text-white furigana-line"
          v-html="lineTokens.rubyText || lineTokens.rawText"
        ></div>

        <!-- Romaji - Slightly larger -->
        <div v-if="lineTokens.romajiText" class="mt-3 text-base font-light tracking-wider text-[rgba(180,200,240,0.9)]">
          {{ lineTokens.romajiText }}
        </div>

        <!-- Translation - More visible -->
        <div v-if="lineTokens.translationText" class="mt-3 text-base text-[rgba(220,225,240,0.85)]">
          {{ lineTokens.translationText }}
        </div>
      </div>

      <!-- Token cards grid -->
      <div class="grid auto-rows-min grid-cols-2 gap-3 pb-4 sm:grid-cols-3">
        <button
          v-for="(token, index) in displayableTokens"
          :key="`${token.surface}-${index}`"
          class="group cursor-pointer rounded-xl border border-white/10 bg-gradient-to-br from-[rgba(220,180,240,0.12)] via-[rgba(180,200,240,0.12)] to-[rgba(160,230,220,0.12)] p-3 text-left backdrop-blur-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-white/20 hover:shadow-[0_8px_24px_rgba(140,180,220,0.15)]"
          @click="(e) => openWordPopup(token, e)"
        >
          <!-- Reading (hiragana) -->
          <div class="mb-0.5 text-xs text-[rgba(200,180,220,0.9)]">
            {{ token.reading || '' }}
          </div>

          <!-- Surface (main word) -->
          <div class="text-xl font-semibold text-white">
            {{ token.surface }}
          </div>

          <!-- Romaji -->
          <div v-if="token.romaji" class="mt-1 text-xs text-[rgba(160,200,220,0.85)]">
            {{ token.romaji }}
          </div>

          <!-- Gloss (first meaning) -->
          <div v-if="token.glosses && token.glosses.length > 0" class="mt-2 line-clamp-2 text-xs leading-relaxed text-[rgba(220,230,250,0.75)]">
            {{ token.glosses[0] }}
          </div>

          <!-- POS badge -->
          <div v-if="token.pos" class="mt-2 inline-block rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-[rgba(200,210,230,0.7)]">
            {{ token.pos }}
          </div>
        </button>
      </div>
    </div>

    <!-- Word Detail Popup -->
    <WordDetailPopup
      v-if="isWordPopupVisible"
      :selected-token="selectedToken"
      :word-detail="wordDetail"
      :is-loading="isLoadingWordDetail"
      :position="wordPopupPosition"
      @close="closeWordPopup"
    />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { LineTokensResponse, TokenDetail, WordDetailResponse } from '../../types/tokenization.js';
import WordDetailPopup from './WordDetailPopup.vue';

interface Point {
  x: number;
  y: number;
}

interface Props {
  lineTokens: LineTokensResponse | null;
  isLoadingTokens: boolean;
  tokensError: string;
  selectedToken: TokenDetail | null;
  wordDetail: WordDetailResponse | null;
  isLoadingWordDetail: boolean;
  isWordPopupVisible: boolean;
  wordPopupPosition: Point;
  openWordPopup: (token: TokenDetail, event: MouseEvent) => void;
  closeWordPopup: () => void;
}

const props = defineProps<Props>();

// Filter out punctuation and particles to show meaningful tokens
const SKIP_POS_PATTERN = /^(記号|補助記号|空白)/;

const displayableTokens = computed(() => {
  if (!props.lineTokens?.tokens) {
    return [];
  }

  return props.lineTokens.tokens.filter((token) => {
    // Skip empty surfaces
    if (!token.surface.trim()) {
      return false;
    }
    // Skip pure punctuation
    if (/^[\s\p{P}\p{S}]+$/u.test(token.surface)) {
      return false;
    }
    // Skip symbol POS (but keep particles, verbs, nouns, etc.)
    if (token.pos && SKIP_POS_PATTERN.test(token.pos)) {
      return false;
    }
    return true;
  });
});
</script>

<style scoped>
.furigana-line :deep(ruby) {
  ruby-align: center;
}

.furigana-line :deep(rt) {
  font-size: 0.55em;
  color: rgba(200, 180, 220, 0.85);
}

.line-clamp-2 {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
</style>
