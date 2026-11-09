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
          选择歌词行作为例句，将制入 Anki 卡片
        </DialogDescription>
      </DialogHeader>

      <!-- Quick range selector -->
      <div class="flex items-center gap-2 border-b border-[var(--ok-divider)] px-6 py-2.5">
        <span class="text-xs text-[var(--ok-text-muted)]">快速选中命中行的</span>
        <button
          v-for="range in [1, 2, 3]"
          :key="range"
          class="cursor-pointer rounded-full border border-[var(--ok-border)] px-3 py-0.5 text-xs text-[var(--ok-text-secondary)] transition hover:border-[var(--ok-brand-text)] hover:text-[var(--ok-text-primary)]"
          @click="selectRange(range)"
        >
          ±{{ range }} 行
        </button>
        <button
          class="ml-auto cursor-pointer text-xs text-[var(--ok-text-muted)] transition hover:text-[var(--ok-text-secondary)]"
          @click="clearSelection"
        >
          清除
        </button>
      </div>

      <!-- Lyric list -->
      <div ref="lyricListRef" class="ok-scroll min-h-0 flex-1 overflow-y-auto px-4 py-3">
        <div v-if="isLoadingLyrics" class="py-8 text-center text-sm text-[var(--ok-text-muted)]">加载歌词中...</div>
        <div v-else-if="displayLines.length === 0" class="py-8 text-center text-sm text-[var(--ok-text-muted)]">
          该歌曲暂无歌词数据
        </div>
        <div v-else class="space-y-1">
          <label
            v-for="line in displayLines"
            :key="line.time"
            :data-line-time="line.time"
            :data-hit-line="isHitLine(line.time) ? 'true' : undefined"
            class="flex cursor-pointer items-start gap-3 rounded-lg px-3 py-2 transition"
            :class="[
              selectedTimes.has(line.time)
                ? 'border border-[color-mix(in_srgb,var(--ok-brand-text)_45%,transparent)] bg-[var(--ok-brand-subtle)]'
                : 'border border-transparent hover:bg-[var(--ok-control-hover)]',
              isHitLine(line.time)
                ? 'shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ok-brand-text)_40%,transparent)]'
                : ''
            ]"
          >
            <input
              type="checkbox"
              class="mt-0.5 h-4 w-4 shrink-0 accent-[var(--ok-brand)]"
              :checked="selectedTimes.has(line.time)"
              @change="toggleLine(line.time)"
            />
            <div class="min-w-0 flex-1">
              <div class="flex items-baseline gap-2">
                <span
                  class="text-sm leading-relaxed"
                  :class="isHitLine(line.time) ? 'text-[var(--ok-text-primary)]' : 'text-[var(--ok-text-secondary)]'"
                  >{{ line.rawText }}</span
                >
              </div>
              <div v-if="line.translationText" class="mt-0.5 pl-[3.25rem] text-xs text-[var(--ok-text-muted)]">
                {{ line.translationText }}
              </div>
            </div>
          </label>
        </div>
      </div>

      <!-- Back preview -->
      <div v-if="selectedLines.length > 0" class="border-t border-[var(--ok-divider)] px-6 py-3">
        <p class="mb-1 text-[10px] uppercase tracking-widest text-[var(--ok-text-muted)]">Back 预览（例句）</p>
        <div
          class="rounded-lg bg-[var(--ok-control-bg)] px-3 py-2 text-sm leading-relaxed text-[var(--ok-text-secondary)]"
        >
          <div v-for="(line, i) in selectedLines" :key="line.time">
            <span>{{ line.rawText }}</span>
            <span v-if="line.translationText" class="ml-2 text-xs text-[var(--ok-text-muted)]">{{
              line.translationText
            }}</span>
            <br v-if="i < selectedLines.length - 1" />
          </div>
        </div>
      </div>

      <!-- Footer: deck name + submit -->
      <div class="flex items-center gap-3 border-t border-[var(--ok-divider)] px-6 py-4">
        <div class="flex flex-1 flex-col gap-1">
          <label class="text-[10px] uppercase tracking-widest text-[var(--ok-text-muted)]">牌组名称</label>
          <div class="relative">
            <input
              v-model="localDeckName"
              class="w-full rounded-lg border border-[var(--ok-border)] bg-[var(--ok-control-bg)] py-1.5 pr-10 pl-3 text-sm text-[var(--ok-text-primary)] outline-hidden transition focus-visible:border-[var(--ok-border-strong)] focus-visible:ring-2 focus-visible:ring-ring placeholder:text-[var(--ok-text-muted)]"
              placeholder="eggrolls-JLPT10k-v3"
            />
            <ClearInputButton v-if="localDeckName" label="清空牌组名称" @clear="localDeckName = ''" />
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
            <span v-if="isSubmitting">制卡中...</span>
            <span v-else>制卡</span>
          </button>
        </div>
      </div>

      <!-- Status feedback -->
      <div
        v-if="submitFeedback"
        class="border-t border-[var(--ok-divider)] px-6 py-3 text-sm"
        :class="submitFeedback.type === 'error' ? 'text-[var(--ok-danger)]' : 'text-[var(--ok-brand-text)]'"
      >
        {{ submitFeedback.message }}
      </div>
    </DialogScrollContent>
  </Dialog>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, nextTick } from 'vue';
import { Layers } from '@lucide/vue';
import { Dialog, DialogDescription, DialogHeader, DialogScrollContent, DialogTitle } from '../ui/dialog';
import { ClearInputButton } from '../ui/input';
import type { AnkiLyricLine, AnkiCardPayload } from '@shared/types/anki.js';
import type { DisplayLyricLine } from '../../types/lyrics.js';
import { apiClient, apiGet } from '../../utils/apiClient.js';
import { buildDisplayLyricLines } from '../../utils/lyricLines.js';
import { getAnkiAudioRange } from '../../utils/ankiAudioRange.js';

interface Props {
  visible: boolean;
  baseForm: string;
  reading: string;
  songId: string;
  hitTime: number;
  ankiConnectUrl: string;
  ankiDeckName: string;
  ankiNoteType: string;
  songVolumeGain: number;
}

const props = defineProps<Props>();
const emit = defineEmits<{
  close: [];
  submit: [payload: AnkiCardPayload];
}>();

const isLoadingLyrics = ref(false);
const allLines = ref<AnkiLyricLine[]>([]);
const timingDisplayLines = ref<DisplayLyricLine[]>([]);
const selectedTimes = ref(new Set<number>());
const lyricListRef = ref<HTMLDivElement | null>(null);
const isSubmitting = ref(false);
const localDeckName = ref(props.ankiDeckName);
const submitFeedback = ref<{ type: 'success' | 'error'; message: string } | null>(null);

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
  const lines = allLines.value;
  const hitIdx = lines.findIndex((l) => l.time === props.hitTime);
  if (hitIdx === -1) return;
  const next = new Set(selectedTimes.value);
  for (let i = Math.max(0, hitIdx - range); i <= Math.min(lines.length - 1, hitIdx + range); i++) {
    next.add(lines[i].time);
  }
  selectedTimes.value = next;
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
      apiGet<{ entries: AnkiLyricLine[] }>(`/api/lyrics-metadata?songId=${encodeURIComponent(songId)}`, '歌词加载'),
      apiClient.songLines(songId)
    ]);
    allLines.value = payload.entries ?? [];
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
    deckName: localDeckName.value.trim() || 'eggrolls-JLPT10k-v3',
    noteType: props.ankiNoteType,
    ankiConnectUrl: props.ankiConnectUrl,
    audioFilePath: '',
    audioStartSec: range.startSec,
    audioEndSec: range.endSec,
    songVolumeGain: props.songVolumeGain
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

function setFeedback(type: 'success' | 'error', message: string) {
  isSubmitting.value = false;
  submitFeedback.value = { type, message };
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
