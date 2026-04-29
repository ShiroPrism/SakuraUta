<template>
  <div class="flex h-full min-h-0 flex-col overflow-hidden pt-12">
    <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
      <div class="flex flex-wrap items-center gap-2 text-xs text-[rgba(220,231,255,0.78)]">
        <button
          class="cursor-pointer rounded-full border px-3 py-1.5 backdrop-blur-sm transition"
          :class="showMetadataTranslation ? 'border-white bg-white/20 text-white' : 'border-white/22 bg-[rgba(12,20,40,0.56)] hover:bg-[rgba(18,30,58,0.66)]'"
          @click="toggleMetadataTranslation"
        >
          翻译
        </button>
        <button
          class="cursor-pointer rounded-full border px-3 py-1.5 backdrop-blur-sm transition"
          :class="showMetadataRomaji ? 'border-white bg-white/20 text-white' : 'border-white/22 bg-[rgba(12,20,40,0.56)] hover:bg-[rgba(18,30,58,0.66)]'"
          @click="toggleMetadataRomaji"
        >
          罗马音
        </button>
        <button
          class="cursor-pointer rounded-full border px-3 py-1.5 backdrop-blur-sm transition"
          :class="showMetadataTimeline ? 'border-white bg-white/20 text-white' : 'border-white/22 bg-[rgba(12,20,40,0.56)] hover:bg-[rgba(18,30,58,0.66)]'"
          @click="toggleMetadataTimeline"
        >
          时间轴
        </button>
        <button
          class="cursor-pointer rounded-full border px-3 py-1.5 backdrop-blur-sm transition"
          :class="isMultiSelectEnabled ? 'border-white bg-white/20 text-white' : 'border-white/22 bg-[rgba(12,20,40,0.56)] hover:bg-[rgba(18,30,58,0.66)]'"
          @click="toggleMultiSelect"
        >
          多选
        </button>
        <template v-if="isMultiSelectEnabled && selectedLineKeys.size > 0">
          <button
            class="cursor-pointer rounded-full border border-white/22 bg-[rgba(12,20,40,0.56)] px-3 py-1.5 text-[rgba(226,236,255,0.92)] transition hover:bg-[rgba(18,30,58,0.66)]"
            @click="playSelected"
          >
            {{ isShadowActiveForSelected && !shadowIsLooping ? '停止' : '播放所选' }}
          </button>
          <button
            class="cursor-pointer rounded-full border border-white/22 bg-[rgba(12,20,40,0.56)] px-3 py-1.5 text-[rgba(226,236,255,0.92)] transition hover:bg-[rgba(18,30,58,0.66)]"
            @click="loopSelected"
          >
            {{ isShadowActiveForSelected && shadowIsLooping ? '停止循环' : '循环所选' }}
          </button>
          <button
            class="cursor-pointer rounded-full border border-white/22 bg-[rgba(12,20,40,0.56)] px-3 py-1.5 text-[rgba(226,236,255,0.92)] transition hover:bg-[rgba(18,30,58,0.66)] disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="selectedLineKeys.size === 0"
            @click="copySelectedLines"
          >
            {{ selectedCopyLabel }}
          </button>
        </template>
        <button
          v-else-if="isMultiSelectEnabled"
          class="cursor-pointer rounded-full border border-white/22 bg-[rgba(12,20,40,0.56)] px-3 py-1.5 text-[rgba(226,236,255,0.92)] transition hover:bg-[rgba(18,30,58,0.66)] disabled:cursor-not-allowed disabled:opacity-50"
          disabled
          @click="copySelectedLines"
        >
          {{ selectedCopyLabel }}
        </button>
      </div>

      <div class="flex flex-wrap items-center gap-2 text-xs text-[rgba(220,231,255,0.78)]">
        <button
          class="cursor-pointer rounded-full border border-white/22 bg-[rgba(12,20,40,0.56)] px-3 py-1.5 text-[rgba(226,236,255,0.92)] transition hover:bg-[rgba(18,30,58,0.66)]"
          @click="copyDisplayedMetadata"
        >
          {{ metadataCopyLabel }}
        </button>
      </div>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto rounded-[18px] border border-white/14 bg-[rgba(7,14,29,0.46)] p-4 text-[rgba(232,239,255,0.92)] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
      <div v-if="isLoading" class="grid h-full place-items-center text-sm text-[rgba(214,224,252,0.7)]">歌词元信息加载中...</div>

      <div v-else-if="error" class="rounded-[14px] border border-[rgba(255,114,114,0.35)] bg-[rgba(255,72,72,0.12)] px-4 py-3 text-sm text-[#ffd2d2]">
        {{ error }}
      </div>

      <div v-else-if="!metadata" class="grid h-full place-items-center text-sm text-[rgba(214,224,252,0.7)]">当前歌曲没有可显示的歌词文件元信息。</div>

      <div v-else class="select-text space-y-4">
        <section class="rounded-[14px] border border-white/10 bg-[rgba(255,255,255,0.03)] p-3">
          <p class="text-[11px] uppercase tracking-[0.24em] text-[rgba(177,196,234,0.62)]">LRC Source</p>
          <p class="mt-2 break-all text-sm leading-6 text-[rgba(235,241,255,0.86)]">{{ metadata.sourcePath }}</p>
        </section>

        <section class="rounded-[14px] border border-white/10 bg-[rgba(255,255,255,0.03)] p-3">
          <div class="mb-3 flex items-center justify-between gap-2">
            <p class="text-[11px] uppercase tracking-[0.24em] text-[rgba(177,196,234,0.62)]">Text Metadata</p>
            <span class="text-xs text-[rgba(200,214,245,0.62)]">只读，可选择复制</span>
          </div>

          <div v-if="metadata.tags.length > 0" class="grid gap-2">
            <div v-for="tag in metadata.tags" :key="`${tag.key}-${tag.rawText}`" class="grid grid-cols-[88px_1fr] gap-3 rounded-[10px] border border-white/8 bg-[rgba(255,255,255,0.02)] px-3 py-2">
              <span class="text-xs uppercase tracking-[0.18em] text-[rgba(180,198,235,0.7)]">{{ tag.label }}</span>
              <span class="text-sm leading-6 text-[rgba(236,242,255,0.9)]">{{ tag.value }}</span>
            </div>
          </div>
          <p v-else class="text-sm text-[rgba(200,214,245,0.68)]">未发现标签元信息。</p>
        </section>

        <section class="rounded-[14px] border border-white/10 bg-[rgba(255,255,255,0.03)] p-3">
          <div class="mb-3 flex items-center justify-between gap-2">
            <p class="text-[11px] uppercase tracking-[0.24em] text-[rgba(177,196,234,0.62)]">Timed Lyrics</p>
            <span class="text-xs text-[rgba(200,214,245,0.62)]">{{ metadata.entries.length }} 行</span>
          </div>

          <div v-if="metadata.entries.length > 0" class="space-y-2">
            <div
              v-for="(entry, entryIndex) in metadata.entries"
              :key="buildEntryKey(entry, entryIndex)"
              class="group rounded-[12px] border border-white/8 bg-[rgba(255,255,255,0.02)] px-3 py-2 transition-colors"
              :class="selectedLineKeys.has(buildEntryKey(entry, entryIndex)) ? 'border-sky-300/50 bg-[rgba(143,196,255,0.12)]' : ''"
              @click="toggleLineSelection(buildEntryKey(entry, entryIndex))"
            >
              <div class="flex items-start gap-3">
                <label v-if="isMultiSelectEnabled" class="mt-1 flex-shrink-0">
                  <input
                    type="checkbox"
                    class="h-4 w-4 cursor-pointer accent-sky-400"
                    :checked="selectedLineKeys.has(buildEntryKey(entry, entryIndex))"
                    @click.stop
                    @change="toggleLineSelection(buildEntryKey(entry, entryIndex))"
                  />
                </label>
                <span v-if="showMetadataTimeline" class="w-[72px] flex-shrink-0 pt-0.5 font-mono text-xs tracking-[0.08em] text-[rgba(170,190,233,0.76)]">{{ entry.timestampLabel }}</span>
                <div class="min-w-0 flex-1">
                  <p class="whitespace-pre-wrap break-words text-base leading-7 font-medium text-[rgba(235,241,255,0.9)]">
                    {{ entry.rawText || ' ' }}
                  </p>
                  <p v-if="showMetadataRomaji && getRomaji(entry.time)" class="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-[rgba(198,212,244,0.82)]">
                    {{ getRomaji(entry.time) }}
                  </p>
                  <p v-if="showMetadataTranslation && entry.translationText" class="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-[rgba(198,212,244,0.82)]">
                    {{ entry.translationText }}
                  </p>
                </div>
                <div class="ml-2 flex flex-shrink-0 items-center gap-1 opacity-0 transition group-hover:opacity-100">
                  <button
                    class="cursor-pointer rounded-md border px-2 py-1 text-xs text-[rgba(226,236,255,0.92)] backdrop-blur-sm transition"
                    :class="shadowActiveKey === buildEntryKey(entry, entryIndex) && !shadowIsLooping ? 'border-sky-400/70 bg-sky-400/25 text-sky-200' : 'border-white/22 bg-[rgba(12,20,40,0.56)] hover:bg-[rgba(18,30,58,0.66)]'"
                    :title="shadowActiveKey === buildEntryKey(entry, entryIndex) && !shadowIsLooping ? '停止播放' : '播放此句'"
                    @click.stop="playSingleLineForEntry(entry, entryIndex)"
                  >▶</button>
                  <button
                    class="cursor-pointer rounded-md border px-2 py-1 text-xs text-[rgba(226,236,255,0.92)] backdrop-blur-sm transition"
                    :class="shadowActiveKey === buildEntryKey(entry, entryIndex) && shadowIsLooping ? 'border-sky-400/70 bg-sky-400/25 text-sky-200' : 'border-white/22 bg-[rgba(12,20,40,0.56)] hover:bg-[rgba(18,30,58,0.66)]'"
                    :title="shadowActiveKey === buildEntryKey(entry, entryIndex) && shadowIsLooping ? '停止循环' : '循环此句'"
                    @click.stop="loopSingleLineForEntry(entry, entryIndex)"
                  >↺</button>
                  <button
                    class="cursor-pointer rounded-md border border-white/22 bg-[rgba(12,20,40,0.56)] px-2 py-1 text-xs text-[rgba(226,236,255,0.92)] transition hover:bg-[rgba(18,30,58,0.66)]"
                    @click.stop="copyLine(entry, entryIndex)"
                  >
                    {{ perLineCopyLabel[buildEntryKey(entry, entryIndex)] ?? '复制' }}
                  </button>
                </div>
              </div>
            </div>
          </div>
          <p v-else class="text-sm text-[rgba(200,214,245,0.68)]">未发现带时间轴的歌词内容。</p>
        </section>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch, computed } from 'vue';
import type { LyricsFileMetadata } from '../composables/useLyricsMetadata.js';

interface Props {
  metadata: LyricsFileMetadata | null;
  isLoading: boolean;
  error: string;
  showMetadataTranslation: boolean;
  showMetadataRomaji: boolean;
  showMetadataTimeline: boolean;
  toggleMetadataTranslation: () => void;
  toggleMetadataRomaji: () => void;
  toggleMetadataTimeline: () => void;
  metadataRomajiByTime: Record<string, string>;
  // shadow reading
  isShadowPlaying: boolean;
  shadowActiveKey: string;
  shadowIsLooping: boolean;
  playSingleLine: (startSec: number, endSec: number | null, key: string) => void;
  loopSingleLine: (startSec: number, endSec: number | null, key: string) => void;
  playMultipleSegments: (segments: { start: number; end: number | null }[], key: string) => void;
  loopMultipleSegments: (segments: { start: number; end: number | null }[], key: string) => void;
  stopShadowReading: () => void;
}

const props = defineProps<Props>();
const metadataCopyLabel = ref('复制');
const selectedCopyLabel = ref('复制所选');
const isMultiSelectEnabled = ref(false);
const selectedLineKeys = ref<Set<string>>(new Set());
const perLineCopyLabel = ref<Record<string, string>>({});

const SELECTED_MULTI_KEY = '__selected__';

const keyForTime = (time: number) => time.toFixed(3);

const buildEntryKey = (entry: { time: number; rawText: string }, index: number) => `${entry.time.toFixed(3)}:${index}:${entry.rawText}`;

const getEntryEndTime = (index: number): number | null => {
  const entries = props.metadata?.entries;
  if (!entries) return null;
  const next = entries[index + 1];
  return next ? next.time : null;
};

const isShadowActiveForSelected = computed(() => props.shadowActiveKey === SELECTED_MULTI_KEY && props.isShadowPlaying);

const getRomaji = (time: number) => props.metadataRomajiByTime[keyForTime(time)] ?? '';

const buildSingleEntryText = (entry: { timestampLabel: string; time: number; rawText: string; translationText?: string }) => {
  const prefix = props.showMetadataTimeline ? `${entry.timestampLabel} ` : '';
  const lines = [`${prefix}${entry.rawText}`.trimEnd()];

  if (props.showMetadataRomaji) {
    const romaji = getRomaji(entry.time);
    if (romaji) {
      lines.push(`${prefix}${romaji}`.trimEnd());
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

  const headerLines = [
    `LRC Source: ${props.metadata.sourcePath}`,
    '',
    'Text Metadata:'
  ];

  const tagLines = props.metadata.tags.length > 0
    ? props.metadata.tags.map((tag) => `${tag.label}: ${tag.value}`)
    : ['未发现标签元信息'];

  const lyricLines = props.metadata.entries.length > 0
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

const playSingleLineForEntry = (entry: { time: number; rawText: string }, index: number) => {
  const key = buildEntryKey(entry, index);
  props.playSingleLine(entry.time, getEntryEndTime(index), key);
};

const loopSingleLineForEntry = (entry: { time: number; rawText: string }, index: number) => {
  const key = buildEntryKey(entry, index);
  props.loopSingleLine(entry.time, getEntryEndTime(index), key);
};

const buildSelectedSegments = () => {
  if (!props.metadata) return [];
  return props.metadata.entries
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry, index }) => selectedLineKeys.value.has(buildEntryKey(entry, index)))
    .map(({ entry, index }) => ({ start: entry.time, end: getEntryEndTime(index) }));
};

const playSelected = () => {
  const segments = buildSelectedSegments();
  if (segments.length === 0) return;
  props.playMultipleSegments(segments, SELECTED_MULTI_KEY);
};

const loopSelected = () => {
  const segments = buildSelectedSegments();
  if (segments.length === 0) return;
  props.loopMultipleSegments(segments, SELECTED_MULTI_KEY);
};

const copyLine = async (entry: { timestampLabel: string; time: number; rawText: string; translationText?: string }, index: number) => {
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
      [key]: '失败'
    };
  }

  window.setTimeout(() => {
    perLineCopyLabel.value = {
      ...perLineCopyLabel.value,
      [key]: '复制'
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

watch(() => props.metadata?.sourcePath, () => {
  resetSelectedLines();
  isMultiSelectEnabled.value = false;
  perLineCopyLabel.value = {};
  props.stopShadowReading();
});
</script>