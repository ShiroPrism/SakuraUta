<template>
  <div class="flex items-start gap-3 px-4 py-2.5">
    <!-- 行号：与输入行序严格对齐（空行也占一行） -->
    <span class="w-6 shrink-0 pt-1.5 text-right text-[11px] tabular-nums text-[var(--ok-text-muted)]">
      {{ lineIndex + 1 }}
    </span>

    <div class="min-w-0 flex-1">
      <!-- 空行：保留占位，不折叠，否则行号与输入对不上 -->
      <span
        v-if="isBlankLine"
        class="inline-block rounded-md border border-dashed border-[var(--ok-border)] px-2 py-1 text-[11px] text-[var(--ok-text-disabled)]"
      >
        空行
      </span>

      <!-- 有文本但没有 token：纯符号/空白行（语种路由判定为 null），把这件事显式说出来 -->
      <span v-else-if="tokens.length === 0" class="inline-block py-1 text-xs text-[var(--ok-text-muted)]">
        该行无 token
      </span>

      <TokenPillFlow v-else :tokens="tokens" @select="(token, event) => emit('select', token, event)" />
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
import TokenPillFlow from './TokenPillFlow.vue';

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
</script>
