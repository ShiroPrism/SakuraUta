<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <!-- 工具条：**必须恒在**（排在状态分支链之前）—— 否则把「当前行卡片」关掉、又恰好进了
         空态/错误态，就再也点不回来了（R5.5）。
         形态是**居中文本控件**（无边框、无底色、非 pill，R5.1）；
         状态三重线索 = 文案 + 箭头方向 + aria-expanded（R5.6，不靠颜色表达）。 -->
    <div class="flex flex-none items-center justify-center pb-2">
      <button
        type="button"
        class="inline-flex cursor-pointer items-center gap-1 text-xs text-[var(--ok-text-secondary)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:text-[var(--ok-brand-text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)]"
        :aria-expanded="showSentenceBox"
        aria-controls="ok-token-sentence-card"
        @click="toggleSentenceBox"
      >
        <!-- 展开时指向「向上收起」，收起时指向「向下展开」—— 与内容在控件下方的方向一致。 -->
        <ChevronDown
          class="h-3.5 w-3.5 transition-transform duration-[var(--ok-motion-base)] ease-[var(--ok-ease)]"
          :class="showSentenceBox ? 'rotate-180' : 'rotate-0'"
          aria-hidden="true"
        />
        {{ showSentenceBox ? '隐藏原句' : '查看原句' }}
      </button>
    </div>

    <!-- Loading state -->
    <div v-if="isLoadingTokens" class="flex flex-1 items-center justify-center text-[var(--ok-text-secondary)]">
      <span class="text-sm">加载分词中...</span>
    </div>

    <!-- Error state -->
    <div v-else-if="tokensError" class="flex flex-1 items-center justify-center text-[var(--ok-danger)]">
      <span class="text-sm">{{ tokensError }}</span>
    </div>

    <!-- Empty state: distinguish "no song" from "no tokens for current line" -->
    <div v-else-if="!lineTokens" class="flex flex-1 items-center justify-center text-[var(--ok-text-muted)]">
      <span class="text-sm">{{ hasPlayingSong ? '当前歌词行暂无分词数据' : '播放歌曲后显示当前歌词分词' }}</span>
    </div>

    <!-- Content -->
    <div v-else class="ok-scroll flex min-h-0 flex-1 flex-col overflow-y-auto">
      <!-- 「当前行卡片」（原句 + 句级罗马音 + 译文整块）受顶部文本控件控制；
           ⚠️ 保持挂载 + 类切换折叠（design.md D9）：`v-if` 卸载后没有可过渡的元素，
           `v-show` 的 `display: none` 同样没有中间态，所以收起态只用 class 表达（R5.8）。
           卡片内无交互元素，故 `aria-hidden` 不会造成「隐藏但仍可 Tab」。
           token 网格是它的独立兄弟节点，不受影响（R5.4）。 -->
      <div class="ok-sentence-collapse" :class="{ 'is-collapsed': !showSentenceBox }" :aria-hidden="!showSentenceBox">
        <div class="ok-sentence-collapse-inner">
          <div
            id="ok-token-sentence-card"
            class="mb-5 rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)] p-5"
          >
            <!-- Raw text with ruby - Larger and more prominent -->
            <div
              class="text-2xl font-semibold leading-relaxed tracking-wide text-[var(--ok-text-primary)] furigana-line"
              v-html="lineTokens.rubyText || lineTokens.rawText"
            ></div>

            <!-- Romaji - Slightly larger -->
            <div v-if="lineTokens.romajiText" class="mt-3 font-light tracking-wider text-[var(--ok-text-secondary)]">
              {{ lineTokens.romajiText }}
            </div>

            <!-- Translation - More visible -->
            <div v-if="lineTokens.translationText" class="mt-3 text-[var(--ok-text-secondary)]">
              {{ lineTokens.translationText }}
            </div>
          </div>
        </div>
      </div>

      <!-- Token cards grid -->
      <div class="grid auto-rows-min grid-cols-2 gap-3 pb-4 sm:grid-cols-3">
        <button
          v-for="(token, index) in displayableTokens"
          :key="`${token.surface}-${index}`"
          class="group flex min-h-[152px] cursor-pointer flex-col rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)] p-3 text-left transition-colors duration-200 hover:border-[color-mix(in_srgb,var(--ok-brand-text)_45%,transparent)] hover:bg-[var(--ok-surface-3)]"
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
import { ChevronDown } from '@lucide/vue';
import type { LineTokensResponse, TokenDetail, WordDetailResponse } from '@shared/types/tokenization.js';
import { isDisplayableToken } from '../utils/tokenDisplay.js';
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
  /** 顶部文本控件控制的「当前行卡片」整块显隐（音频/视频共用同一个偏好，R5.3）。 */
  showSentenceBox: boolean;
  toggleSentenceBox: () => void;
  selectedToken: TokenDetail | null;
  wordDetail: WordDetailResponse | null;
  isLoadingWordDetail: boolean;
  isWordPopupVisible: boolean;
  wordPopupPosition: Point;
  openWordPopup: (token: TokenDetail, event: MouseEvent) => void;
  closeWordPopup: () => void;
}

const props = defineProps<Props>();

// 展示口径统一在 utils/tokenDisplay.ts（与分词调试页共用同一判定）。
const displayableTokens = computed(() => props.lineTokens?.tokens.filter(isDisplayableToken) ?? []);
</script>

<style scoped>
/* 「当前行卡片」的下拉框式开合 —— DESIGN.md §6 动效例外 2 的唯一使用点（ADR-0033 决策 4）。
   边界：① 只用于 disclosure 型开合，不用于 hover / 装饰；② 时长固定 --ok-motion-base；
   ③ overflow:hidden 把重排锁在本面板的滚动容器内，不牵动面板外；④ 走 token，
   从而自动继承 App.vue 里 prefers-reduced-motion 对 --ok-motion-* 的归零覆写（R5.9）。
   ⚠️ 不要改成内联 style / JS 量高 / max-height 魔数 —— 那会绕过 reduced-motion 覆写且无中间态。 */
.ok-sentence-collapse {
  display: grid;
  grid-template-rows: 1fr;
  transition: grid-template-rows var(--ok-motion-base) var(--ok-ease);
}

.ok-sentence-collapse.is-collapsed {
  grid-template-rows: 0fr;
}

.ok-sentence-collapse-inner {
  min-height: 0;
  overflow: hidden;
  opacity: 1;
  transform: translateY(0);
  transition:
    opacity var(--ok-motion-base) var(--ok-ease),
    transform var(--ok-motion-base) var(--ok-ease);
}

/* 收起时补一点淡出与上移（位移 ≤4px，不做 scale / blur / 阴影）。 */
.ok-sentence-collapse.is-collapsed .ok-sentence-collapse-inner {
  opacity: 0;
  transform: translateY(-4px);
}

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
