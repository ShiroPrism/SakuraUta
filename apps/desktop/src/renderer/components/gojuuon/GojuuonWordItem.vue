<template>
  <AccordionItem
    :value="entry.word"
    class="rounded-[10px] border border-[var(--ok-control-border)] bg-[var(--ok-surface-2)]"
  >
    <AccordionTrigger class="items-center px-4 py-3 font-normal hover:no-underline">
      <span class="flex min-w-0 items-baseline gap-2">
        <span class="font-medium text-[var(--ok-text-primary)]">{{ entry.word }}</span>
        <span class="text-xs text-[var(--ok-text-secondary)]">{{ entry.reading }}</span>
      </span>
    </AccordionTrigger>

    <AccordionContent class="px-4 pb-3">
      <div v-if="isLoadingLyrics" class="py-3 text-center text-xs text-[var(--ok-text-muted)]">歌词句加载中...</div>
      <div v-else-if="lyricsError" class="py-3 text-center text-xs text-[var(--ok-danger)]">{{ lyricsError }}</div>
      <div
        v-else-if="!lyrics || lyrics.groups.length === 0"
        class="py-3 text-center text-xs text-[var(--ok-text-muted)]"
      >
        未找到包含该词的歌词句
      </div>

      <div v-else class="flex flex-col gap-3">
        <div v-for="group in lyrics.groups" :key="group.songId">
          <div class="mb-2 text-xs font-semibold text-[var(--ok-brand-text)]">{{ group.songId }}</div>
          <div class="flex flex-col gap-2">
            <div
              v-for="(hit, hitIndex) in group.hits"
              :key="`${group.songId}-${hit.time}-${hitIndex}`"
              class="flex items-start gap-1.5 rounded-[8px] border bg-[var(--ok-control-bg)]"
              :class="
                isLineActive(group.songId, hit.time)
                  ? 'border-[color-mix(in_srgb,var(--ok-brand-text)_45%,transparent)]'
                  : 'border-[var(--ok-divider)]'
              "
            >
              <button
                class="min-w-0 flex-1 cursor-pointer rounded-[8px] px-[10px] py-2 text-left transition-colors duration-150 ease-out hover:bg-[var(--ok-control-hover)]"
                @click="onLineClick(group.songId, hit.time)"
              >
                <div class="mb-[2px] flex items-baseline gap-2">
                  <span class="text-xs text-[var(--ok-text-muted)]">@ {{ formatTime(hit.time) }}</span>
                </div>
                <p class="text-sm leading-[1.5] break-words text-[var(--ok-text-secondary)]">
                  {{ displayText(hit) }}
                </p>
              </button>
              <button
                class="m-1.5 inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center self-center rounded-lg border border-[var(--ok-border)] text-[var(--ok-text-secondary)] transition-colors hover:border-[color-mix(in_srgb,var(--ok-brand-text)_45%,transparent)] hover:bg-[var(--ok-brand-subtle)] hover:text-[var(--ok-brand-text)]"
                :title="lineButtonTitle(group.songId, hit.time)"
                @click.stop="onLineClick(group.songId, hit.time)"
              >
                <Pause v-if="isLinePlayingActive(group.songId, hit.time)" class="h-3.5 w-3.5" />
                <Play v-else class="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </AccordionContent>
  </AccordionItem>
</template>

<script setup lang="ts">
import { Pause, Play } from 'lucide-vue-next';
import { AccordionContent, AccordionItem, AccordionTrigger } from '../ui/accordion';
import type { SearchHitItem } from '../../../types/search.js';
import type {
  GojuuonLinePlayPayload,
  GojuuonLinePlayState,
  GojuuonWordEntry,
  GojuuonWordLyrics
} from '../../../types/gojuuon.js';

interface Props {
  entry: GojuuonWordEntry;
  /** 首次展开时惰性加载并缓存的歌词句数据；未加载完成为 null */
  lyrics: GojuuonWordLyrics | null;
  isLoadingLyrics: boolean;
  lyricsError: string;
  linePlayState: GojuuonLinePlayState;
  lineEndTime: (songId: string, time: number) => number | null;
  formatTime: (seconds: number) => string;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  'play-line': [payload: GojuuonLinePlayPayload];
}>();

const lineKey = (songId: string, time: number): string => `${songId}@${time}`;

const isLineActive = (songId: string, time: number): boolean => props.linePlayState.activeKey === lineKey(songId, time);

const isLinePlayingActive = (songId: string, time: number): boolean =>
  isLineActive(songId, time) && props.linePlayState.isPlaying && !props.linePlayState.isPaused;

const lineButtonTitle = (songId: string, time: number): string => {
  if (!isLineActive(songId, time)) {
    return '播放该句';
  }
  return props.linePlayState.isPaused ? '继续播放' : '暂停';
};

const displayText = (hit: SearchHitItem): string => hit.rawText ?? hit.tokens.map((token) => token.surface).join('');

// 点击歌词句（行体或播放按钮）统一上抛，由 App.vue 按状态机路由播放/暂停/继续
const onLineClick = (songId: string, time: number): void => {
  emit('play-line', {
    songId,
    time,
    end: props.lineEndTime(songId, time),
    key: lineKey(songId, time)
  });
};
</script>
