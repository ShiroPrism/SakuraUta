<template>
  <div class="flex h-full flex-col p-6">
    <div class="flex min-h-0 flex-1 flex-col gap-4">
      <div class="flex items-center justify-between gap-3">
        <div class="flex items-center gap-2">
          <select
            :value="scope"
            class="rounded-lg border border-[var(--ok-border)] bg-[var(--ok-surface-2)] px-3 py-1.5 text-sm"
            :style="{ color: 'var(--ok-text-primary)' }"
            @change="$emit('update:scope', ($event.target as HTMLSelectElement).value)"
          >
            <option value="library">整个曲库</option>
            <option value="playlist">当前播放列表</option>
          </select>
          <select
            :value="posFilter"
            class="rounded-lg border border-[var(--ok-border)] bg-[var(--ok-surface-2)] px-3 py-1.5 text-sm"
            :style="{ color: 'var(--ok-text-primary)' }"
            @change="$emit('update:pos-filter', ($event.target as HTMLSelectElement).value)"
          >
            <option value="content">实词</option>
            <option value="noun">名词</option>
            <option value="verb">动词</option>
            <option value="adjective">形容词</option>
            <option value="adverb">副词</option>
            <option value="all">全部</option>
          </select>
        </div>
        <p
          v-if="!isLoading && !loadError && !isRebuilding && stats.length > 0"
          class="text-xs text-[var(--ok-text-muted)]"
        >
          共 {{ totalCount }} 次 · {{ totalWords }} 个单词
        </p>
      </div>

      <div
        class="min-h-0 flex-1 overflow-y-auto rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)] p-4"
      >
        <div v-if="isLoading" class="flex h-full items-center justify-center text-sm text-[var(--ok-text-secondary)]">
          正在加载词频统计...
        </div>
        <div v-else-if="loadError" class="flex h-full items-center justify-center text-sm text-[var(--ok-danger)]">
          {{ loadError }}
        </div>
        <div
          v-else-if="isRebuilding"
          class="flex h-full items-center justify-center text-sm text-[var(--ok-text-secondary)]"
        >
          曲库正在重建索引，词频统计将在完成后自动更新
        </div>
        <div
          v-else-if="stats.length === 0"
          class="flex h-full items-center justify-center text-sm text-[var(--ok-text-muted)]"
        >
          {{ scope === 'playlist' ? '当前播放列表为空' : '暂无词频数据' }}
        </div>
        <template v-else>
          <table class="w-full text-left text-sm">
            <thead class="sticky top-0 bg-[var(--ok-surface-1)] text-[var(--ok-text-secondary)]">
              <tr>
                <th class="pb-2 font-medium">#</th>
                <th class="pb-2 font-medium">单词</th>
                <th class="pb-2 font-medium">平假名</th>
                <th class="pb-2 font-medium">罗马音</th>
                <th class="pb-2 font-medium">词性</th>
                <th class="pb-2 font-medium">次数</th>
                <th class="pb-2 font-medium">占比</th>
                <th class="pb-2 text-center font-medium">搜词</th>
              </tr>
            </thead>
            <tbody class="text-[var(--ok-text-primary)]">
              <WordStatRow
                v-for="(stat, index) in stats"
                :key="stat.word"
                :rank="index + 1"
                :stat="stat"
                @select="$emit('select-word', $event)"
                @detail="(rowStat, event) => $emit('open-detail', rowStat, event)"
              />
            </tbody>
          </table>

          <div v-if="remainingCount > 0" class="mt-4 flex flex-col items-center gap-2">
            <p class="text-xs text-[var(--ok-text-muted)]">还有 {{ remainingCount }} 个单词</p>
            <button
              type="button"
              class="rounded-lg border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-4 py-1.5 text-sm text-[var(--ok-text-primary)] transition hover:bg-[var(--ok-chip-hover)]"
              @click="$emit('load-more')"
            >
              加载更多
            </button>
          </div>
        </template>
      </div>
    </div>

    <WordDetailPopup
      v-if="isWordDetailVisible"
      :selected-token="detailToken"
      :word-detail="wordDetail"
      :is-loading="isLoadingWordDetail"
      :position="wordDetailPosition"
      @close="$emit('close-detail')"
    />
  </div>
</template>

<script setup lang="ts">
import WordDetailPopup from '../components/WordDetailPopup.vue';
import WordStatRow from '../components/stats/WordStatRow.vue';
import type { WordStat } from '../types/ui.js';
import type { TokenDetail, WordDetailResponse } from '@shared/types/tokenization.js';

interface Props {
  stats: WordStat[];
  scope: string;
  posFilter: string;
  totalCount: number;
  totalWords: number;
  remainingCount: number;
  isLoading: boolean;
  loadError: string;
  /** 曲库重建进行中（ADR-0018）：此时 lyric_tokens 正在被重写，不展示统计以免误导 */
  isRebuilding: boolean;
  detailToken: TokenDetail | null;
  wordDetail: WordDetailResponse | null;
  isLoadingWordDetail: boolean;
  isWordDetailVisible: boolean;
  wordDetailPosition: { x: number; y: number };
}

defineProps<Props>();

defineEmits<{
  'update:scope': [value: string];
  'update:pos-filter': [value: string];
  'load-more': [];
  'select-word': [word: string];
  'open-detail': [stat: WordStat, event: MouseEvent];
  'close-detail': [];
}>();
</script>
