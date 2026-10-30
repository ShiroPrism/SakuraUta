<template>
  <div class="flex h-full min-h-0 min-w-0 max-w-full flex-col" data-testid="grammar-block-overview">
    <div
      v-if="metadataBlocks.length === 0 && learningBlocks.length === 0"
      class="grid min-h-0 flex-1 place-items-center px-5 text-center"
      role="status"
    >
      <p class="text-[14px] text-[var(--ok-text-muted)]">暂无语法段落</p>
    </div>

    <div
      v-else
      ref="scrollContainer"
      class="ok-scroll min-h-0 min-w-0 max-w-full flex-1 overflow-y-auto"
      tabindex="-1"
      aria-label="段落解析"
      @scroll="renewManualScrollIntent"
      @wheel.passive="markManualScrollIntent"
      @pointerdown="markManualScrollIntent"
      @touchstart.passive="markManualScrollIntent"
    >
      <section v-if="metadataRows.length > 0" data-grammar-metadata>
        <div
          v-for="metadataEntry in metadataRows"
          :key="metadataEntry.block.block.blockId"
          class="border-b border-[var(--ok-divider)] last:border-b-0"
        >
          <button
            type="button"
            data-grammar-overview-row
            :data-grammar-block-id="metadataEntry.block.block.blockId"
            class="grid h-[68px] w-full max-w-full min-w-0 cursor-pointer grid-cols-[88px_minmax(0,1fr)_auto] items-center gap-3 border border-transparent px-3 text-left transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-2)] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ok-brand)]"
            @click="$emit('select-block', metadataEntry.block.block.blockId)"
          >
            <span class="flex min-w-0 items-center gap-1.5 text-[14px] font-medium text-[var(--ok-text-secondary)]">
              <Info :size="16" class="shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
              <span class="truncate">歌曲信息</span>
            </span>

            <span class="min-w-0 max-w-full overflow-hidden">
              <span class="block truncate text-[16px] leading-6 text-[var(--ok-text-primary)]">
                {{ metadataEntry.facts.previewText }}
              </span>
              <span class="mt-0.5 block text-[12px] leading-[18px] tabular-nums text-[var(--ok-text-muted)]">
                {{ metadataEntry.facts.sourceLineCount }} 行
              </span>
            </span>

            <ChevronRight :size="16" class="shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
          </button>
        </div>
      </section>

      <div v-if="learningBlocks.length > 0" role="list">
        <div
          v-for="entry in learningBlocks"
          :key="entry.block.block.blockId"
          role="listitem"
          class="border-b border-[var(--ok-divider)] last:border-b-0"
        >
          <button
            type="button"
            data-grammar-overview-row
            :data-grammar-block-id="entry.block.block.blockId"
            :aria-current="entry.block.active ? 'true' : undefined"
            class="grid h-[68px] w-full max-w-full min-w-0 cursor-pointer grid-cols-[88px_minmax(0,1fr)_auto] items-center gap-3 border px-3 text-left transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ok-brand)]"
            :class="
              entry.block.active
                ? 'rounded-lg border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)] hover:bg-[var(--ok-brand-subtle)]'
                : 'border-transparent hover:bg-[var(--ok-surface-2)]'
            "
            @click="$emit('select-block', entry.block.block.blockId)"
          >
            <span class="min-w-0">
              <span class="block text-[14px] leading-5 font-semibold tabular-nums text-[var(--ok-text-primary)]">
                第 {{ entry.ordinal }} 段
              </span>
              <span class="mt-1 block truncate text-[12px] leading-[18px] tabular-nums text-[var(--ok-text-muted)]">
                {{ blockRangeLabel(entry.block) }}
              </span>
            </span>

            <span class="min-w-0 max-w-full overflow-hidden">
              <span
                class="block truncate text-[16px] font-medium leading-6"
                :class="entry.block.active ? 'text-[var(--ok-brand-text)]' : 'text-[var(--ok-text-primary)]'"
              >
                {{ overviewFacts(entry.block).previewText }}
              </span>
              <span class="mt-0.5 block truncate text-[12px] leading-[18px] tabular-nums text-[var(--ok-text-muted)]">
                {{ blockFactLabel(entry) }}
              </span>
            </span>

            <span class="flex shrink-0 items-center gap-2 whitespace-nowrap text-[11px]">
              <span
                v-if="entry.block.active && !playbackCueSuppressed"
                class="inline-flex items-center gap-1 text-[var(--ok-brand-text)]"
              >
                <Volume2 :size="12" aria-hidden="true" />
                当前段
              </span>
              <span v-if="entry.overlaps" class="inline-flex items-center gap-1 text-[var(--ok-text-secondary)]">
                <Layers :size="12" aria-hidden="true" />
                重叠
              </span>
              <ChevronRight :size="16" class="text-[var(--ok-text-muted)]" aria-hidden="true" />
            </span>
          </button>
        </div>
      </div>

      <div v-else-if="metadataBlocks.length > 0" class="px-5 py-8 text-center" role="status">
        <p class="text-[14px] text-[var(--ok-text-muted)]">暂无语法段落</p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { ChevronRight, Info, Layers, Volume2 } from '@lucide/vue';
import type { GrammarBlockPartition, GrammarBlockPresentation } from '../utils/grammarPanel.js';
import { grammarBlockOverviewFacts } from '../utils/grammarPanel.js';
import { formatTime } from '../utils/playbackTime.js';
import { cancelSmoothScroll, smoothScrollTo } from '../utils/smoothScroll.js';

interface Props {
  metadataBlocks: GrammarBlockPartition['metadataBlocks'];
  learningBlocks: GrammarBlockPartition['learningBlocks'];
  activeBlockIds: string[];
  playbackCueSuppressed: boolean;
  followEnabled: boolean;
}

const props = defineProps<Props>();

defineEmits<{
  'select-block': [blockId: string];
}>();

const MANUAL_SCROLL_WINDOW_MS = 1500;
const ALIGN_ATTEMPT_DELAYS_MS = [0, 140, 380] as const;
const FOLLOW_SCROLL_DURATION_MS = 320;
const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const scrollContainer = ref<HTMLElement | null>(null);
const metadataRows = computed(() =>
  props.metadataBlocks.map((block) => ({
    block,
    facts: grammarBlockOverviewFacts(block)
  }))
);
let manualScrollUntil = 0;
let manualScrollTimer: number | null = null;
let alignmentTimer: number | null = null;
let alignmentToken = 0;
let alignmentAttempt = 0;
let hasPendingAlignment = false;

function overviewFacts(block: GrammarBlockPresentation) {
  return grammarBlockOverviewFacts(block);
}

function blockRangeLabel(block: GrammarBlockPresentation): string {
  return `${formatTime(block.block.startTimeMs / 1000)}–${formatTime(block.block.endTimeMs / 1000)}`;
}

function blockFactLabel(entry: GrammarBlockPartition['learningBlocks'][number]): string {
  const facts = grammarBlockOverviewFacts(entry.block);
  const parts = [
    facts.grammarPointCount > 0
      ? `${facts.sourceLineCount} 行 · ${facts.grammarPointCount} 个语法点`
      : `${facts.sourceLineCount} 行`
  ];
  if (entry.sharedSpan.cue !== null) {
    parts.push(`共用 ${entry.sharedSpan.lineCount} 行`);
  }
  return parts.join(' · ');
}

function clearManualScrollIntent() {
  manualScrollUntil = 0;
  if (manualScrollTimer !== null) {
    window.clearTimeout(manualScrollTimer);
    manualScrollTimer = null;
  }
}

function armManualScrollIntent() {
  manualScrollUntil = Date.now() + MANUAL_SCROLL_WINDOW_MS;
  if (manualScrollTimer !== null) {
    window.clearTimeout(manualScrollTimer);
  }
  manualScrollTimer = window.setTimeout(() => {
    manualScrollUntil = 0;
    manualScrollTimer = null;
  }, MANUAL_SCROLL_WINDOW_MS);

  if (hasPendingAlignment) {
    queueAlignmentAttempt(MANUAL_SCROLL_WINDOW_MS, alignmentToken);
  }
}

function markManualScrollIntent() {
  if (scrollContainer.value) {
    cancelSmoothScroll(scrollContainer.value);
  }
  armManualScrollIntent();
}

function renewManualScrollIntent() {
  if (Date.now() >= manualScrollUntil) {
    return;
  }
  armManualScrollIntent();
}

function cancelAlignment() {
  alignmentToken += 1;
  hasPendingAlignment = false;
  alignmentAttempt = 0;
  if (alignmentTimer !== null) {
    window.clearTimeout(alignmentTimer);
    alignmentTimer = null;
  }
}

function queueAlignmentAttempt(delayMs: number, token: number) {
  if (alignmentTimer !== null) {
    window.clearTimeout(alignmentTimer);
  }
  alignmentTimer = window.setTimeout(
    () => {
      alignmentTimer = null;
      void runAlignmentAttempt(token);
    },
    Math.max(0, delayMs)
  );
}

function scheduleActiveBlockFollow() {
  if (!props.followEnabled || props.activeBlockIds.length === 0) {
    cancelAlignment();
    return;
  }
  if (scrollContainer.value) {
    cancelSmoothScroll(scrollContainer.value);
  }
  cancelAlignment();
  hasPendingAlignment = true;
  alignmentAttempt = 0;
  const suppressedForMs = Math.max(0, manualScrollUntil - Date.now());
  queueAlignmentAttempt(suppressedForMs, alignmentToken);
}

function findBlockElement(container: HTMLElement, blockId: string): HTMLElement | null {
  return (
    [...container.querySelectorAll<HTMLElement>('[data-grammar-overview-row][data-grammar-block-id]')].find(
      (element) => element.dataset.grammarBlockId === blockId
    ) ?? null
  );
}

function activeBlockElements(container: HTMLElement): HTMLElement[] {
  return props.activeBlockIds
    .map((blockId) => findBlockElement(container, blockId))
    .filter((element): element is HTMLElement => element !== null);
}

function rectIntersectsViewport(rect: DOMRect, containerRect: DOMRect): boolean {
  return rect.bottom > containerRect.top && rect.top < containerRect.bottom;
}

/**
 * Reveal the first active row with the smallest movement. A short row can be
 * brought fully into view from below; a row taller than the viewport aligns to
 * the top. Centering is deliberately excluded.
 */
function nearestBlockScrollTop(container: HTMLElement, element: HTMLElement): number {
  const containerRect = container.getBoundingClientRect();
  const blockRect = element.getBoundingClientRect();
  const inset = 6;
  const fits = blockRect.height <= containerRect.height - inset * 2;
  if (blockRect.top < containerRect.top) {
    return container.scrollTop + blockRect.top - containerRect.top - inset;
  }
  if (fits) {
    return container.scrollTop + blockRect.bottom - containerRect.bottom + inset;
  }
  return container.scrollTop + blockRect.top - containerRect.top - inset;
}

async function runAlignmentAttempt(token: number) {
  if (token !== alignmentToken || !hasPendingAlignment) {
    return;
  }
  await nextTick();
  if (token !== alignmentToken || !hasPendingAlignment) {
    return;
  }

  const container = scrollContainer.value;
  if (!container || container.clientHeight <= 0) {
    retryAlignment(token);
    return;
  }

  const activeElements = activeBlockElements(container);
  if (activeElements.length === 0) {
    if (props.activeBlockIds.length > 0) {
      retryAlignment(token);
      return;
    }
    cancelAlignment();
    return;
  }

  const suppressedForMs = manualScrollUntil - Date.now();
  if (suppressedForMs > 0) {
    queueAlignmentAttempt(suppressedForMs, token);
    return;
  }

  const containerRect = container.getBoundingClientRect();
  if (activeElements.some((element) => rectIntersectsViewport(element.getBoundingClientRect(), containerRect))) {
    cancelAlignment();
    return;
  }

  const firstActiveElement = activeElements[0];
  if (!firstActiveElement) {
    retryAlignment(token);
    return;
  }

  const targetTop = nearestBlockScrollTop(container, firstActiveElement);
  if (prefersReducedMotion) {
    const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
    container.scrollTop = Math.min(Math.max(0, targetTop), maxTop);
  } else {
    smoothScrollTo(container, targetTop, FOLLOW_SCROLL_DURATION_MS);
  }
  hasPendingAlignment = false;
  alignmentAttempt = 0;
}

function retryAlignment(token: number) {
  if (alignmentAttempt >= ALIGN_ATTEMPT_DELAYS_MS.length - 1) {
    cancelAlignment();
    return;
  }
  alignmentAttempt += 1;
  queueAlignmentAttempt(ALIGN_ATTEMPT_DELAYS_MS[alignmentAttempt], token);
}

function focusBlock(blockId: string) {
  void nextTick(() => {
    const container = scrollContainer.value;
    if (!container) {
      return;
    }
    const row =
      findBlockElement(container, blockId) ?? container.querySelector<HTMLElement>('[data-grammar-overview-row]');
    (row ?? container).focus({ preventScroll: true });
  });
}

defineExpose({ focusBlock });

watch(
  () => props.activeBlockIds.join('\0'),
  () => {
    // Playback changes wait for a live manual-scroll window; they never clear it.
    scheduleActiveBlockFollow();
  },
  { immediate: true }
);

watch(
  () => props.followEnabled,
  (enabled) => {
    if (!enabled) {
      cancelAlignment();
    }
  }
);

onBeforeUnmount(() => {
  cancelAlignment();
  clearManualScrollIntent();
  if (scrollContainer.value) {
    cancelSmoothScroll(scrollContainer.value);
  }
});
</script>
