<template>
  <div class="flex h-full gap-6 p-4">
    <!-- 左栏：五十音图（三种假名显示模式） -->
    <div class="flex w-[420px] shrink-0 flex-col gap-4">
      <Tabs :model-value="displayMode" @update:model-value="onUpdateDisplayMode">
        <TabsList class="w-full">
          <TabsTrigger value="hiragana">平假名</TabsTrigger>
          <TabsTrigger value="katakana">片假名</TabsTrigger>
          <TabsTrigger value="contrast">对照</TabsTrigger>
        </TabsList>
      </Tabs>

      <div class="ok-scroll min-h-0 flex-1 overflow-y-auto">
        <div class="grid grid-cols-5 gap-3">
          <KanaTile
            v-for="kana in kanaGrid"
            :key="kana"
            :kana="kana"
            :mode="displayMode"
            :selected="kana === selectedKana"
            @click="$emit('select-kana', kana)"
          />
        </div>
      </div>
    </div>

    <!-- 右栏：所选音的单词区（开头/包含分组 + 手风琴歌词句） -->
    <GojuuonWordPanel
      class="min-w-0 flex-1"
      :selected-kana="selectedKana"
      :visible-starts="visibleStarts"
      :visible-contains="visibleContains"
      :remaining-starts-count="remainingStartsCount"
      :remaining-contains-count="remainingContainsCount"
      :total-count="totalCount"
      :is-loading="isLoading"
      :load-error="loadError"
      :expanded-word="expandedWord"
      :lyrics-loading="lyricsLoading"
      :lyrics-errors="lyricsErrors"
      :get-word-lyrics="getWordLyrics"
      :get-line-end-time="getLineEndTime"
      :line-play-state="linePlayState"
      :format-time="formatTime"
      @toggle-word="$emit('toggle-word', $event)"
      @play-line="playLine"
      @load-more-starts="$emit('load-more-starts')"
      @load-more-contains="$emit('load-more-contains')"
    />
  </div>
</template>

<script setup lang="ts">
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs';
import KanaTile from '../components/gojuuon/KanaTile.vue';
import GojuuonWordPanel from '../components/gojuuon/GojuuonWordPanel.vue';
import type { KanaDisplayMode } from '../data/gojuuon.js';
import type {
  GojuuonLinePlayPayload,
  GojuuonLinePlayState,
  GojuuonWordEntry,
  GojuuonWordLyrics
} from '@shared/types/gojuuon.js';

interface Props {
  kanaGrid: string[];
  displayMode: KanaDisplayMode;
  /** '' = 未选中任何假名 */
  selectedKana: string;
  /** 开头组当前可见切片（分页） */
  visibleStarts: GojuuonWordEntry[];
  /** 包含组当前可见切片（分页） */
  visibleContains: GojuuonWordEntry[];
  remainingStartsCount: number;
  remainingContainsCount: number;
  totalCount: number;
  isLoading: boolean;
  loadError: string;
  expandedWord: string | null;
  lyricsLoading: Record<string, boolean>;
  lyricsErrors: Record<string, string>;
  getWordLyrics: (word: string) => GojuuonWordLyrics | null;
  getLineEndTime: (word: string, songId: string, time: number) => number | null;
  linePlayState: GojuuonLinePlayState;
  formatTime: (seconds: number) => string;
  /** App.vue 状态机路由：播放 / 暂停 / 继续 由 App 决定 */
  playLine: (payload: GojuuonLinePlayPayload) => void;
}

defineProps<Props>();

const emit = defineEmits<{
  'select-kana': [kana: string];
  'update:display-mode': [mode: KanaDisplayMode];
  'toggle-word': [word: string];
  'load-more-starts': [];
  'load-more-contains': [];
}>();

// 切换显示模式只改变图表显示，不改变选中状态与右侧结果
const onUpdateDisplayMode = (value: string): void => {
  if (value === 'hiragana' || value === 'katakana' || value === 'contrast') {
    emit('update:display-mode', value);
  }
};
</script>
