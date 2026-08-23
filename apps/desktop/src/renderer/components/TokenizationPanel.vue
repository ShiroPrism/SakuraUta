<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <!-- Loading state -->
    <div v-if="isLoadingTokens" class="flex flex-1 items-center justify-center text-[var(--ok-text-secondary)]">
      <span class="text-sm">加载分词中...</span>
    </div>

    <!-- Error state -->
    <div v-else-if="tokensError" class="flex flex-1 items-center justify-center text-[var(--ok-token-reading)]">
      <span class="text-sm">{{ tokensError }}</span>
    </div>

    <!-- Empty state: distinguish "no song" from "no tokens for current line" -->
    <div v-else-if="!lineTokens" class="flex flex-1 items-center justify-center text-[var(--ok-text-muted)]">
      <span class="text-sm">{{ hasPlayingSong ? '当前歌词行暂无分词数据' : '播放歌曲后显示当前歌词分词' }}</span>
    </div>

    <!-- Content -->
    <div v-else class="ok-scroll flex min-h-0 flex-1 flex-col overflow-y-auto">
      <!-- Current line display - Enhanced prominent section -->
      <div
        class="mb-5 rounded-2xl border border-[var(--ok-shell-border)] bg-[linear-gradient(135deg,rgba(237,45,122,0.16),rgba(167,78,255,0.18),rgba(64,96,239,0.18))] p-5 shadow-lg shadow-[rgba(167,78,255,0.12)]"
      >
        <!-- Raw text with ruby - Larger and more prominent -->
        <div
          class="text-2xl font-semibold leading-relaxed tracking-wide text-[var(--ok-text-primary)] furigana-line"
          v-html="lineTokens.rubyText || lineTokens.rawText"
        ></div>

        <!-- Romaji - Slightly larger -->
        <div
          v-if="lineTokens.romajiText"
          class="mt-3 text-base font-light tracking-wider text-[var(--ok-text-secondary)]"
        >
          {{ lineTokens.romajiText }}
        </div>

        <!-- Translation - More visible -->
        <div v-if="lineTokens.translationText" class="mt-3 text-base text-[var(--ok-text-secondary)]">
          {{ lineTokens.translationText }}
        </div>
      </div>

      <!-- Token cards grid -->
      <div class="grid auto-rows-min grid-cols-2 gap-3 pb-4 sm:grid-cols-3">
        <button
          v-for="(token, index) in displayableTokens"
          :key="`${token.surface}-${index}`"
          class="group flex min-h-[152px] cursor-pointer flex-col rounded-xl border border-[var(--ok-shell-border)] bg-[linear-gradient(135deg,rgba(255,255,255,0.04),rgba(167,78,255,0.08),rgba(64,96,239,0.08))] p-3 text-left backdrop-blur-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-[rgba(167,78,255,0.32)] hover:shadow-[0_8px_24px_rgba(167,78,255,0.14)]"
          @click="(e) => openWordPopup(token, e)"
        >
          <!-- Reading (hiragana) -->
          <div class="mb-0.5 text-xs text-[var(--ok-token-reading)]">
            {{ token.reading || '' }}
          </div>

          <!-- Surface (main word) -->
          <div class="text-xl font-semibold text-[var(--ok-text-primary)]">
            {{ token.surface }}
          </div>

          <!-- Romaji -->
          <div v-if="token.romaji" class="mt-1 text-xs text-[var(--ok-token-romaji)]">
            {{ token.romaji }}
          </div>

          <!-- Gloss (first meaning) -->
          <div class="mt-2 min-h-[2.75rem] text-xs leading-relaxed text-[var(--ok-text-secondary)]">
            <div v-if="token.glosses && token.glosses.length > 0" class="line-clamp-2">
              {{ token.glosses[0] }}
            </div>
          </div>

          <!-- POS badge -->
          <div
            v-if="token.pos"
            class="mt-auto inline-block rounded-full bg-[var(--ok-token-pos-bg)] px-2 py-0.5 text-[10px] text-[var(--ok-token-pos-text)]"
          >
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
  hasPlayingSong?: boolean;
  selectedToken: TokenDetail | null;
  wordDetail: WordDetailResponse | null;
  isLoadingWordDetail: boolean;
  isWordPopupVisible: boolean;
  wordPopupPosition: Point;
  openWordPopup: (token: TokenDetail, event: MouseEvent) => void;
  closeWordPopup: () => void;
}

const props = defineProps<Props>();

// Filter out punctuation, particles, and fallback residue (pos="unknown")
const SKIP_POS_PATTERN = /^(記号|補助記号|空白|unknown)$/;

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
    // Skip symbol POS and fallback-residue POS (but keep particles, verbs, nouns, etc.)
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
  color: var(--ok-token-reading);
}

.line-clamp-2 {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
</style>
