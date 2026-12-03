<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <!-- 工具条：**必须恒在**（排在状态分支链之前）—— 否则把「当前行卡片」关掉、又恰好进了
         空态/错误态，就再也点不回来了（R5.5）。
         左侧「单行 / 段落」切换常驻显示，无可用段落解析时「段落」按钮置灰禁用；
         右侧按当前视图展示「隐藏原句 / 查看原句」或独立的「翻译 / 罗马音」开关。 -->
    <div
      class="flex flex-none min-h-[48px] items-center justify-between gap-2 border-b border-[var(--ok-divider)] px-4 py-2"
    >
      <div
        ref="viewToggleRef"
        role="tablist"
        :aria-label="t('lyrics.tokenization.viewToggleAria')"
        class="relative inline-flex items-center rounded-lg border border-[var(--ok-border)] bg-[var(--ok-surface-2)] p-0.5"
      >
        <span
          v-show="viewToggleIndicator.ready.value"
          aria-hidden="true"
          data-tab-indicator="token-view"
          class="token-view-indicator pointer-events-none absolute top-0 left-0 rounded-md bg-[var(--ok-chip-active-bg)]"
          :class="viewToggleIndicator.animated.value ? 'token-view-indicator--animated' : ''"
          :style="viewToggleIndicator.style.value"
        ></span>
        <button
          type="button"
          role="tab"
          data-tab-key="line"
          :aria-selected="activeToggleMode === 'line'"
          class="relative z-10 cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors duration-[var(--ok-motion-quick)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)]"
          :class="
            activeToggleMode === 'line'
              ? ['text-[var(--ok-brand-text)]', viewToggleIndicator.ready.value ? '' : 'bg-[var(--ok-chip-active-bg)]']
              : 'text-[var(--ok-text-secondary)] hover:text-[var(--ok-text-primary)]'
          "
          @click="requestViewMode('line')"
        >
          {{ t('lyrics.tokenization.lineTab') }}
        </button>
        <button
          type="button"
          role="tab"
          data-tab-key="paragraph"
          :disabled="!canSwitchToParagraph"
          :title="!canSwitchToParagraph ? t('lyrics.tokenization.paragraphUnavailableTitle') : undefined"
          :aria-selected="activeToggleMode === 'paragraph'"
          class="relative z-10 cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors duration-[var(--ok-motion-quick)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)] disabled:cursor-not-allowed disabled:opacity-45"
          :class="
            activeToggleMode === 'paragraph'
              ? ['text-[var(--ok-brand-text)]', viewToggleIndicator.ready.value ? '' : 'bg-[var(--ok-chip-active-bg)]']
              : 'text-[var(--ok-text-secondary)] hover:text-[var(--ok-text-primary)]'
          "
          @click="requestViewMode('paragraph')"
        >
          {{ t('lyrics.tokenization.paragraphTab') }}
        </button>
      </div>

      <div v-if="viewMode === 'paragraph' && canSwitchToParagraph" class="flex items-center gap-1.5">
        <button
          v-if="canShowParagraphTranslation"
          type="button"
          :aria-pressed="showParagraphTranslation"
          class="cursor-pointer rounded-full border px-2.5 py-1 text-xs transition-colors duration-[var(--ok-motion-quick)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)]"
          :class="
            showParagraphTranslation
              ? 'border-[var(--ok-chip-active-border)] bg-[var(--ok-chip-active-bg)] text-[var(--ok-text-primary)]'
              : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)]'
          "
          @click="toggleParagraphTranslation"
        >
          {{ t('lyrics.tokenization.translationToggle') }}
        </button>
        <button
          v-if="canShowParagraphRomaji"
          type="button"
          :aria-pressed="showParagraphRomaji"
          class="cursor-pointer rounded-full border px-2.5 py-1 text-xs transition-colors duration-[var(--ok-motion-quick)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)]"
          :class="
            showParagraphRomaji
              ? 'border-[var(--ok-chip-active-border)] bg-[var(--ok-chip-active-bg)] text-[var(--ok-text-primary)]'
              : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)]'
          "
          @click="toggleParagraphRomaji"
        >
          {{ t('lyrics.tokenization.romajiToggle') }}
        </button>
      </div>

      <button
        v-else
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
        {{ showSentenceBox ? t('lyrics.tokenization.hideSentence') : t('lyrics.tokenization.showSentence') }}
      </button>
    </div>

    <ParagraphTokenizationView
      v-if="viewMode === 'paragraph' && canSwitchToParagraph"
      :song-id="songId"
      :lines="paragraphLines"
      :is-loading="isParagraphLoading"
      :furigana-enabled="furiganaEnabled"
      :show-translation="showParagraphTranslation"
      :show-romaji="showParagraphRomaji"
      :preview-disabled="paragraphPreviewDisabled"
      :previewing-line-id="paragraphPreviewingLineId"
      :active-token-key="isWordPopupVisible ? activeParagraphTokenKey : null"
      :pause-auto-scroll="isWordPopupVisible"
      :is-flight-hidden="isParagraphLinesHidden"
      @select-token="openParagraphTokenPopup"
      @play-line="playParagraphLine"
    />

    <div
      v-else
      data-token-line-view
      class="flex min-h-0 flex-1 flex-col px-4 pt-2 pb-4"
      :class="isLineViewHidden ? 'opacity-0' : ''"
    >
      <!-- 词典未安装：非阻塞提示（不是启动引导，也不挡住播放/原句）；设置页是下载入口。 -->
      <div
        v-if="missingDictionaryLanguageLabel"
        class="mb-2 flex flex-none items-start gap-2 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-2.5 py-2"
        role="status"
      >
        <TriangleAlert class="mt-0.5 size-3.5 shrink-0 text-[var(--ok-text-secondary)]" aria-hidden="true" />
        <p class="min-w-0 text-xs leading-relaxed text-[var(--ok-text-secondary)]">
          {{ t('lyrics.tokenization.missingDictionary', { language: missingDictionaryLanguageLabel }) }}
        </p>
      </div>

      <!-- Loading state -->
      <div v-if="isLoadingTokens" class="flex flex-1 items-center justify-center text-[var(--ok-text-secondary)]">
        <span class="text-sm">{{ t('lyrics.tokenization.loading') }}</span>
      </div>

      <!-- Error state -->
      <div v-else-if="tokensError" class="flex flex-1 items-center justify-center text-[var(--ok-danger)]">
        <span class="text-sm">{{ tokensError }}</span>
      </div>

      <!-- Empty state: no song / loading / no lyrics / waiting for line / no tokens for current line -->
      <div v-else-if="!lineTokens" class="flex flex-1 items-center justify-center text-[var(--ok-text-muted)]">
        <span class="text-sm">{{ emptyMessage }}</span>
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
              class="relative mb-5 rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)] p-5 select-text"
            >
              <!-- 整句朗读（TTS）：合成文本 = 歌词原文整行；key 按 歌曲+行时间 稳定。
                 引擎离线置灰 + tooltip 引导到设置页；同一 key 再点 = 停止。 -->
              <button
                v-if="lineLanguage"
                class="absolute right-3 top-3 grid h-7 w-7 cursor-pointer select-none place-items-center rounded-full bg-[var(--ok-surface-3)] text-[var(--ok-text-secondary)] transition-colors duration-[var(--ok-motion-quick)] hover:bg-[var(--ok-surface-active)] hover:text-[var(--ok-text-primary)] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-[var(--ok-surface-3)] disabled:hover:text-[var(--ok-text-secondary)]"
                :disabled="lineSpeakDisabled"
                :title="lineSpeakTitle"
                :aria-label="lineSpeakTitle"
                @click="onSpeakLine"
              >
                <LoaderCircle v-if="isLineSynthesizing" class="h-4 w-4 animate-spin" />
                <Square v-else-if="isLineSpeaking" class="h-3.5 w-3.5" />
                <Volume2 v-else class="h-4 w-4" />
              </button>

              <!-- Raw text with ruby - Larger and more prominent -->
              <div
                class="pr-9 text-2xl font-semibold leading-relaxed tracking-wide text-[var(--ok-text-primary)] furigana-line"
                v-html="lineTokens.rubyText || lineTokens.rawText"
              ></div>

              <!-- Romaji - Slightly larger -->
              <div v-if="lineTokens.romajiText" class="font-light tracking-wider text-[var(--ok-text-secondary)]">
                {{ lineTokens.romajiText }}
              </div>

              <!-- Translation - More visible -->
              <div v-if="lineTokens.translationText" class="mt-1 text-[var(--ok-text-secondary)]">
                {{ lineTokens.translationText }}
              </div>
            </div>
          </div>
        </div>

        <!-- Token cards grid -->
        <div class="grid auto-rows-min grid-cols-2 gap-2 pb-4 sm:grid-cols-3">
          <button
            v-for="(token, index) in displayableTokens"
            :key="`${token.surface}-${index}`"
            class="group flex cursor-pointer flex-col rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)] p-3 text-left transition-colors duration-200 hover:border-[color-mix(in_srgb,var(--ok-brand-text)_45%,transparent)] hover:bg-[var(--ok-surface-3)]"
            :class="hasAnyReading ? 'min-h-[96px]' : ''"
            :title="tokenTitle(token)"
            @click="(e) => openTokenPopup(token, e)"
          >
            <!-- Reading (hiragana or pinyin) -->
            <div v-if="hasAnyReading" class="mb-0.5 h-4 text-xs text-[var(--ok-token-reading)]">
              {{ token.reading || '' }}
            </div>

            <!-- Surface + 原形（仅实词类/缩略代词活用词；同形词/助词不显示） -->
            <div class="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
              <span class="text-xl font-semibold text-[var(--ok-text-primary)]">{{ token.surface }}</span>
              <span v-if="showBaseForm(token)" class="min-w-0 break-words text-xs text-[var(--ok-text-secondary)]">
                <span class="text-[var(--ok-text-muted)]">→</span> {{ token.base }}
              </span>
            </div>

            <!-- POS 徽标：mt-auto 底部对齐；pt-1.5 保证与内容约 10px -->
            <div v-if="token.pos" :class="hasAnyReading ? 'mt-auto pt-1.5' : 'mt-2'">
              <div class="inline-block rounded-full px-2 py-0.5 text-[10px]" :class="posCategoryChipClass(token.pos)">
                {{ formatPosLabel(token.pos, token.lang) }}
              </div>
            </div>
          </button>
        </div>
      </div>
    </div>

    <!-- Word Detail Popup -->
    <WordDetailPopup
      v-if="isWordPopupVisible"
      :selected-token="selectedToken"
      :word-detail="wordDetail"
      :is-loading="isLoadingWordDetail"
      :position="wordPopupPosition"
      :can-create-card="canCreateCard"
      @close="closeWordPopup"
      @create-card="createCard"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { ChevronDown, LoaderCircle, Square, TriangleAlert, Volume2 } from '@lucide/vue';
import type { LineTokensResponse, TokenDetail, WordDetailResponse } from '@shared/types/tokenization.js';
import { isTtsLanguage, type TtsLanguage } from '@shared/types/tts.js';
import {
  formatPosLabel,
  hasAnyTokenReading,
  isDisplayableToken,
  posCategoryChipClass,
  showBaseForm,
  tokenTitle
} from '../utils/tokenDisplay.js';
import { useTtsPlayer } from '../composables/useTtsPlayer.js';
import { useTokenizerDictionaries } from '../composables/useTokenizerDictionaries.js';
import { languageLabel, ttsDisconnectedHint, ttsStopLabel } from '../utils/displayLabels.js';
import { useSlidingTabIndicator } from '../composables/useSlidingTabIndicator.js';
import type { WordPopupOrigin } from '../composables/useWordDetailPopup.js';
import type { TokenizationEmptyState } from '../types/ui.js';
import { hasParagraphRomaji, hasParagraphTranslation } from '../utils/lyricToggleAvailability.js';
import type { ParagraphTokenLine, TokenizationViewMode } from '../utils/paragraphTokenization.js';
import ParagraphTokenizationView from './ParagraphTokenizationView.vue';
import WordDetailPopup from './WordDetailPopup.vue';

interface Point {
  x: number;
  y: number;
}

interface Props {
  songId: string;
  lineTokens: LineTokensResponse | null;
  isLoadingTokens: boolean;
  tokensError: string;
  emptyState: TokenizationEmptyState;
  /** 顶部文本控件控制的「当前行卡片」整块显隐（音频/视频共用同一个偏好，R5.3）。 */
  showSentenceBox: boolean;
  toggleSentenceBox: () => void;
  viewMode: TokenizationViewMode;
  activeTabMode?: TokenizationViewMode;
  canSwitchToParagraph: boolean;
  paragraphLines: ParagraphTokenLine[];
  isParagraphLoading: boolean;
  furiganaEnabled: boolean;
  showParagraphTranslation: boolean;
  showParagraphRomaji: boolean;
  paragraphPreviewDisabled: boolean;
  paragraphPreviewingLineId: string | null;
  isParagraphLinesHidden?: boolean;
  isLineViewHidden?: boolean;
  requestViewMode: (mode: TokenizationViewMode) => void;
  toggleParagraphTranslation: () => void;
  toggleParagraphRomaji: () => void;
  playParagraphLine: (lineId: string) => void;
  selectedToken: TokenDetail | null;
  wordDetail: WordDetailResponse | null;
  isLoadingWordDetail: boolean;
  isWordPopupVisible: boolean;
  wordPopupPosition: Point;
  openWordPopup: (token: TokenDetail, event: MouseEvent, origin?: WordPopupOrigin) => void;
  closeWordPopup: () => void;
  canCreateCard: boolean;
  createCard: () => void;
}

const props = defineProps<Props>();
const { t } = useI18n();

const viewToggleRef = ref<HTMLElement | null>(null);
const activeToggleMode = computed(() => props.activeTabMode ?? props.viewMode);
const viewToggleIndicator = useSlidingTabIndicator({
  containerRef: viewToggleRef,
  activeKey: () => activeToggleMode.value,
  isReducedMotion: () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
});

const activeParagraphTokenKey = ref<string | null>(null);

watch(
  () => props.isWordPopupVisible,
  (visible) => {
    if (!visible) {
      activeParagraphTokenKey.value = null;
    }
  }
);

watch(
  () => props.songId,
  () => {
    activeParagraphTokenKey.value = null;
  }
);

const TOKENIZATION_EMPTY_KEYS: Record<TokenizationEmptyState, string> = {
  'no-song': 'emptyNoSong',
  'lyrics-loading': 'emptyLyricsLoading',
  'no-lyrics': 'emptyNoLyrics',
  'waiting-line': 'emptyWaitingLine',
  'no-tokens': 'emptyNoTokens'
};

const emptyMessage = computed(() => t(`lyrics.tokenization.${TOKENIZATION_EMPTY_KEYS[props.emptyState]}`));

/**
 * 点词块的打开入口：补上「这首歌的哪一行」—— 词卡据此显示制卡按钮并把命中行交给 Anki。
 * 词元区只在 `lineTokens` 有值时渲染，但仍保留非空判据，避免类型上依赖模板分支。
 */
const openTokenPopup = (token: TokenDetail, event: MouseEvent) => {
  if (!props.lineTokens) {
    return;
  }
  props.openWordPopup(token, event, { songId: props.lineTokens.songId, lineTime: props.lineTokens.time });
};

const openParagraphTokenPopup = (token: TokenDetail, line: ParagraphTokenLine, tokenKey: string, event: MouseEvent) => {
  if (!props.songId) {
    return;
  }
  activeParagraphTokenKey.value = tokenKey;
  props.openWordPopup(token, event, { songId: props.songId, lineTime: line.time });
};

// 展示口径统一在 utils/tokenDisplay.ts（与分词调试页共用同一判定）。
const canShowParagraphTranslation = computed(() => hasParagraphTranslation(props.paragraphLines));
const canShowParagraphRomaji = computed(() => hasParagraphRomaji(props.paragraphLines));
const displayableTokens = computed(() => props.lineTokens?.tokens.filter(isDisplayableToken) ?? []);
const hasAnyReading = computed(() => hasAnyTokenReading(displayableTokens.value));

const lineLanguage = computed<TtsLanguage | null>(() => {
  const language = props.lineTokens?.language;
  return isTtsLanguage(language) ? language : null;
});

// 词典未安装时明确告知，避免把「没有 token」误读成「这句没有可分析内容」。
// 只做只读展示：下载/选用仍只在设置页发生。
const dictionaryStatus = useTokenizerDictionaries();
const missingDictionaryLanguageLabel = computed(() => {
  const lang = props.lineTokens?.language;
  if (lang === 'ja') {
    const current = dictionaryStatus.items.value.find((item) => item.id === dictionaryStatus.jaState.value.effective);
    return current && !current.usable ? languageLabel('ja') : '';
  }
  if (lang === 'zh') {
    const current = dictionaryStatus.items.value.find((item) => item.id === dictionaryStatus.zhState.value.effective);
    return current && !current.usable ? languageLabel('zh') : '';
  }
  if (lang === 'ko') {
    const current = dictionaryStatus.items.value.find((item) => item.language === 'ko');
    return current && !current.usable ? languageLabel('ko') : '';
  }
  return '';
});

// ── 整句朗读（TTS，ADR-0034 插曲的第二个触发源）──────────────────────────────
// 合成文本 = 歌词原文整行（design 决策 1）；key 按「歌曲 + 行时间」稳定，换行即换 key。
const tts = useTtsPlayer();

/** 面板卸载（关面板 / 切左栏页签）时收尾自己发起的朗读用；与弹窗同理，不能依赖卸载时的 props。 */
let activeLineSpeakKey = '';

const lineSpeakKey = computed(() =>
  props.lineTokens ? `line:${props.lineTokens.songId}:${props.lineTokens.time}` : ''
);
const isLineSynthesizing = computed(
  () => lineSpeakKey.value !== '' && tts.synthesizingKey.value === lineSpeakKey.value
);
const isLineSpeaking = computed(() => lineSpeakKey.value !== '' && tts.playingKey.value === lineSpeakKey.value);
const lineSpeakDisabled = computed(
  () => !lineLanguage.value || !props.lineTokens?.rawText.trim() || tts.isEngineOffline(lineLanguage.value)
);
const lineSpeakTitle = computed(() => {
  if (!lineLanguage.value) {
    return t('lyrics.tokenization.ttsUnsupportedLanguage');
  }
  if (tts.isEngineOffline(lineLanguage.value)) {
    return ttsDisconnectedHint();
  }
  if (isLineSpeaking.value || isLineSynthesizing.value) {
    return ttsStopLabel();
  }
  return t('lyrics.tokenization.ttsReadThisLine');
});

const onSpeakLine = (): void => {
  if (!lineLanguage.value) {
    return;
  }
  activeLineSpeakKey = lineSpeakKey.value;
  void tts.speak(props.lineTokens?.rawText ?? '', lineSpeakKey.value, 'line', lineLanguage.value);
};

onMounted(() => {
  // 面板挂载时对齐一次引擎在线状态（按钮置灰判据）。
  void tts.refreshEngineState(lineLanguage.value ?? undefined);
  void dictionaryStatus.load();
});

onUnmounted(() => {
  // 面板被收走时停掉自己发起的整句朗读；插曲记录由组合根的 abandon 路径清理（不恢复）。
  tts.stopKey(activeLineSpeakKey);
});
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

.token-view-indicator--animated {
  transition:
    transform 220ms cubic-bezier(0.22, 1, 0.36, 1),
    width 220ms cubic-bezier(0.22, 1, 0.36, 1);
}

@media (prefers-reduced-motion: reduce) {
  .token-view-indicator--animated {
    transition: none;
  }
}
</style>
