<template>
  <div class="tokenizer-page flex h-full flex-col p-4">
    <div class="tokenizer-layout flex min-h-0 w-full flex-1 flex-col gap-4">
      <!-- 输入卡片 -->
      <section
        class="tokenizer-input-card flex min-h-0 min-w-0 flex-col rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)] p-5"
      >
        <div class="flex shrink-0 flex-nowrap items-center justify-between gap-x-3">
          <div class="flex shrink-0 items-center gap-0">
            <h3 class="text-sm font-semibold text-[var(--ok-text-primary)]">{{ t('tokenizer.inputTitle') }}</h3>
            <div class="group relative shrink-0">
              <button
                type="button"
                class="grid size-6 cursor-pointer place-items-center rounded-md text-[var(--ok-text-muted)] transition-colors duration-[var(--ok-motion-quick)] hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)] focus-visible:ring-2 focus-visible:ring-ring"
                :aria-label="t('tokenizer.infoAria')"
                aria-describedby="tokenizer-help"
              >
                <Info class="size-3.5" aria-hidden="true" />
              </button>
              <div
                id="tokenizer-help"
                role="tooltip"
                class="pointer-events-none absolute left-0 top-full z-50 mt-2 hidden w-[260px] rounded-lg border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] p-2.5 text-xs leading-relaxed text-[var(--ok-text-secondary)] shadow-[0_4px_14px_rgba(0,0,0,0.28)] group-hover:block group-focus-within:block"
              >
                {{ t('tokenizer.infoTooltip') }}
              </div>
            </div>
          </div>
          <!--
            词典即语种：下拉同时承担两件事——日语 / 中文候选词典的**分词试跑**（ADR-0020 / ADR-0057，
            换词典在生产环境要付一次全库重建，先看切分效果）与**调试语种选择**（选已安装的
            韩语词典就整段按该语种解析）。全程零副作用——不改词典选择、不写库、
            不推进曲库版本；韩语只是本页语种，日语候选仍提示「索引未重建」，
            中文两套只影响本页试跑、不提示重建。
          -->
          <div v-if="previewOptions.length > 1" class="flex min-w-0 items-center gap-2">
            <span class="shrink-0 text-[11px] text-[var(--ok-text-muted)]">{{ t('tokenizer.dictionaryLabel') }}</span>
            <Select
              :model-value="previewDictionary || EFFECTIVE_DICTIONARY_VALUE"
              @update:model-value="
                (value) =>
                  emit('update:previewDictionary', String(value) === EFFECTIVE_DICTIONARY_VALUE ? '' : String(value))
              "
            >
              <SelectTrigger
                :aria-label="t('tokenizer.dictionaryLabel')"
                :title="t('tokenizer.dictionaryTriggerTitle', { label: selectedDictionaryLabel })"
                class="min-w-0 max-w-[190px] shrink"
              >
                <BookOpen class="size-3.5 shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
                <SelectValue :placeholder="t('tokenizer.currentDictionary')" class="min-w-0 truncate">{{
                  selectedDictionaryLabel
                }}</SelectValue>
              </SelectTrigger>
              <SelectContent class="min-w-[220px]">
                <SelectItem :value="EFFECTIVE_DICTIONARY_VALUE">
                  {{ effectiveDictionaryOptionLabel || t('tokenizer.currentDictionary') }}
                </SelectItem>
                <SelectItem v-for="option in alternativeDictionaryOptions" :key="option.id" :value="option.id">
                  {{ formatDropdownOptionLabel(option) }}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <p class="mt-1 shrink-0 text-[11px] tabular-nums text-[var(--ok-text-muted)]">
          {{ t('tokenizer.inputMeta', { lines: inputLineCount, chars: charCount }) }}
        </p>

        <textarea
          :value="inputText"
          rows="5"
          spellcheck="false"
          placeholder="例：やりますね。&#10;悔い改めて。"
          :aria-label="t('tokenizer.inputAria')"
          class="tokenizer-textarea mt-3 min-h-[160px] w-full flex-none resize-none rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-3 py-2 font-mono text-sm leading-relaxed text-[var(--ok-text-primary)] outline-hidden placeholder:text-[var(--ok-text-disabled)] focus-visible:ring-2 focus-visible:ring-ring"
          @input="emit('update:inputText', ($event.target as HTMLTextAreaElement).value)"
          @keydown.ctrl.enter.prevent="emit('submit')"
          @keydown.meta.enter.prevent="emit('submit')"
        ></textarea>

        <div class="tokenizer-actions mt-3 flex shrink-0 flex-wrap items-center gap-2">
          <Button variant="secondary" @click="emit('fill-sample')">
            <Lightbulb />
            {{ t('tokenizer.fillSample') }}
          </Button>
          <Button variant="secondary" :disabled="inputText.length === 0" @click="emit('clear')">
            <Eraser />
            {{ t('tokenizer.clear') }}
          </Button>
          <!-- 本视图唯一品牌 CTA -->
          <Button class="ml-auto" :disabled="!canSubmit" @click="emit('submit')">
            <LoaderCircle v-if="isAnalyzing" class="animate-spin" />
            <ScanText v-else />
            {{ isAnalyzing ? t('tokenizer.analyzing') : t('tokenizer.analyze') }}
          </Button>
        </div>
      </section>

      <!-- 结果卡片 -->
      <section
        class="flex min-h-0 min-w-0 flex-1 flex-col rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]"
      >
        <!-- 工具行：视图切换 + 过滤 + 摘要 -->
        <div class="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--ok-divider)] px-5 py-2">
          <Tabs v-model="activeTab" class="w-fit">
            <TabsList class="bg-[var(--ok-surface-2)]">
              <TabsTrigger value="flow">
                <ListTree />
                {{ t('tokenizer.tabFlow') }}
              </TabsTrigger>
              <TabsTrigger value="table">
                <Table2 />
                {{ t('tokenizer.tabTable') }}
              </TabsTrigger>
            </TabsList>
          </Tabs>

          <div class="flex flex-wrap items-center gap-2">
            <Button
              v-if="resultLanguage"
              variant="secondary"
              :disabled="speakAllDisabled"
              :aria-pressed="isReadingAll"
              :title="speakAllTitle"
              :class="brandStateClass(isReadingAll)"
              @click="toggleSpeakAll"
            >
              <LoaderCircle v-if="isReadingAllSynthesizing" class="animate-spin" />
              <Square v-else-if="isReadingAll" />
              <Volume2 v-else />
              {{ speakAllLabel }}
            </Button>

            <Button
              variant="secondary"
              :aria-pressed="hideSymbols"
              :class="brandStateClass(hideSymbols)"
              @click="emit('update:hideSymbols', !hideSymbols)"
            >
              <EyeOff v-if="hideSymbols" />
              <Eye v-else />
              {{ hideSymbols ? t('tokenizer.hideSymbolsActive') : t('tokenizer.hideSymbols') }}
            </Button>

            <Button
              variant="secondary"
              :disabled="result === null"
              :class="brandStateClass(copyState === 'done')"
              @click="emit('copy-json')"
            >
              <Check v-if="copyState === 'done'" />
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
          <span>{{ t('tokenizer.summary.lines', { count: result.lineCount }) }}</span>
          <span>{{ t('tokenizer.summary.tokens', { count: result.tokenCount }) }}</span>
          <span>{{ t('tokenizer.summary.mode', { value: result.engine.mode }) }}</span>
          <span>{{ t('tokenizer.summary.dictionary', { value: result.engine.dictionary }) }}</span>
          <span>{{ t('tokenizer.summary.lang', { value: languageLabel(result.engine.language) }) }}</span>
          <span>{{ t('tokenizer.summary.elapsed', { ms: result.elapsedMs }) }}</span>
          <span v-if="hideSymbols">{{ t('tokenizer.summary.hiddenSymbols', { count: hiddenCount }) }}</span>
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
            {{ t('tokenizer.previewNoticePrefix')
            }}<span class="font-medium text-[var(--ok-text-primary)]">{{ previewLabel }}</span
            >{{ t('tokenizer.previewNoticeSuffix') }}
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
          {{ t('tokenizer.emptyPrompt') }}
        </div>

        <div
          v-else-if="result.tokenCount === 0"
          class="flex flex-1 items-center justify-center px-6 py-10 text-sm text-[var(--ok-text-muted)]"
        >
          {{ t('tokenizer.emptyNoText') }}
        </div>

        <!-- 结果内容 -->
        <template v-else>
          <p
            v-if="dictionaryMayBeMissing"
            class="flex items-center gap-2 border-b border-[var(--ok-divider)] bg-[var(--ok-surface-2)] px-5 py-2 text-xs text-[var(--ok-text-secondary)]"
          >
            <TriangleAlert class="size-3.5 shrink-0 text-[var(--ok-danger)]" aria-hidden="true" />
            {{ t('tokenizer.missingDictionaryWarning') }}
          </p>

          <!-- 分词流 -->
          <div
            v-if="activeTab === 'flow'"
            ref="flowScrollRef"
            class="ok-scroll min-h-0 flex-1 divide-y divide-[var(--ok-divider)] overflow-y-auto"
            @wheel="markManualReadScroll"
            @pointerdown="markManualReadScroll"
            @touchstart="markManualReadScroll"
          >
            <TokenLineFlow
              v-for="line in displayLines"
              :key="line.lineIndex"
              :line-index="line.lineIndex"
              :text="line.text"
              :lang="line.lang"
              :tokens="line.tokens"
              :read-state="readStateFor(line)"
              :is-read-active="isReadActiveLine(line)"
              :speak-disabled="speakDisabledFor(line)"
              :speak-title="speakTitleFor(line)"
              :show-speak="Boolean(lineLanguage(line))"
              @select="(token, event) => emit('select-token', token, event)"
              @speak="speakLine(line)"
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
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  BookOpen,
  Copy,
  Check,
  Eraser,
  Eye,
  EyeOff,
  Info,
  Lightbulb,
  ListTree,
  LoaderCircle,
  ScanText,
  Square,
  Table2,
  TriangleAlert,
  Volume2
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
import { isTtsLanguage, type TtsLanguage } from '@shared/types/tts.js';
import { useTtsPlayer, type TtsSpeechLine } from '../composables/useTtsPlayer.js';
import { languageLabel, ttsDisconnectedHint, ttsStopLabel } from '../utils/displayLabels.js';
import { useScrollRestore } from '../composables/useScrollRestore.js';
import { cancelSmoothScroll, smoothScrollTo } from '../utils/smoothScroll.js';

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
const { t } = useI18n();

const emit = defineEmits<{
  'update:inputText': [value: string];
  'update:hideSymbols': [value: boolean];
  'update:previewDictionary': [value: string];
  submit: [];
  clear: [];
  'fill-sample': [];
  'copy-json': [];
  'select-token': [token: TokenDetail, event: MouseEvent | KeyboardEvent];
  'close-popup': [];
}>();

const activeTab = ref<'flow' | 'table'>('flow');
const flowScrollRef = ref<HTMLElement | null>(null);
useScrollRestore(flowScrollRef);

// ── 朗读（TTS，ADR-0037 决策 7）────────────────────────────────────────────────
// 单行朗读 + 「朗读全文」队列。全部状态在模块级单例里，页面只做身份映射与跟随滚动。
const tts = useTtsPlayer();
const TOKENIZER_QUEUE_KEY = 'queue:tokenizer';

const resultLanguage = computed<TtsLanguage | null>(() => {
  const language = props.result?.engine.language;
  return isTtsLanguage(language) ? language : null;
});

const lineLanguage = (line: DisplayLine): TtsLanguage | null => {
  if (isTtsLanguage(line.lang)) {
    return line.lang;
  }
  return resultLanguage.value;
};

/** 行 key 含行号与原文：重新分析后原文变化即换 key，旧播放态不会残留。 */
const lineSpeakKey = (line: DisplayLine): string => `tok:${line.lineIndex}:${line.text}`;

const readableLines = computed(() => props.displayLines.filter((line) => line.text.trim().length > 0));

const isReadActiveLine = (line: DisplayLine): boolean => lineSpeakKey(line) === tts.activeLineKey.value;

const readStateFor = (line: DisplayLine): 'idle' | 'synthesizing' | 'playing' => {
  if (!isReadActiveLine(line)) {
    return 'idle';
  }
  return tts.synthesizingKey.value !== '' ? 'synthesizing' : 'playing';
};

const speakDisabledFor = (line: DisplayLine): boolean => {
  const language = lineLanguage(line);
  return !language || !line.text.trim() || (tts.isEngineOffline(language) && !isReadActiveLine(line));
};

const speakTitleFor = (line: DisplayLine): string => {
  const language = lineLanguage(line);
  if (!language) {
    return t('tokenizer.ttsUnsupportedLanguage');
  }
  if (!line.text.trim()) {
    return t('tokenizer.ttsEmptyLine');
  }
  if (isReadActiveLine(line)) {
    return ttsStopLabel();
  }
  if (tts.isEngineOffline(language)) {
    return ttsDisconnectedHint();
  }
  return t('tokenizer.ttsReadLine');
};

const speakLine = (line: DisplayLine): void => {
  const text = line.text.trim();
  const language = lineLanguage(line);
  if (!text || !language) {
    return;
  }
  // 同一行再点 = 停止；另一行 = 切换为只读该行（speak 会清掉全文队列）。
  if (isReadActiveLine(line)) {
    tts.stop();
    return;
  }
  void tts.speak(text, lineSpeakKey(line), 'line', language);
};

const isReadingAll = computed(() => tts.isQueueActive.value && tts.activeQueueKey.value === TOKENIZER_QUEUE_KEY);
const isReadingAllSynthesizing = computed(() => isReadingAll.value && tts.synthesizingKey.value !== '');
const speakAllDisabled = computed(
  () =>
    !props.result ||
    !resultLanguage.value ||
    readableLines.value.length === 0 ||
    (tts.isEngineOffline(resultLanguage.value) && !isReadingAll.value)
);
const speakAllLabel = computed(() =>
  isReadingAll.value
    ? t('tokenizer.speakAllProgress', {
        stop: ttsStopLabel(),
        current: tts.queueCurrent.value,
        total: tts.queueTotal.value
      })
    : t('tokenizer.speakAll')
);
const speakAllTitle = computed(() => {
  if (isReadingAll.value) {
    return ttsStopLabel();
  }
  if (!resultLanguage.value) {
    return t('tokenizer.ttsUnsupportedLanguage');
  }
  if (tts.isEngineOffline(resultLanguage.value)) {
    return ttsDisconnectedHint();
  }
  return t('tokenizer.speakAllTitle');
});

let readFollowSuppressed = false;
let followTimers: number[] = [];

const toggleSpeakAll = (): void => {
  if (isReadingAll.value) {
    tts.stopQueue();
    return;
  }
  const language = resultLanguage.value;
  if (!language) {
    return;
  }
  const lines: TtsSpeechLine[] = readableLines.value
    .filter((line) => lineLanguage(line) === language)
    .map((line) => ({
      text: line.text,
      lineKey: lineSpeakKey(line)
    }));
  if (lines.length === 0) {
    return;
  }
  // 新一次朗读开始：恢复自动跟随（上一次朗读时用户可能手动滚过）。
  readFollowSuppressed = false;
  void tts.speakLines(lines, 'line', TOKENIZER_QUEUE_KEY, language);
};

/*
 * 当前朗读行的跟随滚动。抑制标记按「一次朗读」作用域置位、下一次朗读开始时复位 ——
 * 不是全局永久布尔量（component-guidelines 的「用户手动滚动意图」硬要求）；同一轮里
 * 用户滚过就不再抢滚动。置位时打断在飞的平滑滚动。
 */
const clearFollowTimers = (): void => {
  for (const timer of followTimers) {
    window.clearTimeout(timer);
  }
  followTimers = [];
};

const markManualReadScroll = (): void => {
  readFollowSuppressed = true;
  const scroller = flowScrollRef.value;
  if (scroller) {
    cancelSmoothScroll(scroller);
  }
};

const centerReadLine = (): void => {
  const scroller = flowScrollRef.value;
  if (!scroller || readFollowSuppressed) {
    return;
  }
  const target = scroller.querySelector<HTMLElement>('[data-read-active="true"]');
  if (!target) {
    return;
  }

  const scrollerRect = scroller.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const targetTopInScroller = targetRect.top - scrollerRect.top + scroller.scrollTop;
  const desiredTop = targetTopInScroller - (scroller.clientHeight - targetRect.height) / 2;
  const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  const clampedTop = Math.min(Math.max(0, desiredTop), maxTop);

  if (Math.abs(scroller.scrollTop - clampedTop) <= 6) {
    return;
  }
  cancelSmoothScroll(scroller);
  smoothScrollTo(scroller, clampedTop);
};

const scheduleCenterReadLine = (): void => {
  clearFollowTimers();
  void nextTick(centerReadLine);
  // 行高会因 token 换行 / 字体晚到而变，补两次有界重试（与元信息面板同纪律）。
  for (const delay of [140, 380]) {
    followTimers.push(window.setTimeout(centerReadLine, delay));
  }
};

watch(
  () => tts.activeLineKey.value,
  (key) => {
    if (!key.startsWith('tok:')) {
      return;
    }
    if (!props.displayLines.some((line) => lineSpeakKey(line) === key)) {
      return;
    }
    scheduleCenterReadLine();
  }
);

/** 本页是否持有当前朗读：上下文收走时只收自己的（不误伤释义弹窗 / 播放面板的朗读）。 */
const ownsReadPlayback = (): boolean =>
  tts.activeLineKey.value.startsWith('tok:') ||
  (tts.isQueueActive.value && tts.activeQueueKey.value === TOKENIZER_QUEUE_KEY);

// 重新分析 = 朗读对象已经不存在：停掉且不恢复（上下文收走）。
watch(
  () => props.result,
  () => {
    if (ownsReadPlayback()) {
      tts.abandon();
    }
  }
);

onMounted(() => {
  void tts.refreshEngineState(resultLanguage.value ?? undefined);
});
onActivated(() => {
  // KeepAlive 页面：回到本页时引擎状态可能已变（用户刚在设置页启动 / 关闭引擎）。
  void tts.refreshEngineState(resultLanguage.value ?? undefined);
});
onDeactivated(() => {
  clearFollowTimers();
  if (ownsReadPlayback()) {
    tts.abandon();
  }
});
onBeforeUnmount(() => {
  clearFollowTimers();
  if (ownsReadPlayback()) {
    tts.abandon();
  }
});

const EFFECTIVE_DICTIONARY_VALUE = '__effective__';

const formatDropdownOptionLabel = (option: { label: string; language: 'ja' | 'ko' | 'zh' }): string =>
  `${languageLabel(option.language)} · ${option.label}`;

const effectiveDictionaryOption = computed(() =>
  props.previewOptions.find((option) => option.id === props.effectiveDictionary)
);

const effectiveDictionaryLabel = computed(() => effectiveDictionaryOption.value?.label ?? '');

const effectiveDictionaryOptionLabel = computed(() =>
  effectiveDictionaryOption.value ? formatDropdownOptionLabel(effectiveDictionaryOption.value) : ''
);

/** 触发器的显示文案：显式用当前选择，避免依赖选项注册时序导致首屏回落到 placeholder。 */
const selectedDictionaryLabel = computed(() => {
  if (!props.previewDictionary) {
    return effectiveDictionaryLabel.value || t('tokenizer.currentDictionary');
  }
  return props.previewOptions.find((option) => option.id === props.previewDictionary)?.label ?? props.previewDictionary;
});

/** 下拉里不重复列出「当前词典」：当前项由上方 sentinel 行承担。 */
const alternativeDictionaryOptions = computed(() =>
  props.previewOptions.filter((option) => option.id !== props.effectiveDictionary)
);

/** 文字动作按钮的激活/成功态：品牌弱底 + 品牌边 + 品牌文本（不新造颜色）。 */
const brandStateClass = (active: boolean): string | undefined =>
  active ? 'border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)] text-[var(--ok-brand-text)]' : undefined;

const copyButtonLabel = computed(() => {
  if (props.copyState === 'done') {
    return t('tokenizer.copied');
  }
  if (props.copyState === 'failed') {
    return t('tokenizer.copyFailed');
  }
  return t('tokenizer.copyJson');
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

<style scoped>
/* 布局看页面自己的可用宽度，不看视口：宽容器左右分栏（输入栏定宽 360px、结果栏吃满剩余），
   窄容器回退上下堆叠。与文件夹页 / 在线歌单页同构——页面本身不滚动，各栏内部各自滚动。
   下面这些规则是「无层」样式，级联上一定压过 Tailwind 的 `@layer utilities`（同 `globals.css`
   焦点环那段的说明）——文本域的 `flex: 1 1 auto` 正是靠这点盖住 class 里的 `flex-none`。
   别把它们搬进 `@layer`，否则宽容器下文本域会退回固定高度、左栏底部留白。 */
.tokenizer-page {
  container-type: inline-size;
}

@container (min-width: 1100px) {
  .tokenizer-layout {
    flex-direction: row;
  }

  .tokenizer-input-card {
    width: 360px;
    flex-shrink: 0;
  }

  .tokenizer-textarea {
    flex: 1 1 auto;
    height: auto;
  }
}
</style>
