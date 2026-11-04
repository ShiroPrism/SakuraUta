import { computed, ref } from 'vue';
import type { TokenDetail } from '@shared/types/tokenization.js';
import type { TokenizeApiResponse } from '@shared/types/tokenize.js';
import type { TokenizerDictionariesResponse } from '@shared/types/tokenizerDictionary.js';
import { isDisplayableToken } from '../utils/tokenDisplay.js';
import { ApiError, apiGet, apiPost } from '../utils/apiClient.js';
import { useWordDetailPopup } from './useWordDetailPopup.js';

/** 「填入示例」的文本：覆盖假名/汉字/标点/拉丁/空行五种情形，便于一眼看出分词与路由行为。 */
const SAMPLE_TEXT = `食べる、走る。
まだ夢の中で
Hello world
金輪際`;

/** 词表的一行：token 加它在整段文本中的序号与来源行号。 */
export interface TokenTableRow {
  seq: number;
  lineIndex: number;
  token: TokenDetail;
}

interface DisplayLine {
  lineIndex: number;
  text: string;
  lang: TokenizeApiResponse['lines'][number]['lang'];
  tokens: TokenDetail[];
}

/** 供视图层声明的展示结构（`TokenizerView` 是展示型组件，状态由 App.vue 组合）。 */
export type { DisplayLine };

/** pos 全为 unknown 的占比阈值：超过就提示词典资产可能未就绪。 */
const UNKNOWN_DOMINANCE = 0.9;

/**
 * 写入剪贴板。
 *
 * 首选 async Clipboard API；但它在**文档未获焦点**时会被拒绝（窗口在后台、DevTools 抢焦点
 * 等，实测 `NotAllowedError: Document is not focused.`）。这种失败对用户是静默的，
 * 因此退回临时 textarea + `execCommand('copy')`，保证「复制」这一动作不会白点。
 */
async function writeToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return writeWithExecCommand(text);
  }
}

function writeWithExecCommand(text: string): boolean {
  try {
    const helper = document.createElement('textarea');
    helper.value = text;
    helper.setAttribute('readonly', '');
    helper.style.position = 'fixed';
    helper.style.top = '-1000px';
    helper.style.opacity = '0';
    document.body.appendChild(helper);
    helper.select();
    const copied = document.execCommand('copy');
    document.body.removeChild(helper);
    return copied;
  } catch {
    return false;
  }
}

export function useTokenizer() {
  const inputText = ref('');
  const result = ref<TokenizeApiResponse | null>(null);
  const isLoading = ref(false);
  const error = ref('');
  /** 默认关闭 = 展示引擎直出全部 token（含記号/unknown），调试页的首要职责是暴露真实输出。 */
  const hideSymbols = ref(false);
  const copyState = ref<'idle' | 'done' | 'failed'>('idle');

  /**
   * 词典选择（ADR-0020）：`''` = 用当前生效词典（与索引同源）；非空 = 用该词典解析本页。
   * 词典的语种决定整段强制路由（「词典即语种」）：日语候选词典是索引试跑，
   * 中/韩词典只切换本页解析语种。两者都零副作用，不改词典选择、不写库。
   */
  const previewDictionary = ref('');
  /** 当前生效的词典 id（用于文案与"是否在试跑"判断）。 */
  const effectiveDictionary = ref('');
  /** 可选词典：已安装且绑定版本可用的那些（日语四项 + 已装的中/韩词典）。 */
  const previewOptions = ref<Array<{ id: string; label: string; language: 'ja' | 'ko' | 'zh' }>>([]);

  const popup = useWordDetailPopup();

  // 竞态：只认最后一次请求的结果（快速连点「分析」时旧响应不得上屏）。
  let requestSeq = 0;
  let copyTimer: ReturnType<typeof setTimeout> | null = null;

  const charCount = computed(() => inputText.value.length);

  const inputLineCount = computed(() => {
    if (inputText.value === '') {
      return 0;
    }
    return inputText.value.replace(/\r\n?/g, '\n').split('\n').length;
  });

  const canSubmit = computed(() => !isLoading.value && inputText.value.trim().length > 0);

  /** 展示用行：按 `hideSymbols` 过滤 token，但**保留空行条目**（行号必须与输入对齐）。 */
  const displayLines = computed<DisplayLine[]>(() => {
    if (!result.value) {
      return [];
    }
    return result.value.lines.map((line) => ({
      lineIndex: line.lineIndex,
      text: line.text,
      lang: line.lang,
      tokens: hideSymbols.value ? line.tokens.filter(isDisplayableToken) : line.tokens
    }));
  });

  /** 词表：把所有可见 token 展平，序号连续。 */
  const tableRows = computed<TokenTableRow[]>(() => {
    const rows: TokenTableRow[] = [];
    for (const line of displayLines.value) {
      for (const token of line.tokens) {
        rows.push({ seq: rows.length + 1, lineIndex: line.lineIndex, token });
      }
    }
    return rows;
  });

  const hasResult = computed(() => result.value !== null && result.value.lines.length > 0);

  /**
   * 兜底信号：若几乎所有 token 的词性都是 `unknown`，有两种可能——
   * ① 所选词典与这段文本不服（如选中文词典解析日语行）；② 词典未加载
   * （`tokenizeFallback` 兜底输出）。判定只看 unknown 占比，两种原因由文案一并覆盖。
   */
  const dictionaryMayBeMissing = computed(() => {
    const payload = result.value;
    if (!payload || payload.tokenCount === 0) {
      return false;
    }
    let unknown = 0;
    for (const line of payload.lines) {
      for (const token of line.tokens) {
        if (token.pos === 'unknown') {
          unknown += 1;
        }
      }
    }
    return unknown / payload.tokenCount >= UNKNOWN_DOMINANCE;
  });

  /** 是否处于试跑态（选了非生效的**日语**候选词典）。zh/ko 只切语种，不算试跑。 */
  const isPreviewing = computed(() => {
    if (!previewDictionary.value || previewDictionary.value === effectiveDictionary.value) {
      return false;
    }
    // 语种判断用状态接口返回的 language，不在 renderer 另写「词典 id → 语种」规则。
    return previewOptions.value.find((option) => option.id === previewDictionary.value)?.language === 'ja';
  });

  /** 试跑词典的展示名，用于在结果区显式标注「索引未重建」。 */
  const previewLabel = computed(
    () => previewOptions.value.find((option) => option.id === previewDictionary.value)?.label ?? previewDictionary.value
  );

  /**
   * 载入可选词典：只列**已安装且绑定版本可用**的项（日语四项 + 中/韩）。
   *
   * 未下载的词典解析必然失败，列出来只会让人点了报错。日语候选词典是索引试跑
   * （提示"索引未重建"），中/韩词典只用于调试语种——同一个下拉承担两种用途。
   */
  const loadPreviewOptions = async (): Promise<void> => {
    try {
      // 调试页是开发者诊断面：显式 scope=all，才能继续看到 ko / zh 词典。
      const payload = await apiGet<TokenizerDictionariesResponse>(
        '/api/tokenizer-dictionaries?scope=all',
        '加载分词词典'
      );
      effectiveDictionary.value = payload.effective;
      previewOptions.value = payload.items
        .filter((item) => item.installed && item.available)
        .map((item) => ({ id: item.id, label: item.label, language: item.language }));
      // 选项变了以后，已选中的词典可能已不可用（如被移除），此时退回生效词典。
      if (previewDictionary.value && !previewOptions.value.some((option) => option.id === previewDictionary.value)) {
        previewDictionary.value = '';
      }
    } catch {
      // 取不到就只提供"当前词典"一项，不阻塞调试主流程。
    }
  };

  const analyze = async (): Promise<void> => {
    const text = inputText.value;
    if (text.trim().length === 0) {
      return;
    }

    const seq = ++requestSeq;
    isLoading.value = true;
    error.value = '';

    try {
      const payload = await apiPost<TokenizeApiResponse>(
        '/api/tokenize',
        '分词',
        // 词典选择只在用户显式选了非「当前词典」时带上；服务端按该词典的语种
        // 整段强制路由（日语候选词典同时是试跑），全程零副作用。
        previewDictionary.value ? { text, previewDictionary: previewDictionary.value } : { text }
      );
      if (seq !== requestSeq) {
        return;
      }
      result.value = payload;
    } catch (err) {
      if (seq !== requestSeq) {
        return;
      }
      result.value = null;
      // 收敛前非 2xx 展示 `HTTP n：服务端文案`（无文案时 `HTTP n`），逐字保留该拼接，不直接冒 ApiError.message。
      error.value =
        err instanceof ApiError
          ? err.detail
            ? `HTTP ${err.status}：${err.detail}`
            : `HTTP ${err.status}`
          : err instanceof Error
            ? err.message
            : '分词失败';
    } finally {
      if (seq === requestSeq) {
        isLoading.value = false;
      }
    }
  };

  const clearInput = (): void => {
    inputText.value = '';
    result.value = null;
    error.value = '';
    requestSeq += 1;
    popup.closeWordPopup();
  };

  const fillSample = (): void => {
    inputText.value = SAMPLE_TEXT;
  };

  const copyResultJson = async (): Promise<void> => {
    if (!result.value) {
      return;
    }

    if (copyTimer !== null) {
      clearTimeout(copyTimer);
      copyTimer = null;
    }

    const copied = await writeToClipboard(JSON.stringify(result.value, null, 2));
    copyState.value = copied ? 'done' : 'failed';

    copyTimer = setTimeout(() => {
      copyState.value = 'idle';
      copyTimer = null;
    }, 2000);
  };

  return {
    inputText,
    result,
    isLoading,
    error,
    hideSymbols,
    copyState,
    previewDictionary,
    previewOptions,
    effectiveDictionary,
    isPreviewing,
    previewLabel,

    charCount,
    inputLineCount,
    canSubmit,
    hasResult,
    displayLines,
    tableRows,
    dictionaryMayBeMissing,

    analyze,
    clearInput,
    fillSample,
    copyResultJson,
    loadPreviewOptions,

    ...popup
  };
}
