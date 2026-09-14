import { computed, ref } from 'vue';
import type { TokenDetail } from '@shared/types/tokenization.js';
import type { TokenizeApiResponse } from '@shared/types/tokenize.js';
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
        body: JSON.stringify({ text })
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

    ...popup
  };
}
