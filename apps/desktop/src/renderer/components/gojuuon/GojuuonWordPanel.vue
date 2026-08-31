<template>
  <div class="flex min-h-0 flex-col rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)] p-4">
    <div v-if="isLoading" class="flex h-full items-center justify-center text-sm text-[var(--ok-text-secondary)]">
      正在加载单词数据...
    </div>
    <div v-else-if="loadError" class="flex h-full items-center justify-center text-sm text-[var(--ok-danger)]">
      {{ loadError }}
    </div>
    <div v-else-if="!selectedKana" class="flex h-full items-center justify-center text-sm text-[var(--ok-text-muted)]">
      点击左侧五十音，查看相关单词
    </div>
    <div
      v-else-if="totalCount === 0"
      class="flex h-full items-center justify-center text-sm text-[var(--ok-text-muted)]"
    >
      暂无与「{{ selectedKana }}」相关的单词
    </div>

    <template v-else>
      <p class="mb-3 shrink-0 text-sm font-semibold text-[var(--ok-text-primary)]">
        与「{{ selectedKana }}」相关的单词 · {{ totalCount }} 个
      </p>

      <div class="ok-scroll min-h-0 flex-1 overflow-y-auto">
        <Accordion
          type="single"
          collapsible
          :model-value="expandedWord ?? undefined"
          @update:model-value="onAccordionUpdate"
        >
          <div class="flex flex-col gap-4">
            <section v-if="visibleStarts.length > 0">
              <h3 class="mb-2 text-xs font-medium text-[var(--ok-text-muted)]">「{{ selectedKana }}」开头</h3>
              <div class="flex flex-col gap-2">
                <GojuuonWordItem
                  v-for="entry in visibleStarts"
                  :key="entry.word"
                  :entry="entry"
                  :lyrics="getWordLyrics(entry.word)"
                  :is-loading-lyrics="lyricsLoading[entry.word] ?? false"
                  :lyrics-error="lyricsErrors[entry.word] ?? ''"
                  :line-play-state="linePlayState"
                  :line-end-time="(songId, time) => getLineEndTime(entry.word, songId, time)"
                  :format-time="formatTime"
                  @play-line="$emit('play-line', $event)"
                />
                <button
                  v-if="remainingStartsCount > 0"
                  type="button"
                  class="self-center rounded-lg border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-4 py-1.5 text-sm text-[var(--ok-text-primary)] transition hover:bg-[var(--ok-chip-hover)]"
                  @click="$emit('load-more-starts')"
                >
                  加载更多（剩余 {{ remainingStartsCount }} 个）
                </button>
              </div>
            </section>

            <section v-if="visibleContains.length > 0">
              <h3 class="mb-2 text-xs font-medium text-[var(--ok-text-muted)]">包含「{{ selectedKana }}」</h3>
              <div class="flex flex-col gap-2">
                <GojuuonWordItem
                  v-for="entry in visibleContains"
                  :key="entry.word"
                  :entry="entry"
                  :lyrics="getWordLyrics(entry.word)"
                  :is-loading-lyrics="lyricsLoading[entry.word] ?? false"
                  :lyrics-error="lyricsErrors[entry.word] ?? ''"
                  :line-play-state="linePlayState"
                  :line-end-time="(songId, time) => getLineEndTime(entry.word, songId, time)"
                  :format-time="formatTime"
                  @play-line="$emit('play-line', $event)"
                />
                <button
                  v-if="remainingContainsCount > 0"
                  type="button"
                  class="self-center rounded-lg border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-4 py-1.5 text-sm text-[var(--ok-text-primary)] transition hover:bg-[var(--ok-chip-hover)]"
                  @click="$emit('load-more-contains')"
                >
                  加载更多（剩余 {{ remainingContainsCount }} 个）
                </button>
              </div>
            </section>
          </div>
        </Accordion>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { Accordion } from '../ui/accordion';
import GojuuonWordItem from './GojuuonWordItem.vue';
import type {
  GojuuonLinePlayPayload,
  GojuuonLinePlayState,
  GojuuonWordEntry,
  GojuuonWordLyrics
} from '../../../types/gojuuon.js';

interface Props {
  /** '' = 未选中任何假名 */
  selectedKana: string;
  /** 开头组当前可见切片（分页） */
  visibleStarts: GojuuonWordEntry[];
  /** 包含组当前可见切片（分页） */
  visibleContains: GojuuonWordEntry[];
  /** 开头组剩余数 > 0 时组尾显示「加载更多」 */
  remainingStartsCount: number;
  /** 包含组剩余数 > 0 时组尾显示「加载更多」 */
  remainingContainsCount: number;
  totalCount: number;
  isLoading: boolean;
  loadError: string;
  /** 单开手风琴当前展开的词 */
  expandedWord: string | null;
  lyricsLoading: Record<string, boolean>;
  lyricsErrors: Record<string, string>;
  getWordLyrics: (word: string) => GojuuonWordLyrics | null;
  getLineEndTime: (word: string, songId: string, time: number) => number | null;
  linePlayState: GojuuonLinePlayState;
  formatTime: (seconds: number) => string;
}

defineProps<Props>();

const emit = defineEmits<{
  'toggle-word': [word: string];
  'play-line': [payload: GojuuonLinePlayPayload];
  'load-more-starts': [];
  'load-more-contains': [];
}>();

// reka-ui 单开手风琴：展开新项上抛该项 value；收起当前项上抛 undefined（以 '' 表示收起）
const onAccordionUpdate = (value: string | undefined): void => {
  emit('toggle-word', value ?? '');
};
</script>
