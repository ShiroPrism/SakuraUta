<template>
  <Teleport to="body">
    <!-- Backdrop -->
    <div class="fixed inset-0 z-[60] bg-black/30" @click="emit('close')"></div>

    <!-- Popup -->
    <div
      ref="popupRef"
      class="ok-scroll fixed z-[70] max-h-[70vh] w-[360px] max-w-[90vw] select-text overflow-y-auto rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)] shadow-[0_16px_48px_rgba(0,0,0,0.42)]"
      :style="popupStyle"
    >
      <!-- Header: surface + reading + actions -->
      <div class="px-4 pb-3 pt-5">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0 flex-1">
            <div class="break-words text-2xl font-bold leading-tight text-[var(--ok-text-primary)]">
              {{ selectedToken?.surface }}
            </div>
            <div
              v-if="selectedToken?.reading || selectedToken?.romaji"
              class="mt-1 flex items-baseline gap-2 text-[13px]"
            >
              <span v-if="selectedToken?.reading" class="text-[var(--ok-token-reading)]">
                {{ selectedToken.reading }}
              </span>
              <span v-if="selectedToken?.reading && selectedToken?.romaji" class="text-[var(--ok-text-muted)]">·</span>
              <span v-if="selectedToken?.romaji" class="text-[var(--ok-token-romaji)]">
                {{ selectedToken.romaji }}
              </span>
            </div>
          </div>
          <button
            v-if="ttsLanguage"
            class="mt-0.5 grid h-7 w-7 shrink-0 cursor-pointer select-none place-items-center rounded-full bg-[var(--ok-surface-3)] text-[var(--ok-text-secondary)] transition-colors duration-[var(--ok-motion-quick)] hover:bg-[var(--ok-surface-active)] hover:text-[var(--ok-text-primary)] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-[var(--ok-surface-3)] disabled:hover:text-[var(--ok-text-secondary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
            :disabled="speakDisabled"
            :title="speakTitle"
            :aria-label="speakTitle"
            @click="onSpeak"
          >
            <LoaderCircle v-if="isSynthesizing" class="h-4 w-4 animate-spin" />
            <Square v-else-if="isSpeaking" class="h-3.5 w-3.5" />
            <Volume2 v-else class="h-4 w-4" />
          </button>
        </div>

        <!-- Chips: base form + POS（Anki 固定在行右） -->
        <div v-if="hasChips || canCreateCard" class="mt-1 flex items-center justify-between gap-3">
          <div v-if="hasChips" class="flex min-w-0 flex-wrap items-center gap-1.5">
            <span
              v-if="hasBaseFormChip && selectedToken"
              class="inline-flex items-center gap-1 rounded-md border border-[var(--ok-border)] bg-[var(--ok-surface-3)] px-2 py-0.5 text-[11px] text-[var(--ok-text-secondary)]"
            >
              <span class="text-[var(--ok-text-muted)]">{{ t('lyrics.popup.baseForm') }}</span>
              <span class="font-medium text-[var(--ok-text-primary)]">{{ selectedToken.base }}</span>
            </span>
            <span
              v-if="selectedToken?.pos"
              class="inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium"
              :class="posCategoryChipClass(selectedToken?.pos)"
              :title="selectedToken.pos"
            >
              {{ formatPosLabel(selectedToken.pos, selectedToken.lang) }}
            </span>
          </div>
          <button
            v-if="canCreateCard"
            type="button"
            class="inline-flex h-8 shrink-0 cursor-pointer select-none items-center gap-1.5 rounded-lg bg-[var(--ok-brand)] px-3 text-xs font-semibold text-[var(--ok-brand-foreground)] transition-colors duration-[var(--ok-motion-quick)] hover:bg-[var(--ok-brand-hover)] active:bg-[var(--ok-brand-active)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
            :title="t('lyrics.popup.createCardTitle')"
            :aria-label="t('lyrics.popup.createCardTitle')"
            @click="emit('create-card')"
          >
            <Layers class="h-3.5 w-3.5" />
            <span>{{ t('lyrics.popup.ankiButton') }}</span>
          </button>
        </div>
      </div>

      <!-- Body -->
      <div v-if="isLoading" class="px-4 pb-5 pt-1 text-center text-sm text-[var(--ok-text-secondary)]">
        {{ t('lyrics.popup.loading') }}
      </div>
      <div v-else-if="wordDetail?.results && wordDetail.results.length > 0" class="space-y-4 px-4 pb-4">
        <div v-for="result in wordDetail.results" :key="result.dictionaryId" class="space-y-2">
          <!-- Dictionary group caption -->
          <div class="flex items-center gap-1.5 px-1 text-[11px] text-[var(--ok-text-muted)]">
            <BookOpen class="h-3 w-3 shrink-0" />
            <span class="font-medium">{{ result.dictionaryTitle }}</span>
            <span v-if="result.entries.length > 1" class="text-[var(--ok-text-muted)]">
              {{ t('lyrics.popup.entryCount', { count: result.entries.length }) }}
            </span>
          </div>

          <!-- Entry cards -->
          <div
            v-for="entry in result.entries"
            :key="entry.id"
            class="overflow-hidden rounded-lg border"
            :class="entry.matchRank === 0 ? 'border-[var(--ok-brand-muted)]' : 'border-[var(--ok-border)]'"
          >
            <!-- Entry header: expression + reading + exact-match badge -->
            <div
              class="flex items-baseline gap-2 px-3 py-2"
              :class="entry.matchRank === 0 ? 'bg-[var(--ok-brand-subtle)]' : 'bg-[var(--ok-surface-3)]'"
            >
              <span class="text-sm font-semibold leading-snug text-[var(--ok-text-primary)]">
                {{ entry.expression }}
              </span>
              <span
                v-if="entry.reading && entry.reading !== entry.expression"
                class="text-[11px] text-[var(--ok-text-secondary)]"
              >
                {{ entry.reading }}
              </span>
              <span
                v-if="entry.matchRank === 0"
                class="ml-auto inline-flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px] font-medium text-[var(--ok-brand-text)]"
              >
                <Check class="h-3 w-3" />
                {{ t('lyrics.popup.exactMatch') }}
              </span>
              <!-- 词条级朗读：每个词典词条各自可读，合成文本 = 该词条的 reading（无则 expression）。 -->
              <button
                v-if="ttsLanguage"
                class="grid h-6 w-6 shrink-0 cursor-pointer place-items-center self-center rounded-md bg-[var(--ok-surface-2)] text-[var(--ok-text-secondary)] transition-colors hover:bg-[var(--ok-surface-active)] hover:text-[var(--ok-text-primary)] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-[var(--ok-surface-2)] disabled:hover:text-[var(--ok-text-secondary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
                :class="entry.matchRank === 0 ? 'ml-2' : 'ml-auto'"
                :disabled="entrySpeakDisabled(entry)"
                :title="entrySpeakTitle(entry)"
                :aria-label="entrySpeakTitle(entry)"
                @click.stop="onSpeakEntry(entry)"
              >
                <LoaderCircle v-if="isEntrySynthesizing(entry)" class="h-3.5 w-3.5 animate-spin" />
                <Square v-else-if="isEntrySpeaking(entry)" class="h-3 w-3" />
                <Volume2 v-else class="h-3.5 w-3.5" />
              </button>
            </div>

            <!-- Sandboxed glossary (paper surface, auto height) -->
            <iframe
              :srcdoc="entry.glossaryHtml"
              sandbox="allow-same-origin"
              :title="t('lyrics.popup.glossaryTitle')"
              class="block h-12 w-full border-0"
              @load="onGlossaryFrameLoad"
            />
          </div>
        </div>
      </div>

      <!-- No entries found -->
      <div v-else class="px-4 pb-5 pt-1 text-center">
        <p class="text-sm text-[var(--ok-text-muted)]">{{ t('lyrics.popup.notFound') }}</p>
        <p class="mt-1 text-[11px] text-[var(--ok-text-muted)]">{{ t('lyrics.popup.importHint') }}</p>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, ref, onMounted, onUnmounted, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { BookOpen, Check, Layers, LoaderCircle, Square, Volume2 } from '@lucide/vue';
import type { TokenDetail, WordDetailEntry, WordDetailResponse } from '@shared/types/tokenization.js';
import { isTtsLanguage, type TtsLanguage } from '@shared/types/tts.js';
import { formatPosLabel, posCategoryChipClass } from '../utils/tokenDisplay.js';
import { ttsDisconnectedHint, ttsStopLabel } from '../utils/displayLabels.js';
import { useTtsPlayer } from '../composables/useTtsPlayer.js';

interface Point {
  x: number;
  y: number;
}

interface Props {
  selectedToken: TokenDetail | null;
  wordDetail: WordDetailResponse | null;
  isLoading: boolean;
  position: Point;
  /** 词元带歌词行出处、且调用方实现了制卡回调时才显示「制卡」按钮。 */
  canCreateCard?: boolean;
}

const props = withDefaults(defineProps<Props>(), { canCreateCard: false });
const { t } = useI18n();
const emit = defineEmits<{
  close: [];
  'create-card': [];
}>();

const popupRef = ref<HTMLElement | null>(null);
const ttsLanguage = computed<TtsLanguage | null>(() => {
  const language = props.selectedToken?.lang;
  return isTtsLanguage(language) ? language : null;
});
const hasBaseFormChip = computed(() => {
  const token = props.selectedToken;
  return Boolean(token?.base && token.base.toLowerCase() !== token.surface.toLowerCase());
});

// ── 单词朗读（TTS，ADR-0034 插曲的第二个触发源）──────────────────────────────
// 合成文本：日语 = token 的 reading 假名（无 reading 退回 surface）；英/中/韩 = surface
// （中文 pinyin / 韩文读音不给 TTS 直接当原文念）。
const tts = useTtsPlayer();

/**
 * 本弹窗发起朗读时用的 key。
 * ⚠️ 关闭路径（`closeWordPopup` / `dismissWordPopup`）会把 `selectedToken` 先置 null 再卸载，
 * 所以卸载时必须用**挂载/点击时捕获**的 key，不能依赖当时的 props —— 否则会留下一段
 * 弹窗已消失却还在响的朗读。
 */
let activeSpeakKey = '';

const speakText = computed(() => {
  const token = props.selectedToken;
  if (!token) {
    return '';
  }
  return (ttsLanguage.value === 'ja' ? token.reading || token.surface || '' : token.surface || '').trim();
});
const speakKey = computed(() =>
  props.selectedToken ? `word:${props.selectedToken.surface}:${props.selectedToken.reading ?? ''}` : ''
);
const isSynthesizing = computed(() => speakKey.value !== '' && tts.synthesizingKey.value === speakKey.value);
const isSpeaking = computed(() => speakKey.value !== '' && tts.playingKey.value === speakKey.value);
const speakDisabled = computed(() => !ttsLanguage.value || !speakText.value || tts.isEngineOffline(ttsLanguage.value));
const speakTitle = computed(() => {
  if (!ttsLanguage.value) {
    return t('lyrics.popup.ttsUnsupportedWord');
  }
  if (tts.isEngineOffline(ttsLanguage.value)) {
    return ttsDisconnectedHint();
  }
  if (isSpeaking.value || isSynthesizing.value) {
    return ttsStopLabel();
  }
  return t('lyrics.popup.ttsReadWord');
});

/** 词性/辞书形 chips 是否有内容；Anki 与 chips 同排，无 chips 时单独占右。 */
const hasChips = computed(() => hasBaseFormChip.value || Boolean(props.selectedToken?.pos));

const onSpeak = (): void => {
  if (!ttsLanguage.value) {
    return;
  }
  activeSpeakKey = speakKey.value;
  void tts.speak(speakText.value, speakKey.value, 'word', ttsLanguage.value);
};

// ── 词条级朗读（释义结果里的每个词典词条各一个入口）──────────────────────────
// 口径与单词朗读一致：日语优先 reading，无则 expression；英/中/韩只用 expression。
const entrySpeakKey = (entry: WordDetailEntry): string => `def:${entry.id}`;
const entrySpeakText = (entry: WordDetailEntry): string =>
  (ttsLanguage.value === 'ja' ? entry.reading || entry.expression || '' : entry.expression || '').trim();

const isEntrySpeaking = (entry: WordDetailEntry): boolean => tts.playingKey.value === entrySpeakKey(entry);
const isEntrySynthesizing = (entry: WordDetailEntry): boolean => tts.synthesizingKey.value === entrySpeakKey(entry);

const entrySpeakDisabled = (entry: WordDetailEntry): boolean =>
  !ttsLanguage.value ||
  !entrySpeakText(entry) ||
  (tts.isEngineOffline(ttsLanguage.value) && !isEntrySpeaking(entry) && !isEntrySynthesizing(entry));

const entrySpeakTitle = (entry: WordDetailEntry): string => {
  if (!ttsLanguage.value) {
    return t('lyrics.popup.ttsUnsupportedWord');
  }
  if (!entrySpeakText(entry)) {
    return t('lyrics.popup.ttsEmptyEntry');
  }
  if (isEntrySpeaking(entry) || isEntrySynthesizing(entry)) {
    return ttsStopLabel();
  }
  if (tts.isEngineOffline(ttsLanguage.value)) {
    return ttsDisconnectedHint();
  }
  return t('lyrics.popup.ttsReadEntry', { expression: entry.expression });
};

const onSpeakEntry = (entry: WordDetailEntry): void => {
  const key = entrySpeakKey(entry);
  const text = entrySpeakText(entry);
  if (!key || !text) {
    return;
  }
  if (!ttsLanguage.value) {
    return;
  }
  // 卸载时按这个 key 收尾（弹窗关闭 = 本次朗读的上下文收走）。
  activeSpeakKey = key;
  void tts.speak(text, key, 'word', ttsLanguage.value);
};

/** App 主题由根组件同步到 <html data-theme>（见 App.vue），弹窗 Teleport 到 body 仍可读取。 */
const isDarkTheme = (): boolean => document.documentElement.dataset.theme !== 'light';

/** 把当前主题同步进沙箱 iframe（same-origin，可写 class；词典 CSS 不动，由文档内置 .ok-dict-dark 反色规则接管）。 */
const applyGlossaryTheme = (frame: HTMLIFrameElement): void => {
  try {
    frame.contentDocument?.documentElement.classList.toggle('ok-dict-dark', isDarkTheme());
  } catch {
    // Cross-origin access failed; keep the default light paper.
  }
};

const rethemeAllGlossaryFrames = (): void => {
  popupRef.value?.querySelectorAll('iframe').forEach((el) => applyGlossaryTheme(el as HTMLIFrameElement));
};

/**
 * Auto-sizes a sandboxed glossary iframe to its content. `allow-same-origin`
 * lets the parent read `contentDocument` (no `allow-scripts`, so dictionary
 * content still cannot run anything) and measure the rendered paper height,
 * replacing the fixed crop with a natural fit.
 */
const onGlossaryFrameLoad = (event: Event): void => {
  const frame = event.currentTarget as HTMLIFrameElement;
  applyGlossaryTheme(frame);
  try {
    const doc = frame.contentDocument;
    if (!doc || !doc.body) return;
    const height = Math.max(doc.documentElement.scrollHeight, doc.body.scrollHeight);
    frame.style.height = `${Math.max(height, 40)}px`;
  } catch {
    // Cross-origin access failed; keep the default height.
  }
};

// Compute popup position, ensuring it stays within viewport
const popupStyle = computed(() => {
  const padding = 16;
  const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 800;
  const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 600;
  const popupWidth = 360;
  const popupMaxHeight = viewportHeight * 0.7;

  let x = props.position.x;
  let y = props.position.y;

  // Ensure popup doesn't go off right edge
  if (x + popupWidth > viewportWidth - padding) {
    x = viewportWidth - popupWidth - padding;
  }

  // Ensure popup doesn't go off left edge
  if (x < padding) {
    x = padding;
  }

  // Ensure popup doesn't go off bottom edge
  if (y + popupMaxHeight > viewportHeight - padding) {
    y = viewportHeight - popupMaxHeight - padding;
  }

  // Ensure popup doesn't go off top edge
  if (y < padding) {
    y = padding;
  }

  return {
    left: `${x}px`,
    top: `${y}px`
  };
});

// Handle escape key
const handleKeydown = (e: KeyboardEvent) => {
  if (e.key === 'Escape') {
    emit('close');
  }
};

// 主题在弹窗打开期间被切换时，实时同步所有已加载的释义 iframe。
let themeObserver: MutationObserver | null = null;

onMounted(() => {
  activeSpeakKey = speakKey.value;
  // 打开弹窗时对齐一次引擎在线状态（按钮置灰判据；设置页启动引擎后再次打开即为最新）。
  void tts.refreshEngineState(ttsLanguage.value ?? undefined);
  document.addEventListener('keydown', handleKeydown);
  themeObserver = new MutationObserver(rethemeAllGlossaryFrames);
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
});

watch(ttsLanguage, (language) => {
  if (language) {
    void tts.refreshEngineState(language);
  }
});

onUnmounted(() => {
  // 弹窗消失 = 本次朗读的上下文收走：停掉自己发起的那段（不碰别的入口发起的朗读）。
  // 插曲的恢复/放弃已由组合根的关闭路径（onAfterClose / onAfterDismiss）决定，
  // 这里 stopKey 触发的 endInterlude 在 dismiss 路径上是无操作（记录已被 abandon 清掉）。
  tts.stopKey(activeSpeakKey);
  document.removeEventListener('keydown', handleKeydown);
  themeObserver?.disconnect();
  themeObserver = null;
});
</script>
