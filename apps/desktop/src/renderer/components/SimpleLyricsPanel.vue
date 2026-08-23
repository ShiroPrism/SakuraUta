<template>
  <div
    class="ok-scroll h-full overflow-y-auto pr-2"
    @wheel="
      onManualScroll();
      $emit('manual-scroll');
    "
    @pointerdown="
      onManualScroll();
      $emit('manual-scroll');
    "
    @touchstart="
      onManualScroll();
      $emit('manual-scroll');
    "
  >
    <div ref="containerRef" class="flex flex-col gap-3 py-8">
      <div
        v-for="(line, index) in displayedSongLines"
        :key="`${line.time}-${index}`"
        :ref="setLineRefFor(index)"
        class="flex cursor-pointer flex-col items-center text-center transition-[opacity,color] duration-300"
        :class="
          index === activeLyricIndex
            ? 'font-semibold text-[var(--ok-text-primary)] drop-shadow-[0_0_20px_rgba(167,78,255,0.35)]'
            : 'text-[var(--ok-text-muted)]'
        "
        @click="$emit('line-click', line.time)"
      >
        <span v-if="furiganaEnabled" class="block furigana-line" v-html="line.rubyText || line.rawText"></span>
        <span v-else class="block">{{ line.rawText }}</span>
        <span
          v-if="showRomaji && line.romajiText"
          class="mt-1 block text-[0.56em] leading-[1.35] text-[var(--ok-text-secondary)]"
        >
          {{ line.romajiText }}
        </span>
        <span
          v-if="showTranslation && line.translationText"
          class="mt-1 block text-[0.56em] leading-[1.35] text-[var(--ok-text-secondary)]"
        >
          {{ line.translationText }}
        </span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onBeforeUpdate, ref, watch, nextTick } from 'vue';
import { cancelSmoothScroll, smoothScrollTo } from '../utils/smoothScroll.js';

interface DisplaySongLine {
  time: number;
  rawText: string;
  rubyText?: string;
  romajiText?: string;
  translationText?: string;
}

interface Props {
  displayedSongLines: DisplaySongLine[];
  activeLyricIndex: number;
  furiganaEnabled: boolean;
  showRomaji: boolean;
  showTranslation: boolean;
  isManualScrollActive?: () => boolean;
}

const props = defineProps<Props>();

defineEmits<{
  'line-click': [time: number];
  'manual-scroll': [];
}>();

const getScroller = () => containerRef.value?.parentElement ?? null;

const onManualScroll = () => {
  const scroller = getScroller();
  if (scroller) {
    cancelSmoothScroll(scroller);
  }
};

const containerRef = ref<HTMLDivElement | null>(null);
const lineRefs = ref<(HTMLElement | null)[]>([]);

// Cached per-index function refs: inline arrow refs in v-for are not supported by Vue.
const setLineRefFor = (index: number) => (el: Element | unknown) => {
  lineRefs.value[index] = el instanceof HTMLElement ? el : null;
};

onBeforeUpdate(() => {
  lineRefs.value = [];
});

const centerActiveLine = (index: number, behavior: ScrollBehavior) => {
  if (index < 0 || index >= lineRefs.value.length) return;
  // containerRef points at the inner content wrapper; the scrollable box is its parent.
  const scroller = getScroller();
  const target = lineRefs.value[index];
  if (!scroller || !target) return;

  const scrollerRect = scroller.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const desiredTop = scrollerRect.height / 2 - targetRect.height / 2;
  const currentOffset = targetRect.top - scrollerRect.top;
  const top = scroller.scrollTop + currentOffset - desiredTop;
  // Native smooth scrollTo is broken in this Electron renderer; animate manually.
  if (behavior === 'smooth') {
    smoothScrollTo(scroller, top);
  } else {
    scroller.scrollTo({ top, behavior });
  }
};

// Position the current line on first render so the panel follows an already-playing song.
onMounted(() => {
  void nextTick(() => {
    centerActiveLine(props.activeLyricIndex, 'auto');
  });
});

watch(
  () => props.activeLyricIndex,
  (index) => {
    // Respect manual browsing: shared intent flag is set by wheel/pointer/touch handlers.
    if (props.isManualScrollActive?.()) return;
    void nextTick(() => {
      centerActiveLine(index, 'smooth');
    });
  }
);
</script>
