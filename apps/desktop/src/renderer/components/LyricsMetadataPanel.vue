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
          :class="showMetadataTimeline ? 'border-white bg-white/20 text-white' : 'border-white/22 bg-[rgba(12,20,40,0.56)] hover:bg-[rgba(18,30,58,0.66)]'"
          @click="toggleMetadataTimeline"
        >
          时间轴
        </button>
      </div>

      <div class="flex flex-wrap items-center gap-2 text-xs text-[rgba(220,231,255,0.78)]">
        <label class="flex items-center gap-2 rounded-full border border-white/18 bg-[rgba(12,20,40,0.56)] px-3 py-1.5">
          <span>当前歌词颜色</span>
          <input :value="metadataCurrentLineColor" type="color" class="h-6 w-6 cursor-pointer rounded border-0 bg-transparent p-0" @input="onMetadataCurrentLineColorInput" />
        </label>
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
              v-for="entry in metadata.entries"
              :key="`${entry.time}-${entry.rawText}`"
              class="rounded-[12px] border px-3 py-2 transition-colors"
              :class="entry.time === activeLyricTime ? 'border-white/18 bg-[rgba(255,255,255,0.08)]' : 'border-white/8 bg-[rgba(255,255,255,0.02)]'"
            >
              <div class="flex items-start gap-3">
                <span v-if="showMetadataTimeline" class="w-[72px] flex-shrink-0 pt-0.5 font-mono text-xs tracking-[0.08em] text-[rgba(170,190,233,0.76)]">{{ entry.timestampLabel }}</span>
                <div class="min-w-0 flex-1">
                  <p class="whitespace-pre-wrap break-words text-base leading-7" :style="entry.time === activeLyricTime ? activeLineStyle : undefined" :class="entry.time === activeLyricTime ? 'font-bold' : 'font-medium text-[rgba(235,241,255,0.9)]'">
                    {{ entry.rawText || ' ' }}
                  </p>
                  <p v-if="showMetadataTranslation && entry.translationText" class="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-[rgba(198,212,244,0.82)]">
                    {{ entry.translationText }}
                  </p>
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
import { computed, ref } from 'vue';
import type { LyricsFileMetadata } from '../composables/useLyricsMetadata.js';

interface Props {
  metadata: LyricsFileMetadata | null;
  isLoading: boolean;
  error: string;
  activeLyricTime: number | null;
  showMetadataTranslation: boolean;
  showMetadataTimeline: boolean;
  metadataCurrentLineColor: string;
  toggleMetadataTranslation: () => void;
  toggleMetadataTimeline: () => void;
  onMetadataCurrentLineColorInput: (event: Event) => void;
}

const props = defineProps<Props>();
const metadataCopyLabel = ref('复制');

const activeLineStyle = computed(() => ({
  color: props.metadataCurrentLineColor
}));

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
    ? props.metadata.entries.flatMap((entry) => {
        const prefix = props.showMetadataTimeline ? `${entry.timestampLabel} ` : '';
        const lines = [`${prefix}${entry.rawText}`.trimEnd()];
        if (props.showMetadataTranslation && entry.translationText) {
          lines.push(`${prefix}${entry.translationText}`.trimEnd());
        }
        return lines;
      })
    : ['未发现带时间轴的歌词内容'];

  return [...headerLines, ...tagLines, '', 'Timed Lyrics:', ...lyricLines].join('\n');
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
</script>