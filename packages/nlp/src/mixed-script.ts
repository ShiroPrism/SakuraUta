/**
 * 混合脚本分段（token 级混合语种，ADR-0008 / 本任务设计）。
 *
 * `Token.lang` 表示**词元自身语言**，不再复用行路由语种。非英语行里连续的
 * 纯拉丁段交给英语分析器，其余文本仍交给该行原语种的分析器；分段只按纯拉丁
 * 段切分，不复制歌词文字判定（标点/空白仍走原有 `isLyricToken` 过滤）。
 *
 * 分段保持原文顺序：把各段文本按出现顺序拼回去仍是原行。
 */

import type { LanguageCode } from './language.js';

export type MixedScriptSegment =
  { kind: 'source-language'; text: string } | { kind: 'latin'; text: string } | { kind: 'neutral'; text: string };

const LATIN_LETTER = /\p{Script=Latin}/u;
const NUMBER = /\p{N}/u;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

function isAsciiPrintable(char: string): boolean {
  const code = char.charCodeAt(0);
  return code >= 0x20 && code <= 0x7e;
}

function isLatinWordChar(char: string): boolean {
  return LATIN_LETTER.test(char) || NUMBER.test(char);
}

function isLatinPhraseChar(char: string): boolean {
  return isAsciiPrintable(char) || char === '’' || LATIN_LETTER.test(char);
}

/**
 * 找出可交给英语分析器的拉丁短语区间。
 *
 * 连续拉丁文本（含词内 `'` / `’`、空格与 ASCII 标点）视为一个短语，这样
 * `I am a venus` 仍以完整上下文进入 wink；遇到汉字/假名/谚文/全角标点立即断开。
 * 只含数字的区间不视为拉丁段（保持原语种的数词口径）。
 */
function findLatinPhrases(text: string): Array<{ start: number; end: number }> {
  const phrases: Array<{ start: number; end: number }> = [];
  let index = 0;

  while (index < text.length) {
    const char = text[index];
    if (!isLatinWordChar(char)) {
      index += 1;
      continue;
    }

    let end = index;
    let lastWordEnd = index;
    while (end < text.length) {
      const current = text[end];
      if (!isLatinPhraseChar(current)) {
        break;
      }
      if (isLatinWordChar(current)) {
        lastWordEnd = end + 1;
      }
      end += 1;
    }

    if (LATIN_LETTER.test(text.slice(index, end))) {
      // 只裁掉尾随空白；尾随 ASCII 标点仍归拉丁段，保留英语分析器的 PUNCT 结果。
      let phraseEnd = end;
      while (phraseEnd > lastWordEnd && /\s/u.test(text[phraseEnd - 1])) {
        phraseEnd -= 1;
      }
      phrases.push({ start: index, end: phraseEnd });
    }

    index = end > index ? end : index + 1;
  }

  return phrases;
}

/**
 * 按脚本把一行切成源语言 / 拉丁 / 中性段。
 *
 * - `route === 'en'` 或无法路由：整行作为源语言段，由调用方保持现有英语路径；
 * - 非英语路由：纯拉丁短语归 `latin`，其余归 `source-language`；
 *   只含空白/标点的间隙归 `neutral`（不产生 token）。
 */
export function segmentMixedScript(text: string, route: LanguageCode | null): MixedScriptSegment[] {
  if (!text || route === null || route === 'en') {
    return [{ kind: 'source-language', text }];
  }

  const phrases = findLatinPhrases(text);
  if (phrases.length === 0) {
    return [{ kind: 'source-language', text }];
  }

  const segments: MixedScriptSegment[] = [];
  let cursor = 0;

  const pushGap = (gap: string): void => {
    if (!gap) {
      return;
    }
    segments.push({
      kind: LETTER_OR_DIGIT.test(gap) ? 'source-language' : 'neutral',
      text: gap
    });
  };

  for (const phrase of phrases) {
    if (phrase.start > cursor) {
      pushGap(text.slice(cursor, phrase.start));
    }
    segments.push({ kind: 'latin', text: text.slice(phrase.start, phrase.end) });
    cursor = phrase.end;
  }
  if (cursor < text.length) {
    pushGap(text.slice(cursor));
  }

  return segments;
}
