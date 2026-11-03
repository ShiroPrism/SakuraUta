<template>
  <div class="flex h-full flex-col p-4">
    <div class="mx-auto flex min-h-0 w-full max-w-[1080px] flex-1 flex-col gap-4">
      <!-- 输入卡片 -->
      <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)] p-5">
        <h3 class="text-sm font-semibold text-[var(--ok-text-primary)]">待分词文本</h3>
        <p class="mt-1 text-xs text-[var(--ok-text-muted)]">
          粘贴日文句子或歌词行。按行切分，整段按所选词典的语种解析；空行保留占位，结果展示引擎直出的全部
          token（含标点），不做美化。
        </p>

        <textarea
          :value="inputText"
          rows="5"
          spellcheck="false"
          placeholder="例：食べる、走る。&#10;まだ夢の中で"
          aria-label="待分词文本"
          class="mt-3 w-full resize-y rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-3 py-2 font-mono text-sm leading-relaxed text-[var(--ok-text-primary)] outline-hidden placeholder:text-[var(--ok-text-disabled)] focus-visible:ring-2 focus-visible:ring-ring"
          @input="emit('update:inputText', ($event.target as HTMLTextAreaElement).value)"
          @keydown.ctrl.enter.prevent="emit('submit')"
          @keydown.meta.enter.prevent="emit('submit')"
        ></textarea>

        <div class="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div class="flex min-w-0 flex-wrap items-center gap-2">
            <p class="text-sm tabular-nums text-[var(--ok-text-muted)]">
              {{ inputLineCount }} 行 · {{ charCount }} 字符
            </p>
            <!--
              词典即语种：下拉同时承担两件事——日语候选词典的**索引试跑**（ADR-0020，
              换词典要付一次全库重建，先看切分效果）与**调试语种选择**（选已安装的
              中/韩词典就整段按该语种解析）。全程零副作用——不改词典选择、不写库、
              不推进曲库版本；zh/ko 只是本页语种，不产生「索引未重建」提示。
            -->
            <Select
              v-if="previewOptions.length > 1"
              :model-value="previewDictionary || EFFECTIVE_DICTIONARY_VALUE"
              @update:model-value="
                (value) =>
                  emit('update:previewDictionary', String(value) === EFFECTIVE_DICTIONARY_VALUE ? '' : String(value))
              "
            >
              <SelectTrigger aria-label="分词词典">
                <BookOpen class="size-3.5 shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
                <SelectValue placeholder="当前词典" />
              </SelectTrigger>
              <SelectContent class="min-w-[200px]">
                <SelectItem :value="EFFECTIVE_DICTIONARY_VALUE">
                  当前词典{{ effectiveDictionaryLabel ? `（${effectiveDictionaryLabel}）` : '' }}
                </SelectItem>
                <SelectItem v-for="option in previewOptions" :key="option.id" :value="option.id">
                  {{ option.label }}{{ option.id === effectiveDictionary ? '（当前）' : '' }}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <Button variant="ghost" @click="emit('fill-sample')">
              <Lightbulb />
              填入示例
            </Button>
            <Button variant="ghost" :disabled="inputText.length === 0" @click="emit('clear')">
              <Eraser />
              清空
            </Button>
            <!-- 本视图唯一品牌 CTA -->
            <Button :disabled="!canSubmit" @click="emit('submit')">
              <LoaderCircle v-if="isAnalyzing" class="animate-spin" />
              <ScanText v-else />
              {{ isAnalyzing ? '分析中…' : '分析' }}
            </Button>
          </div>
        </div>
      </section>

      <!-- 结果卡片 -->
      <section
        class="flex min-h-0 flex-1 flex-col rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]"
      >
        <!-- 工具行：视图切换 + 过滤 + 摘要 -->
        <div class="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--ok-divider)] px-5 py-2">
          <Tabs v-model="activeTab" class="w-fit">
            <TabsList>
              <TabsTrigger value="flow">
                <ListTree />
                分かち書き
              </TabsTrigger>
              <TabsTrigger value="table">
                <Table2 />
                词表
              </TabsTrigger>
            </TabsList>
          </Tabs>

          <div class="flex flex-wrap items-center gap-2">
            <Button
              variant="ghost"
              :aria-pressed="hideSymbols"
              :class="hideSymbols ? 'text-[var(--ok-brand-text)]' : undefined"
              @click="emit('update:hideSymbols', !hideSymbols)"
            >
              <EyeOff v-if="hideSymbols" />
              <Eye v-else />
              {{ hideSymbols ? '已隐藏符号/未知词' : '隐藏符号/未知词' }}
            </Button>

            <Button variant="ghost" :disabled="result === null" @click="emit('copy-json')">
              <Check v-if="copyState === 'done'" class="text-[var(--ok-brand-text)]" />
              <TriangleAlert v-else-if="copyState === 'failed'" class="text-[var(--ok-danger)]" />
              <Copy v-else />
              {{ copyButtonLabel }}
            </Button>
          </div>
        </div>

        <!-- 摘要行 -->
        <div
          v-if="result && result.tokenCount > 0"
          class="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-[var(--ok-divider)] px-5 py-2 text-xs tabular-nums text-[var(--ok-text-muted)]"
        >
          <span>{{ result.lineCount }} 行</span>
          <span>{{ result.tokenCount }} token</span>
          <span>引擎 mode = {{ result.engine.mode }}</span>
          <span>词典 = {{ result.engine.dictionary }}</span>
          <span>语种 = {{ result.engine.language }}</span>
          <span>{{ result.elapsedMs }} ms</span>
          <span v-if="hideSymbols">已隐藏 {{ hiddenCount }} 个符号/未知词</span>
        </div>

        <!--
          试跑提示：必须显眼且措辞明确。否则用户会以为词典已经切过去了，
          而真实索引仍是旧词典建的——这正是 ADR-0019 担心的"口径混淆"。
          只在选了非生效的**日语**候选词典时出现；zh/ko 只切本页语种，与索引无关。
        -->
        <div
          v-if="isPreviewing"
          class="flex items-start gap-2 border-b border-[var(--ok-divider)] bg-[var(--ok-surface-2)] px-5 py-2"
          role="status"
        >
          <TriangleAlert class="mt-0.5 size-3.5 shrink-0 text-[var(--ok-text-secondary)]" aria-hidden="true" />
          <p class="min-w-0 text-xs leading-relaxed text-[var(--ok-text-secondary)]">
            预览：<span class="font-medium text-[var(--ok-text-primary)]">{{ previewLabel }}</span
            >，索引未重建。 这里只是试跑效果，搜索与词频统计仍按当前词典的口径。
          </p>
        </div>

        <!-- 错误态 -->
        <div v-if="error" class="flex flex-1 items-center justify-center px-6 py-10 text-sm text-[var(--ok-danger)]">
          {{ error }}
        </div>

        <!-- 空态 -->
        <div
          v-else-if="!result"
          class="flex flex-1 items-center justify-center px-6 py-10 text-sm text-[var(--ok-text-muted)]"
        >
          输入文本后点「分析」，这里会显示分词结果
        </div>

        <div
          v-else-if="result.tokenCount === 0"
          class="flex flex-1 items-center justify-center px-6 py-10 text-sm text-[var(--ok-text-muted)]"
        >
          输入里没有可被引擎接管的文字（纯符号或空白）
        </div>

        <!-- 结果内容 -->
        <template v-else>
          <p
            v-if="dictionaryMayBeMissing"
            class="flex items-center gap-2 border-b border-[var(--ok-divider)] bg-[var(--ok-surface-2)] px-5 py-2 text-xs text-[var(--ok-text-secondary)]"
          >
            <TriangleAlert class="size-3.5 shrink-0 text-[var(--ok-danger)]" aria-hidden="true" />
            几乎所有 token 的词性都是 unknown —— 所选词典可能不适配这段文本，或词典资产未就绪（pnpm fetch:dicts）。
          </p>

          <!-- 分かち書き -->
          <div
            v-if="activeTab === 'flow'"
            class="ok-scroll min-h-0 flex-1 divide-y divide-[var(--ok-divider)] overflow-y-auto"
          >
            <TokenLineFlow
              v-for="line in displayLines"
              :key="line.lineIndex"
              :line-index="line.lineIndex"
              :text="line.text"
              :lang="line.lang"
              :tokens="line.tokens"
              @select="(token, event) => emit('select-token', token, event)"
            />
          </div>

          <!-- 词表 -->
          <TokenTable v-else :rows="tableRows" @select="(token, event) => emit('select-token', token, event)" />
        </template>
      </section>
    </div>

    <WordDetailPopup
      v-if="isWordPopupVisible"
      :selected-token="selectedToken"
      :word-detail="wordDetail"
      :is-loading="isLoadingWordDetail"
      :position="wordPopupPosition"
      @close="emit('close-popup')"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  BookOpen,
  Copy,
  Check,
  Eraser,
  Eye,
  EyeOff,
  Lightbulb,
  ListTree,
  LoaderCircle,
  ScanText,
  Table2,
  TriangleAlert
} from '@lucide/vue';
import type { TokenDetail, WordDetailResponse } from '@shared/types/tokenization.js';
import type { TokenizeApiResponse } from '@shared/types/tokenize.js';
import { Button } from '../components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs';
import TokenLineFlow from '../components/tokenizer/TokenLineFlow.vue';
import TokenTable from '../components/tokenizer/TokenTable.vue';
import WordDetailPopup from '../components/WordDetailPopup.vue';
import type { DisplayLine, TokenTableRow } from '../composables/useTokenizer.js';

interface Props {
  inputText: string;
  result: TokenizeApiResponse | null;
  isAnalyzing: boolean;
  error: string;
  hideSymbols: boolean;
  copyState: 'idle' | 'done' | 'failed';
  charCount: number;
  inputLineCount: number;
  canSubmit: boolean;
  displayLines: DisplayLine[];
  tableRows: TokenTableRow[];
  dictionaryMayBeMissing: boolean;
  /** 所选词典 id（`''` = 用当前生效词典）。 */
  previewDictionary: string;
  /** 可选词典（已安装且可用）；`language` 决定本页整段解析语种。 */
  previewOptions: Array<{ id: string; label: string; language: 'ja' | 'ko' | 'zh' }>;
  /** 当前生效词典 id。 */
  effectiveDictionary: string;
  /** 是否处于试跑态（仅日语候选词典）。 */
  isPreviewing: boolean;
  /** 试跑词典的展示名。 */
  previewLabel: string;
  selectedToken: TokenDetail | null;
  wordDetail: WordDetailResponse | null;
  isLoadingWordDetail: boolean;
  isWordPopupVisible: boolean;
  wordPopupPosition: { x: number; y: number };
}

const props = defineProps<Props>();

const emit = defineEmits<{
  'update:inputText': [value: string];
  'update:hideSymbols': [value: boolean];
  'update:previewDictionary': [value: string];
  submit: [];
  clear: [];
  'fill-sample': [];
  'copy-json': [];
  'select-token': [token: TokenDetail, event: MouseEvent];
  'close-popup': [];
}>();

const activeTab = ref<'flow' | 'table'>('flow');
const EFFECTIVE_DICTIONARY_VALUE = '__effective__';

const effectiveDictionaryLabel = computed(
  () => props.previewOptions.find((option) => option.id === props.effectiveDictionary)?.label ?? ''
);

const copyButtonLabel = computed(() => {
  if (props.copyState === 'done') {
    return '已复制';
  }
  if (props.copyState === 'failed') {
    return '复制失败';
  }
  return '复制 JSON';
});

/** 被过滤掉的 token 数，用于在摘要行说明「隐藏」不是没分析出来。 */
const hiddenCount = computed(() => {
  if (!props.result) {
    return 0;
  }
  const shown = props.displayLines.reduce((sum, line) => sum + line.tokens.length, 0);
  return props.result.tokenCount - shown;
});
</script>
