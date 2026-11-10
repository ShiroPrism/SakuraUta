<template>
  <div class="flex flex-wrap items-end gap-1.5">
    <button
      v-for="(token, index) in tokens"
      :key="`${index}-${token.surface}`"
      type="button"
      class="flex cursor-pointer flex-col items-start rounded-md bg-[var(--ok-surface-2)] px-2 py-1 text-left transition-colors duration-[var(--ok-motion-quick)] hover:bg-[var(--ok-surface-3)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
      :title="pillTitle(token)"
      @click="(event) => emit('select', token, event)"
    >
      <span v-if="token.reading" class="text-[10px] leading-tight text-[var(--ok-token-reading)]">
        {{ token.reading }}
      </span>
      <span class="text-[15px] leading-snug font-medium" :class="surfaceClass(token)">
        {{ token.surface }}
      </span>
      <span v-if="posLabel(token)" class="text-[10px] leading-tight text-[var(--ok-token-pos-text)]">
        {{ posLabel(token) }}
      </span>
    </button>

    <!-- 追加在词流末尾，供调用方放「命中」徽标等行内标记 -->
    <slot />
  </div>
</template>

<script setup lang="ts">
import type { TokenDetail } from '@shared/types/tokenization.js';
import { classifyPos, posHead } from '../../utils/tokenDisplay.js';

interface Props {
  tokens: TokenDetail[];
}

defineProps<Props>();

const emit = defineEmits<{
  select: [token: TokenDetail, event: MouseEvent];
}>();

/**
 * 词块底色统一为 surface-2，不用背景或边框区分词性；
 * 层级只由词形文字色（实词 / 语法词 / 其他）与读音、词性标签承担。
 * 颜色只用现有 `--ok-*` token（DESIGN.md §Lyrics Metadata Tokens）。
 */
const surfaceClass = (token: TokenDetail): string => {
  switch (classifyPos(token.pos)) {
    case 'content':
      return 'text-[var(--ok-text-primary)]';
    case 'particle':
      return 'text-[var(--ok-text-secondary)]';
    default:
      return 'text-[var(--ok-text-muted)]';
  }
};

/** 词块上只放词性首段（如「動詞」），完整词性放 title，避免词块被撑宽。 */
const posLabel = (token: TokenDetail): string => posHead(token.pos);

const pillTitle = (token: TokenDetail): string => {
  const parts = [`词形：${token.surface}`, `词典形：${token.base}`];
  if (token.reading) {
    parts.push(`读音：${token.reading}`);
  }
  if (token.romaji) {
    parts.push(`罗马音：${token.romaji}`);
  }
  parts.push(`词性：${token.pos ?? '—'}`);
  if (token.lang) {
    parts.push(`语种：${token.lang}`);
  }
  parts.push('点击查看词典释义');
  return parts.join('\n');
};
</script>
