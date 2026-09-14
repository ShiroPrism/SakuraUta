import { computed, ref } from 'vue';
import type { TokenDetail } from '@shared/types/tokenization.js';
import type { TokenizeApiResponse } from '@shared/types/tokenize.js';
import type { TokenizerDictionariesResponse } from '@shared/types/tokenizerDictionary.js';
import { isDisplayableToken } from '../utils/tokenDisplay.js';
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
   * 词典试跑（ADR-0020）：`''` = 用当前生效词典（与索引同源）；非空 = 用该词典试跑。
   * 试跑零副作用，仅影响本页展示，不改词典选择、不写库。
   */
  const previewDictionary = ref('');
  /** 当前生效的词典 id（用于文案与"是否在试跑"判断）。 */
  const effectiveDictionary = ref('');
  /** 可试跑的词典：已安装且绑定版本支持的那些。 */
  const previewOptions = ref<Array<{ id: string; label: string }>>([]);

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
   * 引擎兜底信号：若几乎所有 token 的词性都是 `unknown`，
   * 说明词典未加载（`tokenizeFallback` 兜底输出），提示用户检查词典资产。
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

  /** 是否处于试跑态（选了非当前生效词典）。 */
  const isPreviewing = computed(
    () => previewDictionary.value.length > 0 && previewDictionary.value !== effectiveDictionary.value
  );

  /** 试跑词典的展示名，用于在结果区显式标注「索引未重建」。 */
  const previewLabel = computed(
    () => previewOptions.value.find((option) => option.id === previewDictionary.value)?.label ?? previewDictionary.value
  );

  /**
   * 载入可试跑的词典：只列**已安装且绑定版本支持**的项。
   * 未下载的词典试跑必然失败，列出来只会让人点了报错。
   */
  const loadPreviewOptions = async (): Promise<void> => {
    try {
      const response = await fetch('http://localhost:3001/api/tokenizer-dictionaries');
      if (!response.ok) {
        return;
      }
      const payload = (await response.json()) as TokenizerDictionariesResponse;
      effectiveDictionary.value = payload.effective;
      previewOptions.value = payload.items
        .filter((item) => item.installed && item.available)
        .map((item) => ({ id: item.id, label: item.label }));
      // 选项变了以后，已选中的试跑词典可能已不可用（如被移除），此时退回生效词典。
      if (
        previewDictionary.value &&
        !previewOptions.value.some((option) => option.id === previewDictionary.value)
      ) {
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
      const response = await fetch('http://localhost:3001/api/tokenize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // 试跑词典（ADR-0020）：只在用户显式选了候选词典时带上；
        // 服务端会再校验一次 id，且试跑全程零副作用。
        body: JSON.stringify(
          previewDictionary.value ? { text, previewDictionary: previewDictionary.value } : { text }
        )
      });

      if (!response.ok) {
        const detail = await response
          .json()
          .then((body: { error?: string }) => body.error)
          .catch(() => undefined);
        throw new Error(detail ? `HTTP ${response.status}：${detail}` : `HTTP ${response.status}`);
      }

      const payload = (await response.json()) as TokenizeApiResponse;
      if (seq !== requestSeq) {
        return;
      }
      result.value = payload;
    } catch (err) {
      if (seq !== requestSeq) {
        return;
      }
      result.value = null;
      error.value = err instanceof Error ? err.message : '分词失败';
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
