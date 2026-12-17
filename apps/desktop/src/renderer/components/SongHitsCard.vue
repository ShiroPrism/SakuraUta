<template>
  <li class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)] px-[10px] py-3">
    <!--
      歌曲标题行：`songId` 原文（"Artist - Title"）+ 右侧的**歌级播放按钮**（从 0 秒播整曲）。
      标题本身仍不是播放入口（ADR-0024 D4）：想从某句接着听，点卡内的命中行。
    -->
    <div class="mb-2 flex items-center gap-2">
      <!-- 媒体类型徽标：值直接读命中数据的 `mediaKind`（不查库、不在卡片里按 songId 前缀二次判断）。
           队列卡片与搜索卡片共用这一处 markup，所以两处都会显示。 -->
      <MediaKindBadge v-if="mediaKind" :media-kind="mediaKind" />
      <AudioSourceBadge :audio-source="audioSource" />
      <div class="min-w-0 flex-1 truncate text-sm font-semibold text-[var(--ok-brand-text)]">{{ displayTitle }}</div>
      <button
        v-if="onPlaySong"
        class="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md border border-[var(--ok-border)] text-[var(--ok-text-secondary)] transition-colors hover:border-[color-mix(in_srgb,var(--ok-brand-text)_45%,transparent)] hover:bg-[var(--ok-brand-subtle)] hover:text-[var(--ok-brand-text)]"
        :aria-label="t('search.playSongTitle', { title: displayTitle })"
        :title="t('search.playSongTitle', { title: displayTitle })"
        @click.stop="onPlaySong(songId, mediaKind ?? 'audio')"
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
          <p class="text-[16px] leading-[26px] break-words text-[var(--ok-text-secondary)]">
            <template v-if="hit.matches && hit.matches.length > 0">
              <span
                v-for="(segment, segmentIndex) in highlightSegments(hit)"
                :key="`${songId}-${hit.time}-${index}-${segmentIndex}`"
                class="rounded-[4px] transition-colors"
                :class="
                  segment.matched
                    ? 'bg-[var(--ok-brand-subtle)] px-1 text-[var(--ok-brand-text)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ok-brand-text)_40%,transparent)]'
                    : ''
                "
              >
                {{ segment.text }}
              </span>
            </template>
            <template v-else-if="hit.tokens.length > 0">
              <span
                v-for="(segment, segmentIndex) in vocabularySegments(hit)"
                :key="`${songId}-${hit.time}-${index}-${segmentIndex}`"
                class="rounded-[4px] transition-colors"
                :class="
                  segment.matched
                    ? 'bg-[var(--ok-brand-subtle)] px-1 text-[var(--ok-brand-text)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ok-brand-text)_40%,transparent)]'
                    : ''
                "
              >
                {{ segment.text }}
              </span>
            </template>
            <template v-else>{{ hit.rawText ?? '' }}</template>
          </p>
        </button>

        <!-- 调用方追加的尾部按钮（搜索页的「入队播放」）；渲染在 Anki 按钮左侧，保持既有顺序 -->
        <slot name="hit-actions" :hit="hit" :index="index" />

        <!--
          「Anki」由卡片自己渲染：两个调用方都要它，放在插槽里就是复制一份 markup
          （只在此传 `openAnkiModal` 时出现；两个调用方都传）。
        -->
        <button
          v-if="openAnkiModal && hit.tokens.some((token) => isFullLearningNlpLanguage(token.lang))"
          class="m-1.5 inline-flex shrink-0 cursor-pointer items-center gap-1 self-center rounded-lg border border-[var(--ok-border)] px-2 py-1.5 text-[11px] font-medium text-[var(--ok-text-secondary)] transition-colors hover:border-[color-mix(in_srgb,var(--ok-brand-text)_45%,transparent)] hover:bg-[var(--ok-brand-subtle)] hover:text-[var(--ok-brand-text)]"
          :title="t('search.addToAnki')"
          @click.stop="openAnki(hit)"
        >
          <Layers class="h-3.5 w-3.5" />
          {{ t('search.ankiButton') }}
        </button>
      </div>
    </div>
  </li>
</template>

<script setup lang="ts">
import type { ComponentPublicInstance } from 'vue';
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { Layers, Play, Volume2 } from '@lucide/vue';

const { t } = useI18n();
import { isFullLearningNlpLanguage, stripMediaPrefix } from '@okashi/core';
import AudioSourceBadge from './AudioSourceBadge.vue';
import MediaKindBadge from './MediaKindBadge.vue';
import type { MediaKind, SongAudioSourceKind } from '@okashi/core';
import type { AnkiModalTarget } from '@shared/types/anki.js';
import type { SearchHitItem } from '@shared/types/search.js';
import { buildHighlightSegments, buildTokenHighlightSegments } from '../utils/searchHighlight.js';

interface Props {
  /** 卡片标题的来源；渲染时先 `stripMediaPrefix`（视频条目的 `video:` 前缀不进展示），回调用值仍是原文。 */
  songId: string;
  /**
   * 展示标题覆盖（ADR-0042）：远程曲目的标题由主进程解析（`remote_tracks`），
   * 传了就用它；本地条目缺省，沿用 `stripMediaPrefix(songId)`（行为逐字不变）。
   */
  title?: string;
  /** 音频来源类型（仅 `youtube` 时渲染次级 YT 徽标）。 */
  audioSource?: SongAudioSourceKind;
  hits: SearchHitItem[];
  formatTime: (seconds: number) => string;
  /**
   * 点命中行。调用方决定语义（试听 / 播到曲末）；`index` 是该行在 `hits` 里的下标，
   * 供调用方回查自己那份数据（如播放队列的展平下标）。
   */
  onHitClick: (hit: SearchHitItem, index: number) => void;
  /** 当前生效的命中行身份（`songId + time`）。不传 = 无激活行。 */
  activeHit?: { songId: string; time: number } | null;
  /**
   * 传则渲染标题行右侧的**歌级播放按钮**：从 0 秒开始播放整曲（不是从命中句开始）。
   * 第二个参数是媒体类型：调用方据此把视频条目分派给视频播放器（音频/视频不同执行者）。
   */
  onPlaySong?: (songId: string, mediaKind: MediaKind) => void;
  /** 命中行 DOM 注册（滚动定位用）。不传则不注册。 */
  setHitRowRef?: (element: Element | ComponentPublicInstance | null, index: number) => void;
  /** 传则渲染行尾的「Anki」按钮（命中词条 → 制卡弹窗）。 */
  openAnkiModal?: (target: AnkiModalTarget) => void;
}

const props = defineProps<Props>();

/**
 * 媒体类型：**直接读命中数据**（R1.1）——组内所有命中同源，取第一行即可。
 * 卡片不查库、不按 songId 前缀二次判断。
 */
const mediaKind = computed<MediaKind | null>(() => props.hits[0]?.mediaKind ?? null);

/**
 * 卡片标题：远程条目用主进程解析的 `title`（ADR-0042）；本地条目走既有路径 ——
 * `video:` 命名空间前缀展示前剥掉（R3.7），否则底栏/队列卡片上会出现 `video:`。
 * `songId` 本身保持原文 —— 它是回调用身份，不是展示文本。
 */
const displayTitle = computed(() => props.title ?? stripMediaPrefix(props.songId));

const isActiveHit = (hit: SearchHitItem) => {
  const active = props.activeHit;
  // 命中的领域身份是「歌曲 + 该句时间戳」；只比 time 会让不同歌曲的 0:00 命中一起高亮。
  return active != null && hit.songId === active.songId && hit.time === active.time;
};

const registerHitRow = (element: Element | ComponentPublicInstance | null, index: number) => {
  props.setHitRowRef?.(element, index);
};

const highlightSegments = (hit: SearchHitItem) => buildHighlightSegments(hit.rawText ?? '', hit.matches);
const vocabularySegments = (hit: SearchHitItem) => buildTokenHighlightSegments(hit.rawText ?? '', hit.tokens);

const openAnki = (hit: SearchHitItem) => {
  const learningTokens = hit.tokens.filter((token) => isFullLearningNlpLanguage(token.lang));
  if (learningTokens.length === 0) {
    return;
  }
  const matched = learningTokens.find((token) => token.matched);
  const target = matched ?? learningTokens[0];
  props.openAnkiModal?.({
    baseForm: target.base,
    reading: target.reading ?? '',
    ...(isFullLearningNlpLanguage(target.lang)
      ? { pronunciationSource: { language: target.lang, surface: target.surface } }
      : {}),
    songId: hit.songId,
    hitTime: hit.time,
    ...(target.pos ? { pos: target.pos } : {})
  });
};
</script>
