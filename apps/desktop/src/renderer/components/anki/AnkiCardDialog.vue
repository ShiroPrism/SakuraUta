<template>
  <Dialog :open="visible" @update:open="handleDialogOpenChange">
    <DialogScrollContent
      class="my-0 flex max-h-[85vh] w-full max-w-[calc(100vw-2rem)] min-h-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-[540px]"
    >
      <DialogHeader class="shrink-0 gap-1 border-b border-[var(--ok-divider)] px-6 py-4 pr-14 text-left">
        <div class="flex items-baseline gap-3">
          <DialogTitle class="text-2xl leading-tight font-bold text-[var(--ok-text-primary)]">{{
            baseForm
          }}</DialogTitle>
          <span
            v-if="reading"
            class="rounded-full bg-[var(--ok-brand-subtle)] px-2.5 py-0.5 text-sm text-[var(--ok-brand-text)]"
          >
            {{ reading }}
          </span>
        </div>
        <DialogDescription class="text-xs text-[var(--ok-text-muted)]">
          {{ t('anki.card.subtitle') }}
        </DialogDescription>
      </DialogHeader>

      <!-- Quick range selector -->
      <div class="flex items-center gap-2 border-b border-[var(--ok-divider)] px-6 py-2.5">
        <span class="text-xs text-[var(--ok-text-muted)]">{{ t('anki.card.quickSelectPrefix') }}</span>
        <button
          v-for="range in [1, 2, 3]"
          :key="range"
          class="cursor-pointer rounded-full border border-[var(--ok-border)] px-3 py-0.5 text-xs text-[var(--ok-text-secondary)] transition hover:border-[var(--ok-brand-text)] hover:text-[var(--ok-text-primary)]"
          @click="selectRange(range)"
        >
          {{ t('anki.card.rangeChip', { range }) }}
        </button>
        <span class="ml-auto text-xs tabular-nums text-[var(--ok-text-muted)]">
          {{ t('anki.card.selectedCount', { count: selectedLines.length }) }}
        </span>
        <button
          class="cursor-pointer text-xs text-[var(--ok-text-muted)] transition hover:text-[var(--ok-text-secondary)]"
          @click="clearSelection"
        >
          {{ t('anki.card.clearSelection') }}
        </button>
      </div>

      <!-- Lyric list -->
      <div ref="lyricListRef" class="ok-scroll min-h-0 flex-1 overflow-y-auto px-4 py-3">
        <div v-if="isLoadingLyrics" class="py-8 text-center text-sm text-[var(--ok-text-muted)]">
          {{ t('anki.card.loadingLyrics') }}
        </div>
        <div v-else-if="displayLines.length === 0" class="py-8 text-center text-sm text-[var(--ok-text-muted)]">
          {{ t('anki.card.emptyLyrics') }}
        </div>
        <div v-else class="space-y-1.5">
          <label
            v-for="line in displayLines"
            :key="line.time"
            :data-line-time="line.time"
            :data-hit-line="isHitLine(line.time) ? 'true' : undefined"
            class="flex cursor-pointer items-start gap-3 rounded-[8px] border px-3.5 py-2.5 transition-colors"
            :class="
              selectedTimes.has(line.time)
                ? 'border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)]'
                : 'border-transparent hover:bg-[var(--ok-surface-3)]'
            "
          >
            <input
              type="checkbox"
              class="mt-[3px] h-4 w-4 shrink-0 cursor-pointer accent-[var(--ok-brand)]"
              :checked="selectedTimes.has(line.time)"
              @change="toggleLine(line.time)"
            />
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span
                  class="text-[16px] leading-[26px]"
                  :class="
                    selectedTimes.has(line.time) || isHitLine(line.time)
                      ? 'text-[var(--ok-text-primary)]'
                      : 'text-[var(--ok-text-secondary)]'
                  "
                  >{{ line.rawText }}</span
                >
                <span
                  v-if="isHitLine(line.time)"
                  class="rounded-[4px] border border-[var(--ok-brand-muted)] px-1.5 py-0.5 text-[10px] leading-none font-medium text-[var(--ok-brand-text)]"
                >
                  {{ t('anki.card.hitBadge') }}
                </span>
              </div>
              <div v-if="line.translationText" class="mt-1 text-xs leading-5 text-[var(--ok-text-muted)]">
                {{ line.translationText }}
              </div>
            </div>
          </label>
        </div>
      </div>

      <!-- Footer: deck name + submit -->
      <div class="flex items-center gap-3 border-t border-[var(--ok-divider)] px-6 py-4">
        <div class="flex flex-1 flex-col gap-1">
          <label class="text-[10px] uppercase tracking-widest text-[var(--ok-text-muted)]">{{
            t('anki.card.deckLabel')
          }}</label>
          <div class="relative">
            <input
              v-model="localDeckName"
              class="w-full rounded-lg border border-[var(--ok-border)] bg-[var(--ok-control-bg)] py-1.5 pr-10 pl-3 text-sm text-[var(--ok-text-primary)] outline-hidden transition focus-visible:border-[var(--ok-border-strong)] focus-visible:ring-2 focus-visible:ring-ring placeholder:text-[var(--ok-text-muted)]"
              :placeholder="t('anki.card.deckPlaceholder')"
            />
            <ClearInputButton v-if="localDeckName" :label="t('anki.card.clearDeckAria')" @clear="localDeckName = ''" />
          </div>
        </div>
        <div class="flex flex-col items-end gap-1">
          <span class="text-[10px] text-transparent">_</span>
          <button
            class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--ok-brand)] px-5 py-2 text-sm font-semibold text-[var(--ok-brand-foreground)] transition-colors hover:bg-[var(--ok-brand-hover)] active:bg-[var(--ok-brand-active)] disabled:cursor-not-allowed disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]"
            :disabled="selectedLines.length === 0 || isSubmitting"
            @click="handleSubmit"
          >
            <Layers class="h-4 w-4" />
            <span v-if="isSubmitting">{{ t('anki.card.submittingButton') }}</span>
            <span v-else>{{ t('anki.card.submitButton') }}</span>
          </button>
        </div>
      </div>

      <!-- Status feedback -->
      <div
        v-if="submitFeedback"
        class="border-t border-[var(--ok-divider)] px-6 py-3 text-sm"
        :class="submitFeedback.type === 'error' ? 'text-[var(--ok-danger)]' : 'text-[var(--ok-brand-text)]'"
      >
        <div>{{ submitFeedback.message }}</div>
        <div v-for="warning in submitFeedback.warnings" :key="warning" class="mt-1 text-xs text-[var(--ok-text-muted)]">
          {{ warning }}
        </div>
      </div>
    </DialogScrollContent>
  </Dialog>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, nextTick } from 'vue';
import { useI18n } from 'vue-i18n';
import { Layers } from '@lucide/vue';
import { Dialog, DialogDescription, DialogHeader, DialogScrollContent, DialogTitle } from '../ui/dialog';
import { ClearInputButton } from '../ui/input';
import type { AnkiLyricLine, AnkiCardPayload } from '@shared/types/anki.js';
import type { AnkiNoteTypeProfile } from '@shared/types/ankiProfile.js';
import type { DisplayLyricLine } from '../../types/lyrics.js';
import { apiClient, apiGet } from '../../utils/apiClient.js';
import { buildDisplayLyricLines } from '../../utils/lyricLines.js';
import { getAnkiAudioRange } from '../../utils/ankiAudioRange.js';
import { selectRangeTimes } from '../../utils/ankiLyricSelection.js';

/**
 * `/api/lyrics-metadata` 的一行：除展示字段外还带该行的分词（`tokens`）。
 * 制卡必须把 tokens 一起带到主进程 —— 那里用它生成 `SentFuriganaN` 的注音与目标词 `<b>`。
 */
interface LyricsMetadataEntry {
  time: number;
  rawText: string;
  translationText?: string;
  tokens?: Array<{ surface: string; base: string; reading?: string; pos?: string }>;
}

interface Props {
  visible: boolean;
  baseForm: string;
  reading: string;
  songId: string;
  hitTime: number;
  /** 目标词的词性（词卡入口带 `selectedToken.pos` 时写入 `VocabPoS`）。 */
  pos?: string;
  /** 当前歌曲标题；仅当目标确实属于当前播放媒体时由 App 传入。 */
  sourceTitle?: string;
  ankiConnectUrl: string;
  ankiDeckName: string;
  /** 空字符串 = 主进程按字段形状自动发现内置 profile 的笔记类型。 */
  ankiNoteType: string;
  /** 当前生效的笔记类型 profile；缺省 = 主进程自动发现内置 profile。 */
  ankiProfile?: AnkiNoteTypeProfile;
  ankiSyncAfterAdd?: boolean;
  songVolumeGain: number;
}

const props = defineProps<Props>();
const emit = defineEmits<{
  close: [];
  submit: [payload: AnkiCardPayload];
}>();

const { t } = useI18n();

const isLoadingLyrics = ref(false);
const allLines = ref<AnkiLyricLine[]>([]);
const timingDisplayLines = ref<DisplayLyricLine[]>([]);
const selectedTimes = ref(new Set<number>());
const lyricListRef = ref<HTMLDivElement | null>(null);
const isSubmitting = ref(false);
const localDeckName = ref(props.ankiDeckName);
const submitFeedback = ref<{ type: 'success' | 'error'; message: string; warnings: string[] } | null>(null);

// The lyric lines to display (all lines of the song)
const displayLines = computed(() => allLines.value);

// Lines with matching base form — used to mark hit lines
const hitTimes = computed(() => {
  const results = new Set<number>();
  // The primary hit time is always a hit
  results.add(props.hitTime);
  return results;
});

const isHitLine = (time: number) => hitTimes.value.has(time);

// Ordered selected lines for preview / submission
const selectedLines = computed(() => allLines.value.filter((l) => selectedTimes.value.has(l.time)));

function toggleLine(time: number) {
  const next = new Set(selectedTimes.value);
  if (next.has(time)) {
    next.delete(time);
  } else {
    next.add(time);
  }
  selectedTimes.value = next;
}

function selectRange(range: number) {
  const next = selectRangeTimes(allLines.value, props.hitTime, range);
  if (next) {
    selectedTimes.value = next;
  }
}

function clearSelection() {
  selectedTimes.value = new Set();
}

function scrollToHitLine() {
  const container = lyricListRef.value;
  if (!container) return;
  const target = container.querySelector<HTMLElement>(`[data-line-time="${props.hitTime}"]`);
  if (!target) return;

  const containerRect = container.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const delta = targetRect.top - containerRect.top - (container.clientHeight - targetRect.height) / 2;
  container.scrollTop = Math.max(0, container.scrollTop + delta);
}

async function loadLyrics() {
  const songId = props.songId.trim();
  if (!songId) return;
  isLoadingLyrics.value = true;
  try {
    const [payload, songLines] = await Promise.all([
      apiGet<{ entries: LyricsMetadataEntry[] }>(
        `/api/lyrics-metadata?songId=${encodeURIComponent(songId)}`,
        t('anki.card.loadLyricsRequest')
      ),
      apiClient.songLines(songId)
    ]);
    // 只保留展示 + 制卡需要的字段：tokens 必须带上（SentFuriganaN 的注音与高亮由它生成）。
    allLines.value = (payload.entries ?? []).map((entry) => ({
      time: entry.time,
      rawText: entry.rawText,
      translationText: entry.translationText,
      ...(entry.tokens?.length
        ? {
            tokens: entry.tokens.map((token) => ({
              surface: token.surface,
              base: token.base,
              ...(token.reading ? { reading: token.reading } : {}),
              ...(token.pos ? { pos: token.pos } : {})
            }))
          }
        : {})
    }));
    const builtDisplayLines = buildDisplayLyricLines(songLines);
    // 在线 / 缓存曲目可能没有 `/api/song-lines` 行：用元信息条目构造仅含时间的展示行，
    // 仍由 getDisplayLineEndTime 走「下一行 − 0.2s / 末行 5s」同一口径。
    timingDisplayLines.value =
      builtDisplayLines.length > 0
        ? builtDisplayLines
        : allLines.value.map((line) => ({ time: line.time, rawText: line.rawText, endTime: null }));
    // Pre-select the hit line
    selectedTimes.value = new Set([props.hitTime]);
  } catch {
    allLines.value = [];
    timingDisplayLines.value = [];
  } finally {
    isLoadingLyrics.value = false;
  }

  await nextTick();
  scrollToHitLine();
}

async function handleSubmit() {
  if (selectedLines.value.length === 0 || isSubmitting.value) return;

  submitFeedback.value = null;

  const deckName = localDeckName.value.trim() || props.ankiProfile?.defaultDeck?.trim() || '';
  if (!deckName) {
    setFeedback('error', t('anki.card.missingDeck'));
    return;
  }
  if (props.ankiProfile && !props.ankiNoteType.trim()) {
    setFeedback('error', t('anki.card.missingNoteType'));
    return;
  }

  // 与影子跟读共用结束点口径；切片侧不再额外加 padding。
  const sorted = [...selectedLines.value].sort((a, b) => a.time - b.time);
  const range = getAnkiAudioRange(sorted, timingDisplayLines.value);
  if (!range) return;

  isSubmitting.value = true;

  const payload: AnkiCardPayload = {
    baseForm: props.baseForm,
    reading: props.reading,
    songId: props.songId,
    selectedLines: sorted,
    deckName,
    noteType: props.ankiNoteType,
    ankiConnectUrl: props.ankiConnectUrl,
    audioFilePath: '',
    audioStartSec: range.startSec,
    audioEndSec: range.endSec,
    songVolumeGain: props.songVolumeGain,
    ...(props.pos ? { pos: props.pos } : {}),
    ...(props.sourceTitle ? { sourceTitle: props.sourceTitle } : {}),
    ...(props.ankiProfile ? { profile: props.ankiProfile } : {}),
    ...(props.ankiSyncAfterAdd ? { syncAfterAdd: true } : {})
  };

  emit('submit', payload);
}

function handleClose() {
  if (isSubmitting.value) return;
  submitFeedback.value = null;
  emit('close');
}

function handleDialogOpenChange(open: boolean) {
  if (!open) {
    handleClose();
  }
}

/** 结果反馈（沿用同一块反馈区）：`warnings` 是软失败提示，逐条排在主文案下面。 */
function setFeedback(type: 'success' | 'error', message: string, warnings: string[] = []) {
  isSubmitting.value = false;
  submitFeedback.value = { type, message, warnings };
}

// Expose so parent can set feedback after submit resolves
defineExpose({ setFeedback });

watch(
  () => props.visible,
  (val) => {
    if (val) {
      localDeckName.value = props.ankiDeckName;
      submitFeedback.value = null;
      isSubmitting.value = false;
      loadLyrics();
    }
  }
);

watch(
  () => props.ankiDeckName,
  (val) => {
    localDeckName.value = val;
  }
);

onMounted(() => {
  if (props.visible) {
    localDeckName.value = props.ankiDeckName;
    loadLyrics();
  }
});
</script>
