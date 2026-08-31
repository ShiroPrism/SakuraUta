<template>
  <button
    class="flex aspect-square cursor-pointer flex-col items-center justify-center rounded-xl border bg-[var(--ok-control-bg)] transition-colors duration-150"
    :class="
      selected
        ? 'border-[var(--ok-brand-text)] bg-[var(--ok-brand-subtle)]'
        : 'border-[var(--ok-control-border)] hover:border-[var(--ok-border-strong)] hover:bg-[var(--ok-surface-3)] active:bg-[var(--ok-surface-active)]'
    "
  >
    <span class="text-2xl font-semibold text-[var(--ok-text-primary)]">{{ primaryKana }}</span>
    <span v-if="mode === 'contrast'" class="text-xs text-[var(--ok-text-muted)]">{{ HIRAGANA_TO_KATAKANA[kana] }}</span>
  </button>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { HIRAGANA_TO_KATAKANA, type KanaDisplayMode } from '../../data/gojuuon.js';

interface Props {
  /** 平假名规范形（格子代表的音，与显示模式无关） */
  kana: string;
  mode: KanaDisplayMode;
  selected: boolean;
}

const props = defineProps<Props>();

// 切换显示模式只改变显示，不改变格子代表的音与选中状态
const primaryKana = computed(() => (props.mode === 'katakana' ? HIRAGANA_TO_KATAKANA[props.kana] : props.kana));
</script>
