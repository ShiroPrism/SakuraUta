<template>
  <div
    class="flex items-start gap-3 px-4 py-2.5 transition-colors"
    :class="isReadActive ? 'bg-[var(--ok-brand-subtle)]' : ''"
    :data-read-active="isReadActive ? 'true' : undefined"
  >
    <!-- 行号：与输入行序严格对齐（空行也占一行）；朗读活动行直接以「朗读中」替换行号 -->
    <span
      class="w-6 shrink-0 whitespace-nowrap pt-1.5 text-right text-[11px] tabular-nums"
      :class="isReadActive ? 'font-medium text-[var(--ok-brand-text)]' : 'text-[var(--ok-text-muted)]'"
    >
      {{ isReadActive ? t('tokenizer.lineFlow.reading') : lineIndex + 1 }}
    </span>

    <div class="min-w-0 flex-1">
      <!-- 空行：保留占位，不折叠，否则行号与输入对不上 -->
      <span
        v-if="isBlankLine"
        class="inline-block rounded-md border border-dashed border-[var(--ok-border)] px-2 py-1 text-[11px] text-[var(--ok-text-disabled)]"
      >
        {{ t('tokenizer.lineFlow.blankLine') }}
      </span>

      <!-- 有文本但没有 token：纯符号/空白行（语种路由判定为 null），把这件事显式说出来 -->
      <span v-else-if="tokens.length === 0" class="inline-block py-1 text-xs text-[var(--ok-text-muted)]">
        {{ t('tokenizer.lineFlow.noTokens') }}
      </span>

      <TokenPillFlow v-else :tokens="tokens" @select="(token, event) => emit('select', token, event)" />
    </div>

    <!-- 朗读（TTS）：行尾动作位，与语种标签同侧 -->
    <button
      v-if="showSpeak"
      class="mt-0.5 grid size-7 shrink-0 cursor-pointer place-items-center rounded-md border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] transition-colors hover:bg-[var(--ok-control-hover)] disabled:cursor-not-allowed disabled:border-transparent disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]"
      :disabled="speakDisabled"
      :title="speakTitle"
      :aria-label="speakTitle"
      @click="emit('speak')"
    >
      <LoaderCircle v-if="readState === 'synthesizing'" class="size-3.5 animate-spin" />
      <Square v-else-if="readState === 'playing'" class="size-3.5" />
      <Volume2 v-else class="size-3.5" />
    </button>

    <!-- 该行路由到的语种：只读展示引擎判断，页面不提供覆写 -->
    <span
      v-if="lang"
      class="mt-1 shrink-0 rounded-full bg-[var(--ok-surface-2)] px-2 py-0.5 text-[10px] text-[var(--ok-text-muted)]"
    >
      {{ languageLabel(lang) }}
    </span>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { LoaderCircle, Square, Volume2 } from '@lucide/vue';
import type { TokenDetail } from '@shared/types/tokenization.js';
import type { TokenLang } from '@shared/types/tokenize.js';
import { languageLabel } from '../../utils/displayLabels.js';
import TokenPillFlow from './TokenPillFlow.vue';

interface Props {
  lineIndex: number;
  text: string;
  lang: TokenLang | null;
  tokens: TokenDetail[];
  /** 本行朗读态：合成中 / 播放中 / 空闲（朗读队列与单行共用）。 */
  readState: 'idle' | 'synthesizing' | 'playing';
  /** 本行是否当前朗读活动行（高亮 + 「朗读中」标记）。 */
  isReadActive: boolean;
  speakDisabled: boolean;
  speakTitle: string;
  /** 该行路由语种是否支持朗读；不支持的语种隐藏按钮。 */
  showSpeak?: boolean;
}

const props = withDefaults(defineProps<Props>(), { showSpeak: true });
const { t } = useI18n();

const emit = defineEmits<{
  select: [token: TokenDetail, event: MouseEvent];
  speak: [];
}>();

const isBlankLine = computed(() => props.text.trim().length === 0);
</script>
