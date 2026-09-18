<template>
  <li class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)] px-[10px] py-3">
    <!--
      歌曲标题行：`songId` 原文（"Artist - Title"）+ 右侧的**歌级播放按钮**（从 0 秒播整曲）。
      标题本身仍不是播放入口（ADR-0024 D4）：想从某句接着听，点卡内的命中行。
    -->
    <div class="mb-2 flex items-center gap-2">
      <div class="min-w-0 flex-1 truncate text-sm font-semibold text-[var(--ok-brand-text)]">{{ songId }}</div>
      <button
        v-if="onPlaySong"
        class="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md border border-[var(--ok-border)] text-[var(--ok-text-secondary)] transition-colors hover:border-[color-mix(in_srgb,var(--ok-brand-text)_45%,transparent)] hover:bg-[var(--ok-brand-subtle)] hover:text-[var(--ok-brand-text)]"
        :aria-label="`从开头播放 ${songId}`"
        :title="`从开头播放 ${songId}`"
        @click.stop="onPlaySong(songId)"
      >
        <Play class="h-3.5 w-3.5" />
      </button>
    </div>
    <div class="flex flex-col gap-2">
      <div
        v-for="(hit, index) in hits"
        :key="`${songId}-${hit.time}-${index}`"
        class="flex items-start gap-1.5 rounded-[8px] border transition-colors"
        :class="
          isActiveHit(hit)
            ? 'border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)]'
            : 'border-[var(--ok-divider)] bg-[var(--ok-control-bg)]'
        "
      >
        <!--
          命中行的点击语义由调用方决定（ADR-0024）：
          搜索页 = 选中 + 单句试听；全屏面板的播放队列 = 全局播放该行到曲末。
          同一副外观承载两种交互是刻意的，不要在组件内"统一"它。
        -->
        <button
          :ref="(element) => registerHitRow(element, index)"
          class="min-w-0 flex-1 cursor-pointer rounded-[8px] px-[10px] py-2 text-left transition-colors duration-150 ease-out hover:bg-[var(--ok-control-hover)]"
          :aria-current="isActiveHit(hit) ? 'true' : undefined"
          @click="onHitClick(hit, index)"
        >
          <div class="mb-[2px] flex items-center gap-2">
            <span
              class="text-xs"
              :class="isActiveHit(hit) ? 'font-medium text-[var(--ok-brand-text)]' : 'text-[var(--ok-text-muted)]'"
              >@ {{ formatTime(hit.time) }}</span
            >
            <!-- 非颜色线索：激活态不能只靠底色（DESIGN.md §7） -->
            <Volume2
              v-if="isActiveHit(hit)"
              class="h-3.5 w-3.5 shrink-0 text-[var(--ok-brand-text)]"
              aria-hidden="true"
            />
          </div>
          <p class="text-sm leading-[1.5] break-words text-[var(--ok-text-secondary)]">
            <template v-if="hit.tokens.length > 0">
              <span
                v-for="(token, tokenIndex) in hit.tokens"
                :key="`${songId}-${hit.time}-${index}-${tokenIndex}`"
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

        <!-- 调用方追加的尾部按钮（搜索页的「全局播放」）；渲染在 Anki 按钮左侧，保持既有顺序 -->
        <slot name="hit-actions" :hit="hit" :index="index" />

        <!--
          「Anki」由卡片自己渲染：两个调用方都要它，放在插槽里就是复制一份 markup
          （只在此传 `openAnkiModal` 时出现；两个调用方都传）。
        -->
        <button
          v-if="openAnkiModal"
          class="m-1.5 inline-flex shrink-0 cursor-pointer items-center gap-1 self-center rounded-lg border border-[var(--ok-border)] px-2 py-1.5 text-[11px] font-medium text-[var(--ok-text-secondary)] transition-colors hover:border-[color-mix(in_srgb,var(--ok-brand-text)_45%,transparent)] hover:bg-[var(--ok-brand-subtle)] hover:text-[var(--ok-brand-text)]"
          title="添加到 Anki"
          @click.stop="openAnki(hit)"
        >
          <Layers class="h-3.5 w-3.5" />
          Anki
        </button>
      </div>
    </div>
  </li>
</template>

<script setup lang="ts">
import type { ComponentPublicInstance } from 'vue';
import { Layers, Play, Volume2 } from 'lucide-vue-next';
import type { SearchHitItem } from '@shared/types/search.js';

interface Props {
  /** 卡片标题；直接用 `songId` 原文（"Artist - Title"），与搜索页一致。 */
  songId: string;
  hits: SearchHitItem[];
  formatTime: (seconds: number) => string;
  /**
   * 点命中行。调用方决定语义（试听 / 播到曲末）；`index` 是该行在 `hits` 里的下标，
   * 供调用方回查自己那份数据（如播放队列的展平下标）。
   */
  onHitClick: (hit: SearchHitItem, index: number) => void;
  /** 当前生效的命中行时间（同一张卡内 `time` 唯一）。不传 = 无激活行（搜索页）。 */
  activeHitTime?: number | null;
  /** 传则渲染标题行右侧的**歌级播放按钮**：从 0 秒开始播放整曲（不是从命中句开始）。 */
  onPlaySong?: (songId: string) => void;
  /** 命中行 DOM 注册（滚动定位用）。不传则不注册。 */
  setHitRowRef?: (element: Element | ComponentPublicInstance | null, index: number) => void;
  /** 传则渲染行尾的「Anki」按钮（命中词条 → 制卡弹窗）。 */
  openAnkiModal?: (target: { baseForm: string; reading: string; songId: string; hitTime: number }) => void;
}

const props = defineProps<Props>();

const isActiveHit = (hit: SearchHitItem) => {
  const active = props.activeHitTime;
  return active !== undefined && active !== null && hit.time === active;
};

const registerHitRow = (element: Element | ComponentPublicInstance | null, index: number) => {
  props.setHitRowRef?.(element, index);
};

const openAnki = (hit: SearchHitItem) => {
  const matched = hit.tokens.find((token) => token.matched);
  props.openAnkiModal?.({
    baseForm: matched?.base ?? hit.tokens[0]?.base ?? '',
    reading: matched?.reading ?? '',
    songId: hit.songId,
    hitTime: hit.time
  });
};
</script>
