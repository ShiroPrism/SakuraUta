<template>
  <div class="flex items-start gap-3 px-4 py-2.5">
    <!-- 行号：与输入行序严格对齐（空行也占一行） -->
    <span class="w-6 shrink-0 pt-1.5 text-right text-[11px] tabular-nums text-[var(--ok-text-muted)]">
      {{ lineIndex + 1 }}
    </span>

    <div class="flex min-w-0 flex-1 flex-wrap items-start gap-1.5">
      <!-- 空行：保留占位，不折叠，否则行号与输入对不上 -->
      <span
        v-if="isBlankLine"
        class="rounded-md border border-dashed border-[var(--ok-border)] px-2 py-1 text-[11px] text-[var(--ok-text-disabled)]"
      >
        空行
      </span>

      <!-- 有文本但没有 token：纯符号/空白行（语种路由判定为 null），把这件事显式说出来 -->
      <span v-else-if="tokens.length === 0" class="py-1 text-xs text-[var(--ok-text-muted)]">该行无 token</span>

      <button
        v-for="(token, index) in tokens"
        :key="`${lineIndex}-${index}-${token.surface}`"
        type="button"
        class="flex cursor-pointer flex-col items-start rounded-md border px-2 py-1 text-left transition-colors duration-[var(--ok-motion-quick)] hover:bg-[var(--ok-surface-3)]"
        :class="pillClass(token)"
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
    </div>

    <!-- 该行路由到的语种：只读展示引擎判断，页面不提供覆写 -->
    <span
      v-if="lang"
      class="mt-1 shrink-0 rounded-full bg-[var(--ok-surface-2)] px-2 py-0.5 text-[10px] text-[var(--ok-text-muted)]"
    >
      {{ lang }}
    </span>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { TokenDetail } from '@shared/types/tokenization.js';
import type { TokenLang } from '@shared/types/tokenize.js';
import { classifyPos, posHead } from '../../utils/tokenDisplay.js';

interface Props {
  lineIndex: number;
  text: string;
  lang: TokenLang | null;
  tokens: TokenDetail[];
}

const props = defineProps<Props>();

const emit = defineEmits<{
  select: [token: TokenDetail, event: MouseEvent];
}>();

const isBlankLine = computed(() => props.text.trim().length === 0);

/**
 * 词块的层级区分只用现有 `--ok-*` token，不引入色相
 * （DESIGN.md：颜色必须来自 App.vue 的 token 集，不得新增平行色名或硬编码色值）。
 * 三级 = 实词 / 语法词 / 其他，足以一眼分出「骨架词 / 语法词 / 非词」。
 */
const pillClass = (token: TokenDetail): string => {
  switch (classifyPos(token.pos)) {
    case 'content':
      return 'border-[var(--ok-border)] bg-[var(--ok-surface-2)]';
    case 'particle':
      return 'border-[var(--ok-border)] bg-transparent';
    default:
      return 'border-dashed border-[var(--ok-border)] bg-transparent';
  }
};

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
