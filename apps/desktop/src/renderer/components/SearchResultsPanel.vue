<template>
  <div
    v-if="queryInfo"
    class="mb-3 rounded-[10px] border border-[rgba(64,96,239,0.24)] bg-[rgba(249,245,255,0.96)] px-3 py-2 text-sm text-[var(--ok-paper-text)] shadow-[0_8px_18px_rgba(56,40,92,0.08)]"
  >
    <div class="flex flex-wrap items-center gap-3">
      <span class="font-medium text-[var(--ok-paper-text)]">原形：{{ queryInfo.displayBase }}</span>
      <span v-if="queryInfo.primaryToken?.reading" class="text-[var(--ok-paper-muted)]"
        >读音：{{ queryInfo.primaryToken.reading }}</span
      >
      <span
        v-if="queryInfo.primaryToken?.pos"
        class="rounded-full border border-[rgba(167,78,255,0.2)] bg-[rgba(167,78,255,0.1)] px-2 py-0.5 text-xs font-semibold text-[#5b3478]"
        >词性：{{ queryInfo.primaryToken.pos }}</span
      >
    </div>
    <p
      v-if="queryInfo.normalizedByWanakana && queryInfo.originalWord !== queryInfo.displayWord"
      class="mt-1 text-xs leading-5 text-[var(--ok-paper-muted)]"
    >
      已转换：{{ queryInfo.originalWord }} -> {{ queryInfo.displayWord }}
    </p>
    <p v-if="shouldShowEnglishGloss" class="mt-1 text-xs leading-5 text-[var(--ok-paper-muted)]">
      英文释义：
      <span v-if="queryGlossLoading">加载中...</span>
      <span v-else-if="queryEnglishGlosses.length > 0">{{ queryEnglishGlosses.join(' / ') }}</span>
      <span v-else>暂无</span>
    </p>
  </div>

  <div
    v-if="error"
    class="mb-3 rounded-[10px] border border-[rgba(237,45,122,0.34)] bg-[rgba(237,45,122,0.12)] px-3 py-[10px] text-[#ffd8e8]"
  >
    {{ error }}
  </div>

  <div
    class="ok-scroll min-h-0 flex-1 overflow-y-auto rounded-[14px] border border-[var(--ok-paper-border)] bg-[var(--ok-paper)] p-3"
  >
    <div v-if="isSearching" class="px-[14px] py-6 text-center text-[var(--ok-paper-muted)]">正在搜索...</div>

    <div
      v-else-if="results.length === 0 && hasSearched"
      class="px-[14px] py-6 text-center text-[var(--ok-paper-muted)]"
    >
      没有找到结果，请尝试其他单词。
    </div>

    <div v-else-if="results.length === 0" class="px-[14px] py-6 text-center text-[var(--ok-paper-muted)]">
      输入关键词开始搜索。
    </div>

    <ul v-else class="flex list-none flex-col gap-3">
      <li
        v-for="(song, songIndex) in results"
        :key="`${song.songId}-${songIndex}`"
        class="rounded-[10px] border border-[var(--ok-paper-border)] bg-[rgba(255,255,255,0.84)] px-[10px] py-3 shadow-[0_8px_24px_rgba(56,40,92,0.06)]"
      >
        <div class="mb-2 text-sm font-semibold text-[var(--colorCurewink)]">{{ song.songId }}</div>
        <div class="flex flex-col gap-2">
          <div
            v-for="(hit, hitIndex) in song.hits"
            :key="`${song.songId}-${hit.time}-${hitIndex}`"
            class="flex items-start gap-1.5 rounded-[8px] border border-[rgba(167,78,255,0.12)] bg-[rgba(255,255,255,0.58)]"
          >
            <button
              class="min-w-0 flex-1 cursor-pointer px-[10px] py-2 text-left transition duration-150 ease-out hover:-translate-y-px"
              @click="playResult({ ...hit, songId: song.songId })"
            >
              <div class="mb-[2px] flex items-baseline gap-2">
                <span class="text-xs text-[var(--ok-paper-subtle)]">@ {{ formatTime(hit.time) }}</span>
              </div>
              <p class="text-sm leading-[1.5] break-words text-[var(--ok-paper-muted)]">
                <template v-if="hit.tokens.length > 0">
                  <span
                    v-for="(token, tokenIndex) in hit.tokens"
                    :key="`${song.songId}-${hit.time}-${hitIndex}-${tokenIndex}`"
                    class="rounded-[4px] transition-colors"
                    :class="
                      token.matched
                        ? 'bg-[rgba(237,45,122,0.14)] px-1 text-[#7a224d] shadow-[inset_0_0_0_1px_rgba(237,45,122,0.16)]'
                        : ''
                    "
                  >
                    {{ token.surface }}
                  </span>
                </template>
                <template v-else>{{ hit.rawText ?? '' }}</template>
              </p>
            </button>
            <button
              class="m-1.5 shrink-0 cursor-pointer self-center rounded-lg border border-[rgba(167,78,255,0.22)] bg-[rgba(167,78,255,0.12)] px-2 py-1.5 text-[11px] font-medium text-[#7a33b7] transition hover:bg-[rgba(167,78,255,0.2)] hover:text-[#6928a5]"
              title="添加到 Anki"
              @click.stop="
                openAnkiModal({
                  baseForm: hit.tokens.find((t) => t.matched)?.base ?? hit.tokens[0]?.base ?? '',
                  reading: hit.tokens.find((t) => t.matched)?.reading ?? '',
                  songId: song.songId,
                  hitTime: hit.time
                })
              "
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
