<template>
  <div v-if="queryInfo" class="mb-3 rounded-[10px] bg-[#edf2ff] px-3 py-2 text-sm text-[#3f4b6d]">
    <div class="flex flex-wrap items-center gap-3">
      <span>原形：{{ queryInfo.displayBase }}</span>
      <span v-if="queryInfo.primaryToken?.reading">读音：{{ queryInfo.primaryToken.reading }}</span>
      <span v-if="queryInfo.primaryToken?.pos">词性：{{ queryInfo.primaryToken.pos }}</span>
    </div>
    <p v-if="queryInfo.normalizedByWanakana && queryInfo.originalWord !== queryInfo.displayWord" class="mt-1 text-xs leading-5 text-[#4a5576]">
      已转换：{{ queryInfo.originalWord }} -> {{ queryInfo.displayWord }}
    </p>
    <p v-if="shouldShowEnglishGloss" class="mt-1 text-xs leading-5 text-[#4a5576]">
      英文释义：
      <span v-if="queryGlossLoading">加载中...</span>
      <span v-else-if="queryEnglishGlosses.length > 0">{{ queryEnglishGlosses.join(' / ') }}</span>
      <span v-else>暂无</span>
    </p>
  </div>

  <div
    v-if="error"
    class="mb-3 rounded-[10px] border border-[rgba(255,114,114,0.4)] bg-[rgba(255,72,72,0.17)] px-3 py-[10px] text-[#ffd2d2]"
  >
    {{ error }}
  </div>

  <div class="min-h-0 flex-1 rounded-[14px] bg-[rgba(245,248,255,0.96)] p-3 overflow-y-auto">
    <div v-if="isSearching" class="px-[14px] py-6 text-center text-[#515b77]">正在搜索...</div>

    <div v-else-if="results.length === 0 && hasSearched" class="px-[14px] py-6 text-center text-[#515b77]">
      没有找到结果，请尝试其他单词。
    </div>

    <div v-else-if="results.length === 0" class="px-[14px] py-6 text-center text-[#515b77]">
      输入关键词开始搜索。
    </div>

    <ul v-else class="flex list-none flex-col gap-3">
      <li
        v-for="(song, songIndex) in results"
        :key="`${song.songId}-${songIndex}`"
        class="rounded-[10px] border border-[#e4e8f4] bg-white px-[10px] py-3"
      >
        <div class="mb-2 text-sm font-semibold text-[#516ad8]">{{ song.songId }}</div>
        <div class="flex flex-col gap-2">
          <div
            v-for="(hit, hitIndex) in song.hits"
            :key="`${song.songId}-${hit.time}-${hitIndex}`"
            class="flex items-start gap-1.5 rounded-[8px] border border-[#edf1fb] bg-[#f8faff]"
          >
            <button
              class="min-w-0 flex-1 cursor-pointer px-[10px] py-2 text-left transition duration-150 ease-out hover:-translate-y-px"
              @click="playResult({ ...hit, songId: song.songId })"
            >
              <div class="mb-[2px] flex items-baseline gap-2">
                <span class="text-xs text-[#999]">@ {{ formatTime(hit.time) }}</span>
              </div>
              <p class="text-sm leading-[1.5] break-words text-[#666]">
                <template v-if="hit.tokens.length > 0">
                  <span
                    v-for="(token, tokenIndex) in hit.tokens"
                    :key="`${song.songId}-${hit.time}-${hitIndex}-${tokenIndex}`"
                    class="rounded-[4px] transition-colors"
                    :class="token.matched ? 'bg-[#ffe79c] px-1 text-[#5f4200] shadow-[inset_0_0_0_1px_rgba(208,146,25,0.22)]' : ''"
                  >
                    {{ token.surface }}
                  </span>
                </template>
                <template v-else>{{ hit.rawText ?? '' }}</template>
              </p>
            </button>
            <button
              class="m-1.5 shrink-0 cursor-pointer self-center rounded-lg border border-[#d4dfff] bg-[#eef2ff] px-2 py-1.5 text-[11px] font-medium text-[#4f68d5] transition hover:bg-[#dce6ff] hover:text-[#3a52be]"
              title="添加到 Anki"
              @click.stop="openAnkiModal({
                baseForm: hit.tokens.find(t => t.matched)?.base ?? hit.tokens[0]?.base ?? '',
                reading: hit.tokens.find(t => t.matched)?.reading ?? '',
                songId: song.songId,
                hitTime: hit.time
              })"
            >
              🃏
            </button>
          </div>
        </div>
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import type { GroupedSearchResult, SearchHitItem as SearchHit } from '../../types/search.js';

interface QueryInfo {
  primaryToken: {
    base: string;
    surface: string;
    reading?: string;
    pos?: string;
  } | null;
  displayBase: string;
  displayWord: string;
  originalWord: string;
  normalizedByWanakana: boolean;
}

interface Props {
  queryInfo: QueryInfo | null;
  shouldShowEnglishGloss: boolean;
  queryGlossLoading: boolean;
  queryEnglishGlosses: string[];
  error: string;
  isSearching: boolean;
  hasSearched: boolean;
  results: GroupedSearchResult[];
  formatTime: (seconds: number) => string;
  playResult: (result: SearchHit) => void | Promise<void>;
  openAnkiModal: (target: { baseForm: string; reading: string; songId: string; hitTime: number }) => void;
}

defineProps<Props>();
</script>
