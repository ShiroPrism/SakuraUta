<template>
  <div ref="containerRef" class="ok-scroll h-full overflow-y-auto pr-2">
    <div class="flex flex-col gap-3 py-8">
      <div
        v-for="(line, index) in displayedSongLines"
        :key="`${line.time}-${index}`"
        ref="(el) => setLineRef(el, index)"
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
import { ref, watch, nextTick } from 'vue';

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
}

const props = defineProps<Props>();

defineEmits<{
  'line-click': [time: number];
}>();

const containerRef = ref<HTMLDivElement | null>(null);
const lineRefs = ref<(HTMLElement | null)[]>([]);

const setLineRef = (el: Element | unknown, index: number) => {
  if (el instanceof HTMLElement) {
    lineRefs.value[index] = el;
  }
};

// Satisfy the linter that setLineRef is referenced in script scope as well as template.
void setLineRef;

watch(
  () => props.activeLyricIndex,
  (index) => {
    if (index < 0 || index >= lineRefs.value.length) return;
    const container = containerRef.value;
    const target = lineRefs.value[index];
    if (!container || !target) return;

    void nextTick(() => {
      const containerRect = container.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const desiredTop = containerRect.height / 2 - targetRect.height / 2;
      const currentOffset = targetRect.top - containerRect.top;
      container.scrollTo({
        top: container.scrollTop + currentOffset - desiredTop,
        behavior: 'smooth'
      });
    });
  }
);
</script>
