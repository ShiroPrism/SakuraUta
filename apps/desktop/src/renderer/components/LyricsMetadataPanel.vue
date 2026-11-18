<template>
  <div class="flex h-full min-h-0 flex-col overflow-hidden">
    <div
      class="mb-3 rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)] p-3 text-xs text-[var(--ok-text-secondary)]"
    >
      <div class="flex flex-wrap items-center gap-2">
        <span class="text-[11px] uppercase tracking-[0.14em] text-[var(--ok-text-muted)]">显示</span>
        <button
          class="cursor-pointer rounded-full border px-3 py-1.5 transition"
          :class="
            showMetadataTranslation
              ? 'border-[var(--ok-chip-active-border)] bg-[var(--ok-chip-active-bg)] text-[var(--ok-text-primary)]'
              : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)]'
          "
          @click="toggleMetadataTranslation"
        >
          翻译
        </button>
        <button
          class="cursor-pointer rounded-full border px-3 py-1.5 transition"
          :class="
            showMetadataRomaji
              ? 'border-[var(--ok-chip-active-border)] bg-[var(--ok-chip-active-bg)] text-[var(--ok-text-primary)]'
              : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)]'
          "
          @click="toggleMetadataRomaji"
        >
          罗马音
        </button>
        <button
          class="cursor-pointer rounded-full border px-3 py-1.5 transition"
          :class="
            showMetadataTimeline
              ? 'border-[var(--ok-chip-active-border)] bg-[var(--ok-chip-active-bg)] text-[var(--ok-text-primary)]'
              : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)]'
          "
          @click="toggleMetadataTimeline"
        >
          时间轴
        </button>
        <button
          class="cursor-pointer rounded-full border px-3 py-1.5 transition disabled:cursor-not-allowed disabled:border-transparent disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]"
          :class="
            showMetadataTokens
              ? 'border-[var(--ok-chip-active-border)] bg-[var(--ok-chip-active-bg)] text-[var(--ok-text-primary)]'
              : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)]'
          "
          :disabled="!metadataHasTokens && !showMetadataTokens"
          :title="metadataTokensTitle"
          @click="toggleMetadataTokens"
        >
          分词
        </button>

        <span class="ml-2 text-[11px] uppercase tracking-[0.14em] text-[var(--ok-text-muted)]">选择</span>
        <button
          class="cursor-pointer rounded-full border px-3 py-1.5 transition"
          :class="
            isMultiSelectEnabled
              ? 'border-[var(--ok-chip-active-border)] bg-[var(--ok-chip-active-bg)] text-[var(--ok-text-primary)]'
              : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)]'
          "
          @click="toggleMultiSelect"
        >
          多选
        </button>
        <span
          v-if="isMultiSelectEnabled"
          class="rounded-full border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-2.5 py-1 text-[11px] text-[var(--ok-text-muted)]"
        >
          已选 {{ selectedLineKeys.size }} 行
        </span>

        <button
          class="ml-auto inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-3 py-1.5 text-[var(--ok-control-text)] transition hover:bg-[var(--ok-control-hover)]"
          @click="copyDisplayedMetadata"
        >
          <Copy class="h-3.5 w-3.5" />
          {{ metadataCopyLabel }}
        </button>
      </div>

      <div
        v-if="isMultiSelectEnabled"
        class="mt-2 flex flex-wrap items-center gap-2 border-t border-[var(--ok-divider)] pt-2"
      >
        <button
          class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-3 py-1.5 text-[var(--ok-control-text)] transition-colors hover:bg-[var(--ok-control-hover)] disabled:cursor-not-allowed disabled:border-transparent disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]"
          :disabled="selectedLineKeys.size === 0"
          @click="playSelected"
        >
          <Square v-if="isShadowActiveForSelected && !shadowIsLooping" class="h-3.5 w-3.5" />
          <Play v-else class="h-3.5 w-3.5" />
          {{ isShadowActiveForSelected && !shadowIsLooping ? '停止' : '播放所选' }}
        </button>
        <button
          class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-3 py-1.5 text-[var(--ok-control-text)] transition-colors hover:bg-[var(--ok-control-hover)] disabled:cursor-not-allowed disabled:border-transparent disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]"
          :disabled="selectedLineKeys.size === 0"
          @click="loopSelected"
        >
          <Square v-if="isShadowActiveForSelected && shadowIsLooping" class="h-3.5 w-3.5" />
          <Repeat2 v-else class="h-3.5 w-3.5" />
          {{ isShadowActiveForSelected && shadowIsLooping ? '停止循环' : '循环所选' }}
        </button>
        <!-- 朗读（TTS）与上面的原曲动作分组：文案用「朗读」，播放中变「停止朗读」。 -->
        <span class="mx-0.5 h-4 w-px bg-[var(--ok-divider)]" aria-hidden="true"></span>
        <button
          v-if="selectedReadLanguage"
          class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-3 py-1.5 text-[var(--ok-control-text)] transition-colors hover:bg-[var(--ok-control-hover)] disabled:cursor-not-allowed disabled:border-transparent disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]"
          :disabled="readingSelectedDisabled"
          :aria-pressed="isReadingSelected"
          :title="readingSelectedTitle"
          @click="speakSelected"
        >
          <LoaderCircle v-if="isReadingSelectedSynthesizing" class="h-3.5 w-3.5 animate-spin" />
          <Square v-else-if="isReadingSelected" class="h-3.5 w-3.5" />
          <Volume2 v-else class="h-3.5 w-3.5" />
          {{ isReadingSelected ? '停止朗读' : '朗读所选' }}
        </button>
        <button
          class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-3 py-1.5 text-[var(--ok-control-text)] transition-colors hover:bg-[var(--ok-control-hover)] disabled:cursor-not-allowed disabled:border-transparent disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]"
          :disabled="selectedLineKeys.size === 0"
          @click="copySelectedLines"
        >
          <Copy class="h-3.5 w-3.5" />
          {{ selectedCopyLabel }}
        </button>
      </div>
    </div>

    <div
      ref="scrollerRef"
      class="ok-scroll min-h-0 flex-1 overflow-y-auto rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)] p-4 text-[var(--ok-text-primary)]"
      @wheel="markManualScrollIntent"
      @pointerdown="markManualScrollIntent"
      @touchstart="markManualScrollIntent"
    >
      <div v-if="isLoading" class="grid h-full place-items-center text-sm text-[var(--ok-text-secondary)]">
        歌词元信息加载中...
      </div>

      <div
        v-else-if="error"
        class="rounded-[10px] border border-[var(--ok-danger)] bg-[var(--ok-surface-3)] px-4 py-3 text-sm text-[var(--ok-danger)]"
      >
        {{ error }}
      </div>

      <div v-else-if="!metadata" class="grid h-full place-items-center text-sm text-[var(--ok-text-secondary)]">
        当前歌曲没有可显示的歌词文件元信息。
      </div>

      <div v-else class="select-text">
        <header class="border-b border-[var(--ok-divider)] pb-4">
          <div class="flex items-center justify-between gap-3">
            <p class="text-xs font-medium text-[var(--ok-text-secondary)]">歌词来源</p>
            <span class="text-[11px] text-[var(--ok-text-muted)]">只读，可选择复制</span>
          </div>
          <p class="mt-1.5 break-all text-xs leading-5 text-[var(--ok-text-muted)]">{{ metadata.sourcePath }}</p>

          <div v-if="metadata.tags.length > 0" class="mt-4 grid gap-1.5">
            <div
              v-for="tag in metadata.tags"
              :key="`${tag.key}-${tag.rawText}`"
              class="grid grid-cols-[80px_1fr] items-baseline gap-3"
            >
              <span class="text-[11px] text-[var(--ok-text-muted)]">{{ tag.label }}</span>
              <span class="min-w-0 break-words text-sm leading-6 text-[var(--ok-text-primary)]">{{ tag.value }}</span>
            </div>
          </div>
          <p v-else class="mt-3 text-xs text-[var(--ok-text-muted)]">未发现标签元信息。</p>
        </header>

        <section class="mt-5" aria-labelledby="timed-lyrics-heading">
          <div class="mb-3 flex items-end justify-between gap-3">
            <p id="timed-lyrics-heading" class="text-sm font-semibold text-[var(--ok-text-primary)]">时间轴歌词</p>
            <span class="text-[11px] tabular-nums text-[var(--ok-text-muted)]">{{ metadata.entries.length }} 行</span>
          </div>

          <div v-if="metadata.entries.length > 0" class="space-y-2">
            <div
              v-for="(entry, entryIndex) in metadata.entries"
              :key="buildEntryKey(entry, entryIndex)"
              :data-located-entry="isLocatedEntry(entry) ? 'true' : undefined"
              :data-current-entry="isCurrentEntry(entry) ? 'true' : undefined"
              :data-read-entry="isEntryReadActive(entry, entryIndex) ? 'true' : undefined"
              :aria-current="isCurrentEntry(entry) || isLocatedEntry(entry) ? 'true' : undefined"
              class="group rounded-[10px] border px-3 py-2 transition-colors"
              :class="[entryRowClass(entry, entryIndex), isMultiSelectEnabled ? 'cursor-pointer' : '']"
              @click="toggleLineSelection(buildEntryKey(entry, entryIndex))"
            >
              <div class="flex items-start gap-3">
                <label v-if="isMultiSelectEnabled" class="mt-1 flex-shrink-0">
                  <input
                    type="checkbox"
                    class="h-4 w-4 cursor-pointer accent-[var(--ok-brand)]"
                    :checked="selectedLineKeys.has(buildEntryKey(entry, entryIndex))"
                    @click.stop
                    @change="toggleLineSelection(buildEntryKey(entry, entryIndex))"
                  />
                </label>
                <span
                  v-if="showMetadataTimeline"
                  class="w-[72px] flex-shrink-0 pt-0.5 font-mono text-xs tracking-[0.08em]"
                  :class="
                    isCurrentEntry(entry) || isLocatedEntry(entry)
                      ? 'text-[var(--ok-brand-text)]'
                      : 'text-[var(--ok-text-muted)]'
                  "
                  >{{ entry.timestampLabel }}</span
                >
                <div class="min-w-0 flex-1">
                  <!-- 分词模式：按入库词元渲染原文，词元可点开词典；无词元的行走下面的纯文本分支。 -->
                  <TokenPillFlow
                    v-if="renderTokensFor(entry)"
                    :tokens="entry.tokens ?? []"
                    @select="(token, event) => openTokenPopup(entry, token, event)"
                  >
                    <span
                      v-if="isCurrentEntry(entry)"
                      class="inline-flex items-center gap-1 self-center rounded-full border border-[var(--ok-brand-muted)] bg-[var(--ok-surface-2)] px-1.5 py-0.5 text-[11px] leading-none font-normal text-[var(--ok-brand-text)]"
                    >
                      <Volume2 :size="12" aria-hidden="true" />
                      当前句
                    </span>
                    <span
                      v-if="isEntryReadActive(entry, entryIndex)"
                      class="self-center rounded-full border border-[var(--ok-brand-muted)] bg-[var(--ok-surface-2)] px-1.5 py-0.5 text-[11px] leading-none font-normal text-[var(--ok-brand-text)]"
                    >
                      朗读中
                    </span>
                    <span
                      v-else-if="isLocatedEntry(entry)"
                      class="self-center rounded-full border border-[var(--ok-brand-muted)] bg-[var(--ok-surface-2)] px-1.5 py-0.5 text-[11px] leading-none font-normal text-[var(--ok-brand-text)]"
                    >
                      {{ selectedEntryLabel ?? '命中' }}
                    </span>
                  </TokenPillFlow>
                  <p
                    v-else
                    class="whitespace-pre-wrap break-words leading-[26px] font-medium"
                    :class="
                      isCurrentEntry(entry) || isLocatedEntry(entry)
                        ? 'text-[var(--ok-brand-text)]'
                        : 'text-[var(--ok-text-primary)]'
                    "
                  >
                    {{ entry.rawText || ' ' }}
                    <span
                      v-if="isCurrentEntry(entry)"
                      class="ml-2 inline-flex items-center gap-1 align-middle rounded-full border border-[var(--ok-brand-muted)] bg-[var(--ok-surface-2)] px-1.5 py-0.5 text-[11px] leading-none font-normal text-[var(--ok-brand-text)]"
                    >
                      <Volume2 :size="12" aria-hidden="true" />
                      当前句
                    </span>
                    <span
                      v-else-if="isLocatedEntry(entry)"
                      class="ml-2 inline-block rounded-full border border-[var(--ok-brand-muted)] bg-[var(--ok-surface-2)] px-1.5 py-0.5 align-middle text-[11px] leading-none font-normal text-[var(--ok-brand-text)]"
                    >
                      {{ selectedEntryLabel ?? '命中' }}
                    </span>
                    <span
                      v-if="isEntryReadActive(entry, entryIndex)"
                      class="ml-2 inline-block rounded-full border border-[var(--ok-brand-muted)] bg-[var(--ok-surface-2)] px-1.5 py-0.5 align-middle text-[11px] leading-none font-normal text-[var(--ok-brand-text)]"
                    >
                      朗读中
                    </span>
                  </p>
                  <p
                    v-if="showMetadataRomaji && entry.romajiText"
                    class="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-[var(--ok-text-secondary)]"
                  >
                    {{ entry.romajiText }}
                  </p>
                  <p
                    v-if="showMetadataTranslation && entry.translationText"
                    class="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-[var(--ok-text-secondary)]"
                  >
                    {{ entry.translationText }}
                  </p>
                </div>
                <div class="ml-2 flex flex-shrink-0 items-center gap-1 opacity-60 transition group-hover:opacity-100">
                  <button
                    class="grid h-7 w-7 cursor-pointer place-items-center rounded-md border text-[var(--ok-text-primary)] transition"
                    :class="
                      shadowActiveKey === buildEntryKey(entry, entryIndex) && !shadowIsLooping
                        ? 'border-[color-mix(in_srgb,var(--ok-brand-text)_58%,transparent)] bg-[var(--ok-brand-subtle)] text-[var(--ok-brand-text)]'
                        : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] hover:bg-[var(--ok-control-hover)]'
                    "
                    :title="
                      shadowActiveKey === buildEntryKey(entry, entryIndex) && !shadowIsLooping ? '停止播放' : '播放此句'
                    "
                    :aria-label="
                      shadowActiveKey === buildEntryKey(entry, entryIndex) && !shadowIsLooping ? '停止播放' : '播放此句'
                    "
                    @click.stop="playSingleLineForEntry(entry, entryIndex)"
                  >
                    <Square
                      v-if="shadowActiveKey === buildEntryKey(entry, entryIndex) && !shadowIsLooping"
                      class="h-3.5 w-3.5"
                    />
                    <Play v-else class="h-3.5 w-3.5" />
                  </button>
                  <button
                    class="grid h-7 w-7 cursor-pointer place-items-center rounded-md border text-[var(--ok-text-primary)] transition"
                    :class="
                      shadowActiveKey === buildEntryKey(entry, entryIndex) && shadowIsLooping
                        ? 'border-[color-mix(in_srgb,var(--ok-brand-text)_58%,transparent)] bg-[var(--ok-brand-subtle)] text-[var(--ok-brand-text)]'
                        : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] hover:bg-[var(--ok-control-hover)]'
                    "
                    :title="
                      shadowActiveKey === buildEntryKey(entry, entryIndex) && shadowIsLooping ? '停止循环' : '循环此句'
                    "
                    :aria-label="
                      shadowActiveKey === buildEntryKey(entry, entryIndex) && shadowIsLooping ? '停止循环' : '循环此句'
                    "
                    @click.stop="loopSingleLineForEntry(entry, entryIndex)"
                  >
                    <Square
                      v-if="shadowActiveKey === buildEntryKey(entry, entryIndex) && shadowIsLooping"
                      class="h-3.5 w-3.5"
                    />
                    <Repeat2 v-else class="h-3.5 w-3.5" />
                  </button>
                  <!-- 朗读（TTS）与原曲动作用分隔线分组：图标（Volume2 vs Play）、文案（朗读 vs 播放）双重区分。 -->
                  <span class="mx-0.5 h-4 w-px bg-[var(--ok-divider)]" aria-hidden="true"></span>
                  <button
                    v-if="entryLanguage(entry)"
                    class="grid h-7 w-7 cursor-pointer place-items-center rounded-md border transition disabled:cursor-not-allowed disabled:border-transparent disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]"
                    :class="readButtonClass(entry, entryIndex)"
                    :disabled="entryReadDisabled(entry, entryIndex)"
                    :title="readButtonTitle(entry, entryIndex)"
                    :aria-label="readButtonTitle(entry, entryIndex)"
                    @click.stop="toggleEntrySpeak(entry, entryIndex)"
                  >
                    <LoaderCircle v-if="isEntryReadSynthesizing(entry, entryIndex)" class="h-3.5 w-3.5 animate-spin" />
                    <Square v-else-if="isEntryReadActive(entry, entryIndex)" class="h-3.5 w-3.5" />
                    <Volume2 v-else class="h-3.5 w-3.5" />
                  </button>
                  <button
                    class="grid h-7 w-7 cursor-pointer place-items-center rounded-md border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] transition hover:bg-[var(--ok-control-hover)]"
                    :title="perLineCopyLabel[buildEntryKey(entry, entryIndex)] ?? '复制此句'"
                    :aria-label="perLineCopyLabel[buildEntryKey(entry, entryIndex)] ?? '复制此句'"
                    @click.stop="copyLine(entry, entryIndex)"
                  >
                    <Check v-if="perLineCopyLabel[buildEntryKey(entry, entryIndex)] === '已复制'" class="h-3.5 w-3.5" />
                    <Copy v-else class="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>
          <p v-else class="text-sm text-[var(--ok-text-secondary)]">未发现带时间轴的歌词内容。</p>
        </section>
      </div>
    </div>

    <WordDetailPopup
      v-if="isWordPopupVisible"
      :selected-token="selectedWordToken"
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
import { ref, watch, computed, nextTick, onBeforeUnmount, onDeactivated, onMounted } from 'vue';
import { Check, Copy, LoaderCircle, Play, Repeat2, Square, Volume2 } from '@lucide/vue';
import type { AnkiModalTarget } from '@shared/types/anki.js';
import { isTtsLanguage, type TtsLanguage } from '@shared/types/tts.js';
import type { TokenDetail } from '@shared/types/tokenization.js';
import { useScrollRestore } from '../composables/useScrollRestore.js';
import { useTtsPlayer, type TtsSpeechLine } from '../composables/useTtsPlayer.js';
import { useWordDetailPopup } from '../composables/useWordDetailPopup.js';
import { cancelSmoothScroll, smoothScrollTo } from '../utils/smoothScroll.js';
import { buildSelectedLineSegments } from '../utils/lyricLines.js';
import TokenPillFlow from './tokenizer/TokenPillFlow.vue';
import WordDetailPopup from './WordDetailPopup.vue';
import type { LyricsFileMetadata, LyricsMetadataEntry } from '../composables/useLyricsMetadata.js';

interface Props {
  metadata: LyricsFileMetadata | null;
  isLoading: boolean;
  error: string;
  showMetadataTranslation: boolean;
  showMetadataRomaji: boolean;
  showMetadataTimeline: boolean;
  showMetadataTokens: boolean;
  toggleMetadataTranslation: () => void;
  toggleMetadataRomaji: () => void;
  toggleMetadataTimeline: () => void;
  toggleMetadataTokens: () => void;
  // shadow reading
  isShadowPlaying: boolean;
  shadowActiveKey: string;
  shadowIsLooping: boolean;
  playSingleLine: (startSec: number, endSec: number | null, key: string) => void;
  loopSingleLine: (startSec: number, endSec: number | null, key: string) => void;
  playMultipleSegments: (segments: { start: number; end: number | null }[], key: string) => void;
  loopMultipleSegments: (segments: { start: number; end: number | null }[], key: string) => void;
  stopShadowReading: () => void;
  /**
   * 词卡（释义弹窗）的插曲回调（ADR-0034）。面板不自己暂停播放 —— 这三个动作由组合根从
   * 唯一的 `usePlaybackInterlude` 实例派生，与分词页签的词卡共用同一条释义暂停。
   */
  onWordPopupOpen: () => void;
  onWordPopupClose: () => void;
  onWordPopupDismiss: () => void;
  /** 词卡里的「制卡」：交给组合根的单实例 Anki 弹窗。 */
  openAnkiModal: (target: AnkiModalTarget) => void;
  /** 播放面板右栏切到别的页签时为 false；SearchView 恒为 active（不传）。 */
  isActive?: boolean;
  /**
   * 当前媒体是否在播。播放跟随只在**播放中**生效：暂停时进入本面板要保持原滚动位置
   * （静态阅读面与「滚动歌词」实时跟随面的功能差异）。
   */
  isPlaying?: boolean;
  /**
   * 需要定位并高亮的条目时间。搜索上下文传入命中句时间；不传（全屏播放面板的用法）时不定位。
   */
  selectedEntryTime?: number | null;
  /** 定位条目的标记文本 —— a11y 要求不能只靠颜色表达，故给一个文字/位置线索。 */
  selectedEntryLabel?: string;
  /**
   * 播放上下文的当前行时间。只有全屏播放面板传入；搜索页必须保持 undefined（ADR-0023）。
   */
  currentLineTime?: number | null;
}

const props = defineProps<Props>();
const metadataCopyLabel = ref('复制');
const selectedCopyLabel = ref('复制所选');
const isMultiSelectEnabled = ref(false);
const selectedLineKeys = ref<Set<string>>(new Set());
const perLineCopyLabel = ref<Record<string, string>>({});

/**
 * 「分词」开关的可用性：整首至少要有一行带入库词元，否则按纯文本降级
 * （远程曲目 / 非日语 / 未建索引都落在这里）。
 */
const metadataHasTokens = computed(() => props.metadata?.entries.some((entry) => entry.tokens?.length) ?? false);

const metadataTokensTitle = computed(() =>
  metadataHasTokens.value ? '按词元显示原文，点击词元查词典' : '当前歌曲没有可用的学习分词（仅日语支持）'
);

/** 只有开关打开且该行确有词元时才走词块渲染，其余行保持纯文本。 */
const renderTokensFor = (entry: LyricsMetadataEntry): boolean =>
  props.showMetadataTokens && (entry.tokens?.length ?? 0) > 0;

// 面板自己的词卡实例：弹窗状态属于这一面的消费方，但释义暂停不在这里实现 ——
// 回调一律用箭头包装（props 是响应式的，不要在 setup 时把父级函数值捕获下来）。
const {
  selectedToken: selectedWordToken,
  wordDetail,
  isLoadingWordDetail,
  isWordPopupVisible,
  wordPopupPosition,
  canCreateCard,
  openWordPopup,
  closeWordPopup,
  dismissWordPopup,
  createCard
} = useWordDetailPopup({
  onBeforeOpen: () => props.onWordPopupOpen(),
  onAfterClose: () => props.onWordPopupClose(),
  onAfterDismiss: () => props.onWordPopupDismiss(),
  onCreateCard: (target) => props.openAnkiModal(target)
});

const openTokenPopup = (entry: LyricsMetadataEntry, token: TokenDetail, event: MouseEvent) => {
  // 点词元只开词卡，不得顺带切换整行多选 —— 行上的点击才是多选。
  event.stopPropagation();
  if (!props.metadata) {
    return;
  }
  void openWordPopup(token, event, { songId: props.metadata.songId, lineTime: entry.time });
};

const SELECTED_MULTI_KEY = '__selected__';

const buildEntryKey = (entry: { time: number; rawText: string }, index: number) =>
  `${entry.time.toFixed(3)}:${index}:${entry.rawText}`;

/* ── 定位条目（搜索上下文）───────────────────────────────────────────────────
 * 命中句与元信息条目的时间同源，正常情况下逐位相等；容差只为避免最后一位往返差异
 * 让高亮静默消失（与 utils/lyricLines.ts 的匹配容差同值）。
 */
const LOCATED_TIME_EPSILON = 0.005;

const isLocatedEntry = (entry: { time: number }): boolean =>
  props.selectedEntryTime !== null &&
  props.selectedEntryTime !== undefined &&
  Math.abs(entry.time - props.selectedEntryTime) <= LOCATED_TIME_EPSILON;

const isCurrentEntry = (entry: { time: number }): boolean =>
  props.currentLineTime !== null &&
  props.currentLineTime !== undefined &&
  Math.abs(entry.time - props.currentLineTime) <= LOCATED_TIME_EPSILON;

/**
 * 行容器的状态样式。
 *
 * 四种互不相同的含义，不能只靠颜色区分（PRODUCT.md 的无障碍要求）：
 * - **定位条目 / 当前播放行**：`--ok-brand-subtle` 洗层 + 1px `--ok-brand-muted` 边 + 品牌色文本；
 *   定位条目带「命中」标记，当前播放行带 Volume2 +「当前句」标记。
 * - **多选选中**：同一洗层但无边，靠复选框作非颜色线索
 * - 其余：1px `--ok-divider` 边、透明底
 * 依据 DESIGN.md「选中/激活 = brand-subtle 底 + brand-text 文本 + 可选 1px brand-muted 边，不用彩色侧边竖条」。
 */
const entryRowClass = (entry: { time: number; rawText: string }, index: number) => {
  // 朗读（TTS）活动行的优先级最高：此刻听到的就是它，不能与「原曲当前句」混淆。
  if (isEntryReadActive(entry, index)) {
    return 'border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)]';
  }
  if (isCurrentEntry(entry) || isLocatedEntry(entry)) {
    return 'border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)]';
  }
  if (selectedLineKeys.value.has(buildEntryKey(entry, index))) {
    return 'border-[color-mix(in_srgb,var(--ok-brand-text)_45%,transparent)] bg-[var(--ok-brand-subtle)]';
  }
  return 'border-[var(--ok-divider)] bg-transparent';
};

const scrollerRef = ref<HTMLDivElement | null>(null);
useScrollRestore(scrollerRef);
/** 用户自己滚动过就不再自动定位，避免和用户抢滚动（定位 / 朗读跟随共用）。 */
let hasManualScrollIntent = false;
/**
 * 播放跟随的手动滚动抑制窗口。
 *
 * 与上面的永久标记刻意分开：定位 / 朗读是「一次性目标」，而播放是持续跟随面 ——
 * 用户滚一下就想读完眼前内容，窗口过后应重新回到正在播的句子（component-guidelines
 * 的「带时限意图窗」；只认真实输入事件，见 markManualScrollIntent）。
 */
const PLAYBACK_FOLLOW_RESUME_MS = 1200;
let playbackFollowPausedUntil = 0;
let centeringTimers: number[] = [];
let playbackCenteringTimers: number[] = [];
/** 与目标位置的容差：小于它就认为"已经到位"，不做无谓的动画。 */
const CENTER_TOLERANCE_PX = 6;

const clearPlaybackCenteringTimers = () => {
  for (const timer of playbackCenteringTimers) {
    window.clearTimeout(timer);
  }
  playbackCenteringTimers = [];
};

const clearCenteringTimers = () => {
  for (const timer of centeringTimers) {
    window.clearTimeout(timer);
  }
  centeringTimers = [];
};

/** 把目标行滚到面板可视区中部（原生 smooth scrollTo 在此渲染器里无效，走既有动画助手）。 */
const centerEntry = (selector: string) => {
  const scroller = scrollerRef.value;
  if (!scroller) {
    return;
  }
  const target = scroller.querySelector<HTMLElement>(selector);
  if (!target) {
    return;
  }

  const scrollerRect = scroller.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const targetTopInScroller = targetRect.top - scrollerRect.top + scroller.scrollTop;
  const desiredTop = targetTopInScroller - (scroller.clientHeight - targetRect.height) / 2;
  const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  const clampedTop = Math.min(Math.max(0, desiredTop), maxTop);

  // 已经到位就别再动它 —— 重试与"开关切换后复查"都会走到这里。
  if (Math.abs(scroller.scrollTop - clampedTop) <= CENTER_TOLERANCE_PX) {
    return;
  }

  cancelSmoothScroll(scroller);
  smoothScrollTo(scroller, clampedTop);
};

const centerLocatedEntry = () => centerEntry('[data-located-entry="true"]');

/** 播放跟随的目标是「当前句」；用户刚滚过的窗口内、以及暂停时都不抢滚动。 */
const centerCurrentEntry = () => {
  // 暂停时不跟随：本面板是静态阅读面，进入/停留都要保持用户自己的滚动位置
  // （这正是与「滚动歌词」实时跟随面的功能差异）。
  if (props.isPlaying !== true) {
    return;
  }
  if (Date.now() < playbackFollowPausedUntil) {
    return;
  }
  centerEntry('[data-current-entry="true"]');
};

/**
 * 定位安排：立刻一次 + 两次延时重试。
 *
 * 条目高度不是一次到位的 —— 元信息/罗马音与显示开关都会改变行高。只滚一次就会在
 * 行高变化后偏离目标，表现成"有时没滑到对应项"。
 * 重试是廉价的（已到位直接返回），且是**有界**的两次，不是轮询。
 */
const scheduleCenterLocatedEntry = () => {
  clearCenteringTimers();
  void nextTick(() => {
    if (!hasManualScrollIntent) {
      centerLocatedEntry();
    }
  });
  for (const delay of [140, 380]) {
    centeringTimers.push(
      window.setTimeout(() => {
        if (!hasManualScrollIntent) {
          centerLocatedEntry();
        }
      }, delay)
    );
  }
};

/** 播放跟随：同样有界重试（行高会因显示开关 / 罗马音晚到而变）。 */
const scheduleCenterCurrentEntry = () => {
  clearPlaybackCenteringTimers();
  void nextTick(centerCurrentEntry);
  for (const delay of [140, 380]) {
    playbackCenteringTimers.push(window.setTimeout(centerCurrentEntry, delay));
  }
};

const markManualScrollIntent = () => {
  hasManualScrollIntent = true;
  playbackFollowPausedUntil = Date.now() + PLAYBACK_FOLLOW_RESUME_MS;
  // 只标记意图不够：已经在飞行中的动画会继续每 16ms 改写 scrollTop，把用户的滚动拽回去。
  // 必须同时打断它（与 useLyricsTimeline 的 markManualLyricScrollIntent 同一做法）。
  const scroller = scrollerRef.value;
  if (scroller) {
    cancelSmoothScroll(scroller);
  }
};

/**
 * 定位目标的身份。
 *
 * 只有它变化（换了命中、换了歌）才算"新的定位需求"；元信息/罗马音晚到、开关切换都只是
 * 同一目标的重新布局。把两者混为一谈会让"用户已手动滚动"的标记被数据到达清掉，
 * 于是重试又把位置拽回目标 —— 正是实测里出现过的问题。
 */
const locatedTargetKey = () => `${props.selectedEntryTime ?? ''}|${props.metadata?.sourcePath ?? ''}`;
let lastLocatedTargetKey = '';

// 换定位目标、换歌、条目数量变化、罗马音到达、显示开关切换 —— 都会改变可见行高，
// 因此都要重新核对位置。但只有换了目标才重置"用户已滚动"的意图。
watch(
  [
    () => props.selectedEntryTime,
    () => props.metadata?.sourcePath,
    () => props.metadata?.entries.length,
    () => props.metadata?.entries.map((entry) => entry.romajiText ?? '').join('|'),
    () => props.showMetadataRomaji,
    () => props.showMetadataTranslation,
    () => props.showMetadataTimeline,
    () => props.showMetadataTokens
  ],
  () => {
    const key = locatedTargetKey();
    if (key !== lastLocatedTargetKey) {
      lastLocatedTargetKey = key;
      hasManualScrollIntent = false;
    }

    if (hasManualScrollIntent) {
      clearCenteringTimers();
      return;
    }

    scheduleCenterLocatedEntry();
  },
  { immediate: true }
);

onBeforeUnmount(clearCenteringTimers);

// 播放跟随：仅播放中才跟随当前句；暂停时进入 / 停留都保持滚动位置（与滚动歌词的差异）。
// 搜索页不传 currentLineTime（ADR-0023），这里自然不做任何事。
watch(
  [() => props.currentLineTime, () => props.metadata?.entries.length, () => props.isActive],
  () => {
    if (props.currentLineTime === null || props.currentLineTime === undefined) {
      return;
    }
    if (props.isActive === false || props.isPlaying !== true) {
      return;
    }
    if (Date.now() < playbackFollowPausedUntil) {
      return;
    }
    scheduleCenterCurrentEntry();
  },
  { immediate: true }
);

onBeforeUnmount(clearPlaybackCenteringTimers);

const getEntryEndTime = (index: number): number | null => {
  const entries = props.metadata?.entries;
  if (!entries) return null;
  const next = entries[index + 1];
  return next ? Math.max(next.time - 0.2, 0) : null;
};

const isShadowActiveForSelected = computed(() => props.shadowActiveKey === SELECTED_MULTI_KEY && props.isShadowPlaying);

const buildSingleEntryText = (entry: {
  timestampLabel: string;
  time: number;
  rawText: string;
  translationText?: string;
  romajiText?: string;
}) => {
  const prefix = props.showMetadataTimeline ? `${entry.timestampLabel} ` : '';
  const lines = [`${prefix}${entry.rawText}`.trimEnd()];

  if (props.showMetadataRomaji) {
    if (entry.romajiText) {
      lines.push(`${prefix}${entry.romajiText}`.trimEnd());
    }
  }

  if (props.showMetadataTranslation && entry.translationText) {
    lines.push(`${prefix}${entry.translationText}`.trimEnd());
  }

  return lines.join('\n');
};

const buildCopyText = () => {
  if (!props.metadata) {
    return '';
  }

  const headerLines = [`LRC Source: ${props.metadata.sourcePath}`, '', 'Text Metadata:'];

  const tagLines =
    props.metadata.tags.length > 0
      ? props.metadata.tags.map((tag) => `${tag.label}: ${tag.value}`)
      : ['未发现标签元信息'];

  const lyricLines =
    props.metadata.entries.length > 0
      ? props.metadata.entries.flatMap((entry) => buildSingleEntryText(entry).split('\n'))
      : ['未发现带时间轴的歌词内容'];

  return [...headerLines, ...tagLines, '', 'Timed Lyrics:', ...lyricLines].join('\n');
};

const resetSelectedLines = () => {
  selectedLineKeys.value = new Set();
};

const toggleMultiSelect = () => {
  isMultiSelectEnabled.value = !isMultiSelectEnabled.value;
  if (!isMultiSelectEnabled.value) {
    resetSelectedLines();
  }
};

const toggleLineSelection = (entryKey: string) => {
  if (!isMultiSelectEnabled.value) {
    return;
  }

  const next = new Set(selectedLineKeys.value);
  if (next.has(entryKey)) {
    next.delete(entryKey);
  } else {
    next.add(entryKey);
  }
  selectedLineKeys.value = next;
};

// Shadow reading helpers

/**
 * 原曲片段 vs TTS 朗读在本面板内互斥：起播任一方先**终止**另一方。
 * 用 `abandon` 而不是 `stop` —— 这是"切换声源"，不能把朗读插曲暂停的那一路再拉起来。
 */
const killReadAloud = (): void => {
  if (tts.playingKey.value || tts.synthesizingKey.value || tts.isQueueActive.value) {
    tts.abandon();
  }
};

const playSingleLineForEntry = (entry: { time: number; rawText: string }, index: number) => {
  killReadAloud();
  const key = buildEntryKey(entry, index);
  props.playSingleLine(entry.time, getEntryEndTime(index), key);
};

const loopSingleLineForEntry = (entry: { time: number; rawText: string }, index: number) => {
  killReadAloud();
  const key = buildEntryKey(entry, index);
  props.loopSingleLine(entry.time, getEntryEndTime(index), key);
};

const buildSelectedSegments = () => {
  if (!props.metadata) return [];
  const entries = props.metadata.entries;
  const selectedIndexes: number[] = [];
  entries.forEach((entry, index) => {
    if (selectedLineKeys.value.has(buildEntryKey(entry, index))) {
      selectedIndexes.push(index);
    }
  });
  return buildSelectedLineSegments(entries, selectedIndexes);
};

const playSelected = () => {
  const segments = buildSelectedSegments();
  if (segments.length === 0) return;
  killReadAloud();
  props.playMultipleSegments(segments, SELECTED_MULTI_KEY);
};

const loopSelected = () => {
  const segments = buildSelectedSegments();
  if (segments.length === 0) return;
  killReadAloud();
  props.loopMultipleSegments(segments, SELECTED_MULTI_KEY);
};

// ── 朗读（TTS，ADR-0037 决策 7）────────────────────────────────────────────────
// 逐行朗读 + 「朗读所选」队列。行 key 前缀含 songId：换歌即换 key，旧播放态不会残留。
const tts = useTtsPlayer();

const readKeyPrefix = computed(() => (props.metadata ? `meta:${props.metadata.songId}:` : ''));
const metaQueueKey = computed(() => (props.metadata ? `queue:meta:${props.metadata.songId}` : ''));

/** 入口语言以主进程补的 `entry.language` 为准；旧缓存没有该字段时回退 token.lang。 */
const entryLanguage = (entry: { language?: unknown; tokens?: Array<{ lang?: unknown }> }): TtsLanguage | null => {
  if (isTtsLanguage(entry.language)) {
    return entry.language;
  }
  const tokenLanguage = entry.tokens?.find((token) => isTtsLanguage(token.lang))?.lang;
  return isTtsLanguage(tokenLanguage) ? tokenLanguage : null;
};

const buildSpeakKey = (entry: { time: number; rawText: string }, index: number): string => {
  const prefix = readKeyPrefix.value;
  return prefix ? `${prefix}${buildEntryKey(entry, index)}` : '';
};

const isEntryReadActive = (entry: { time: number; rawText: string }, index: number): boolean => {
  const key = buildSpeakKey(entry, index);
  return key !== '' && tts.activeLineKey.value === key;
};

const isEntryReadSynthesizing = (entry: { time: number; rawText: string }, index: number): boolean => {
  const key = buildSpeakKey(entry, index);
  return isEntryReadActive(entry, index) && tts.synthesizingKey.value.startsWith(key);
};

const entryReadDisabled = (
  entry: { time: number; rawText: string; language?: unknown; tokens?: Array<{ lang?: unknown }> },
  index: number
): boolean => {
  const language = entryLanguage(entry);
  return !language || !entry.rawText.trim() || (tts.isEngineOffline(language) && !isEntryReadActive(entry, index));
};

const readButtonClass = (entry: { time: number; rawText: string }, index: number): string =>
  isEntryReadActive(entry, index)
    ? 'border-[color-mix(in_srgb,var(--ok-brand-text)_58%,transparent)] bg-[var(--ok-brand-subtle)] text-[var(--ok-brand-text)]'
    : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)]';

const readButtonTitle = (entry: { time: number; rawText: string }, index: number): string => {
  const language = entryLanguage(entry);
  if (!language) {
    return '当前行不支持朗读';
  }
  if (!entry.rawText.trim()) {
    return '这一行没有可朗读的文本';
  }
  if (isEntryReadActive(entry, index)) {
    return '停止朗读';
  }
  if (tts.isEngineOffline(language)) {
    return 'TTS 引擎未连接，请到设置页检查';
  }
  return '朗读此句';
};

const toggleEntrySpeak = (entry: { time: number; rawText: string }, index: number): void => {
  const key = buildSpeakKey(entry, index);
  const language = entryLanguage(entry);
  if (!key || !language || !entry.rawText.trim()) {
    return;
  }
  // 同一行再点 = 停止（含队列中的当前行）；另一行 = 切换为只读该行（speak 会清队列）。
  if (isEntryReadActive(entry, index)) {
    tts.stop();
    return;
  }
  // 面板内互斥：朗读起播先终止原曲片段播放（与 Shadow reading helpers 的 killReadAloud 对称）。
  props.stopShadowReading();
  void tts.speak(entry.rawText, key, 'line', language);
};

const isReadingSelected = computed(() => tts.isQueueActive.value && tts.activeQueueKey.value === metaQueueKey.value);
const isReadingSelectedSynthesizing = computed(() => isReadingSelected.value && tts.synthesizingKey.value !== '');
const selectedReadLanguage = computed<TtsLanguage | null>(() => {
  if (!props.metadata) {
    return null;
  }
  for (const [index, entry] of props.metadata.entries.entries()) {
    if (!selectedLineKeys.value.has(buildEntryKey(entry, index))) {
      continue;
    }
    const language = entryLanguage(entry);
    if (language) {
      return language;
    }
  }
  return null;
});
const readingSelectedDisabled = computed(
  () =>
    selectedLineKeys.value.size === 0 ||
    !selectedReadLanguage.value ||
    (tts.isEngineOffline(selectedReadLanguage.value) && !isReadingSelected.value)
);
const readingSelectedTitle = computed(() => {
  if (isReadingSelected.value) {
    return '停止朗读';
  }
  if (!selectedReadLanguage.value) {
    return selectedLineKeys.value.size === 0 ? '先选择要朗读的歌词行' : '所选行不支持朗读';
  }
  if (tts.isEngineOffline(selectedReadLanguage.value)) {
    return 'TTS 引擎未连接，请到设置页检查';
  }
  return '按时间轴顺序朗读选中行';
});

/** 朗读所选：按时间轴顺序单次朗读（不循环）；空行跳过。 */
const speakSelected = (): void => {
  if (!props.metadata) {
    return;
  }
  if (isReadingSelected.value) {
    tts.stopQueue();
    return;
  }

  const lines: TtsSpeechLine[] = [];
  let language: TtsLanguage | null = null;
  props.metadata.entries.forEach((entry, index) => {
    if (!selectedLineKeys.value.has(buildEntryKey(entry, index))) {
      return;
    }
    if (!entry.rawText.trim()) {
      return;
    }
    const entryLang = entryLanguage(entry);
    if (!entryLang) {
      return;
    }
    if (!language) {
      language = entryLang;
    }
    if (entryLang !== language) {
      return;
    }
    lines.push({ text: entry.rawText, lineKey: buildSpeakKey(entry, index) });
  });
  if (lines.length === 0 || !language) {
    return;
  }
  // 面板内互斥：朗读起播先终止原曲片段播放。
  props.stopShadowReading();
  // 新一次朗读开始：恢复自动跟随（上一次朗读时用户可能手动滚过）。
  hasManualScrollIntent = false;
  void tts.speakLines(lines, 'line', metaQueueKey.value, language);
};

/**
 * 朗读活动行的跟随滚动。
 *
 * 与定位条目共用同一套平滑滚动助手与「用户已手动滚动」标记；但计时器独立，
 * 避免朗读跟随与搜索定位的延时重试互相取消。
 */
let readCenteringTimers: number[] = [];

const clearReadCenteringTimers = (): void => {
  for (const timer of readCenteringTimers) {
    window.clearTimeout(timer);
  }
  readCenteringTimers = [];
};

const centerReadEntry = (): void => {
  const scroller = scrollerRef.value;
  if (!scroller) {
    return;
  }
  const target = scroller.querySelector<HTMLElement>('[data-read-entry="true"]');
  if (!target) {
    return;
  }

  const scrollerRect = scroller.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const targetTopInScroller = targetRect.top - scrollerRect.top + scroller.scrollTop;
  const desiredTop = targetTopInScroller - (scroller.clientHeight - targetRect.height) / 2;
  const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  const clampedTop = Math.min(Math.max(0, desiredTop), maxTop);

  if (Math.abs(scroller.scrollTop - clampedTop) <= CENTER_TOLERANCE_PX) {
    return;
  }

  cancelSmoothScroll(scroller);
  smoothScrollTo(scroller, clampedTop);
};

const scheduleCenterReadEntry = (): void => {
  clearReadCenteringTimers();
  void nextTick(() => {
    if (!hasManualScrollIntent) {
      centerReadEntry();
    }
  });
  for (const delay of [140, 380]) {
    readCenteringTimers.push(
      window.setTimeout(() => {
        if (!hasManualScrollIntent) {
          centerReadEntry();
        }
      }, delay)
    );
  }
};

watch(
  () => tts.activeLineKey.value,
  (key) => {
    if (!key || !readKeyPrefix.value || !key.startsWith(readKeyPrefix.value)) {
      return;
    }
    scheduleCenterReadEntry();
  }
);

/** 本面板是否持有当前朗读（队列或单行）：上下文收走时只收自己的，别误伤释义弹窗的朗读。 */
const ownsReadPlayback = (): boolean => {
  if (!props.metadata) {
    return false;
  }
  if (isReadingSelected.value) {
    return true;
  }
  return tts.activeLineKey.value.startsWith(readKeyPrefix.value);
};

onMounted(() => {
  // 面板挂载时对齐一次引擎在线状态（按钮置灰判据）。
  void tts.refreshEngineState();
});

onBeforeUnmount(() => {
  clearReadCenteringTimers();
  if (ownsReadPlayback()) {
    tts.abandon();
  }
});

const copyLine = async (
  entry: { timestampLabel: string; time: number; rawText: string; translationText?: string; romajiText?: string },
  index: number
) => {
  const text = buildSingleEntryText(entry);
  const key = buildEntryKey(entry, index);
  if (!text.trim()) {
    return;
  }

  try {
    await navigator.clipboard.writeText(text);
    perLineCopyLabel.value = {
      ...perLineCopyLabel.value,
      [key]: '已复制'
    };
  } catch {
    perLineCopyLabel.value = {
      ...perLineCopyLabel.value,
      [key]: '复制失败'
    };
  }

  window.setTimeout(() => {
    perLineCopyLabel.value = {
      ...perLineCopyLabel.value,
      [key]: '复制此句'
    };
  }, 1200);
};

const copySelectedLines = async () => {
  if (!props.metadata || selectedLineKeys.value.size === 0) {
    return;
  }

  const selectedEntries = props.metadata.entries
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry, index }) => selectedLineKeys.value.has(buildEntryKey(entry, index)))
    .map(({ entry }) => buildSingleEntryText(entry))
    .filter((line) => line.trim().length > 0);

  if (selectedEntries.length === 0) {
    return;
  }

  try {
    await navigator.clipboard.writeText(selectedEntries.join('\n'));
    selectedCopyLabel.value = `已复制 ${selectedEntries.length} 行`;
  } catch {
    selectedCopyLabel.value = '复制失败';
  }

  window.setTimeout(() => {
    selectedCopyLabel.value = '复制所选';
  }, 1500);
};

const copyDisplayedMetadata = async () => {
  const text = buildCopyText();
  if (!text) {
    return;
  }

  try {
    await navigator.clipboard.writeText(text);
    metadataCopyLabel.value = '已复制';
  } catch {
    metadataCopyLabel.value = '复制失败';
  }

  window.setTimeout(() => {
    metadataCopyLabel.value = '复制';
  }, 1500);
};

watch(
  () => props.metadata?.sourcePath,
  () => {
    resetSelectedLines();
    isMultiSelectEnabled.value = false;
    perLineCopyLabel.value = {};
    playbackFollowPausedUntil = 0;
    props.stopShadowReading();
    dismissWordPopup();
    // 换歌是上下文变化：上一条的朗读必须停掉且不恢复（「meta:」前缀只属于本面板）。
    if (tts.activeLineKey.value.startsWith('meta:')) {
      tts.abandon();
    }
  }
);

// 上下文收走就把词卡收掉：它 teleport 到 body，不会随面板 v-show / 卸载消失。
// dismiss 不恢复播放（ADR-0034 路径 3/4/5）；SearchView 被 KeepAlive 缓存时走 onDeactivated。
watch(
  () => props.metadata?.songId,
  () => dismissWordPopup()
);
// 右栏用 v-show 复用（切「滚动歌词 / 段落解析」不卸载），页签走掉也要把 body 上的词卡收走，
// 并停掉本面板发起的朗读（上下文收走 = 不恢复，与 ADR-0034 路径 3/4/5 一致）。
watch(
  () => props.isActive,
  (active) => {
    if (active === false) {
      dismissWordPopup();
      if (ownsReadPlayback()) {
        tts.abandon();
      }
    }
  }
);
// 同一首歌换命中也是上下文变化：词卡的 origin（行）不再指向当前选中的那一句。
watch(
  () => props.selectedEntryTime,
  () => dismissWordPopup()
);
onDeactivated(() => {
  dismissWordPopup();
  if (ownsReadPlayback()) {
    tts.abandon();
  }
});
onBeforeUnmount(() => dismissWordPopup());
</script>
