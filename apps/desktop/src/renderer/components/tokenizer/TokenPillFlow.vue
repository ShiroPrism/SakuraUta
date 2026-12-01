<template>
  <div class="flex flex-wrap items-end gap-1.5">
    <button
      v-for="(token, index) in tokens"
      :key="`${index}-${token.surface}`"
      type="button"
      class="flex cursor-pointer flex-col items-start rounded-md bg-[var(--ok-surface-2)] px-2 py-1 text-left transition-colors duration-[var(--ok-motion-quick)] hover:bg-[var(--ok-surface-3)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
      :title="tokenTitle(token)"
      @click="(event) => emit('select', token, event)"
    >
      <span v-if="hasAnyReading" class="block min-h-[1.25em] text-[10px] leading-tight text-[var(--ok-token-reading)]">
        {{ token.reading || '' }}
      </span>
      <span class="text-[16px] leading-[26px] font-medium text-[var(--ok-text-primary)]">
        {{ token.surface }}
      </span>
      <span v-if="posLabel(token)" class="text-[10px] leading-tight" :class="posCategoryTextClass(token.pos)">
        {{ posLabel(token) }}
      </span>
    </button>

    <!-- 追加在词流末尾，供调用方放「命中」徽标等行内标记 -->
    <slot />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { TokenDetail } from '@shared/types/tokenization.js';
import {
  formatPosLabel,
  hasAnyTokenReading,
  posCategoryTextClass,
  posHead,
  tokenTitle
} from '../../utils/tokenDisplay.js';

interface Props {
  tokens: TokenDetail[];
}

const props = defineProps<Props>();

const hasAnyReading = computed(() => hasAnyTokenReading(props.tokens));

const emit = defineEmits<{
  select: [token: TokenDetail, event: MouseEvent];
}>();

/* 词块底色统一为 surface-2，词形统一主文字色 —— 不用背景、边框或词形色区分词性。
   层级只由词性标签的语义色（名詞/動詞/形容詞系/修飾/付属語/その他）承担，
   映射单一来源在 `utils/tokenDisplay.ts`（色值 = App.vue 的 `--ok-pos-*`）。
   颜色是冗余编码：标签文字本身始终显示，颜色不能单独传义。 */

/** 词块上只放词性短标签（中韩用友好中文、日/英取首段），完整词性放 title。 */
const posLabel = (token: TokenDetail): string =>
  token.lang === 'zh' || token.lang === 'ko' ? formatPosLabel(token.pos, token.lang) : posHead(token.pos);
</script>
