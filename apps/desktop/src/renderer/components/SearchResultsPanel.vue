<template>
  <div
    v-if="queryInfo"
    class="mb-3 rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)] px-3 py-2 text-sm text-[var(--ok-text-primary)]"
  >
    <div class="flex flex-wrap items-center gap-3">
      <span class="font-medium text-[var(--ok-text-primary)]">原形：{{ queryInfo.displayBase }}</span>
      <span v-if="queryInfo.primaryToken?.reading" class="text-[var(--ok-text-muted)]"
        >读音：{{ queryInfo.primaryToken.reading }}</span
      >
      <span
        v-if="queryInfo.primaryToken?.pos"
        class="rounded-full border border-[color-mix(in_srgb,var(--ok-brand-text)_45%,transparent)] bg-[var(--ok-brand-subtle)] px-2 py-0.5 text-xs font-semibold text-[var(--ok-brand-text)]"
        >词性：{{ queryInfo.primaryToken.pos }}</span
      >
    </div>
    <p
      v-if="queryInfo.normalizedByWanakana && queryInfo.originalWord !== queryInfo.displayWord"
      class="mt-1 text-xs leading-5 text-[var(--ok-text-muted)]"
    >
      已转换：{{ queryInfo.originalWord }} -> {{ queryInfo.displayWord }}
    </p>
  </div>

  <div
    v-if="error"
    class="mb-3 rounded-[10px] border border-[var(--ok-danger)] bg-[var(--ok-surface-2)] px-3 py-[10px] text-[var(--ok-danger)]"
  >
    {{ error }}
  </div>

  <div
    class="ok-scroll min-h-0 flex-1 overflow-y-auto rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)] p-3"
  >
    <div v-if="isSearching" class="px-[14px] py-6 text-center text-[var(--ok-text-muted)]">正在搜索...</div>

    <div v-else-if="results.length === 0 && hasSearched" class="px-[14px] py-6 text-center text-[var(--ok-text-muted)]">
      没有找到结果，请尝试其他单词。
    </div>

    <div v-else-if="results.length === 0" class="px-[14px] py-6 text-center text-[var(--ok-text-muted)]">
      输入关键词开始搜索。
    </div>

    <ul v-else class="flex list-none flex-col gap-3">
      <li
        v-for="(song, songIndex) in results"
        :key="`${song.songId}-${songIndex}`"
        class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)] px-[10px] py-3"
      >
        <div class="mb-2 text-sm font-semibold text-[var(--ok-brand-text)]">{{ song.songId }}</div>
        <div class="flex flex-col gap-2">
          <div
            v-for="(hit, hitIndex) in song.hits"
            :key="`${song.songId}-${hit.time}-${hitIndex}`"
            class="flex items-start gap-1.5 rounded-[8px] border border-[var(--ok-divider)] bg-[var(--ok-control-bg)]"
          >
            <button
              class="min-w-0 flex-1 cursor-pointer rounded-[8px] px-[10px] py-2 text-left transition-colors duration-150 ease-out hover:bg-[var(--ok-control-hover)]"
              @click="playHit({ ...hit, songId: song.songId })"
            >
              <div class="mb-[2px] flex items-baseline gap-2">
                <span class="text-xs text-[var(--ok-text-muted)]">@ {{ formatTime(hit.time) }}</span>
              </div>
              <p class="text-sm leading-[1.5] break-words text-[var(--ok-text-secondary)]">
                <template v-if="hit.tokens.length > 0">
                  <span
                    v-for="(token, tokenIndex) in hit.tokens"
                    :key="`${song.songId}-${hit.time}-${hitIndex}-${tokenIndex}`"
                    class="rounded-[4px] transition-colors"
                    :class="
                      token.matched
                        ? 'bg-[var(--ok-brand-subtle)] px-1 text-[var(--ok-brand-text)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ok-brand-text)_40%,transparent)]'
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
              class="m-1.5 inline-flex shrink-0 cursor-pointer items-center gap-1 self-center rounded-lg border border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)] px-2 py-1.5 text-[11px] font-medium text-[var(--ok-brand-text)] transition-colors hover:bg-[color-mix(in_srgb,var(--ok-brand)_18%,transparent)]"
              title="加入播放队列并打开全屏学习面板"
              @click.stop="playHitGlobally({ ...hit, songId: song.songId })"
            >
              <ListMusic class="h-3.5 w-3.5" />
              全局播放
            </button>
            <button
              class="m-1.5 inline-flex shrink-0 cursor-pointer items-center gap-1 self-center rounded-lg border border-[var(--ok-border)] px-2 py-1.5 text-[11px] font-medium text-[var(--ok-text-secondary)] transition-colors hover:border-[color-mix(in_srgb,var(--ok-brand-text)_45%,transparent)] hover:bg-[var(--ok-brand-subtle)] hover:text-[var(--ok-brand-text)]"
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
              <Layers class="h-3.5 w-3.5" />
              Anki
            </button>
          </div>
        </div>
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { Layers, ListMusic } from 'lucide-vue-next';
import type { GroupedSearchResult, SearchHitItem as SearchHit } from '@shared/types/search.js';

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
  error: string;
  isSearching: boolean;
  hasSearched: boolean;
  results: GroupedSearchResult[];
  formatTime: (seconds: number) => string;
  /**
   * 点命中本体：选中它并**单句播放（试听）**这一句（ADR-0023）。
   * 只发生在搜索上下文里：不改全局播放状态、不打开面板。
   */
  playHit: (result: SearchHit) => void | Promise<void>;
  /**
   * 命中条目上的「全局播放」按钮：装载播放队列、定位到这一句并开始播放，
   * 然后打开全屏学习面板。与 `playHit` 是两件事（按钮上带 `@click.stop`）。
   */
  playHitGlobally: (result: SearchHit) => void | Promise<void>;
  openAnkiModal: (target: { baseForm: string; reading: string; songId: string; hitTime: number }) => void;
}

defineProps<Props>();
</script>
