/**
 * 中文数字声调拼音格式化（ADR-0082）。
 *
 * Lindera 的 Jieba 与 CC-CEDICT 词典输出的 `pinyin` 字段均为数字声调形式
 * （如 `wo3`、`cheng2 shi4`、`Leng3`、`nu:3`、`de5`、`*`）。
 * 本模块将其归一化为标准带声调符号的小写拼音，用于学习展示、注音与 Anki。
 */

const TONE_MARKS: Readonly<Record<string, readonly [string, string, string, string]>> = {
  a: ['ā', 'á', 'ǎ', 'à'],
  o: ['ō', 'ó', 'ǒ', 'ò'],
  e: ['ē', 'é', 'ě', 'è'],
  i: ['ī', 'í', 'ǐ', 'ì'],
  u: ['ū', 'ú', 'ǔ', 'ù'],
  ü: ['ǖ', 'ǘ', 'ǚ', 'ǜ']
};

function applyToneMark(syllable: string, tone: number): string {
  if (tone < 1 || tone > 4) {
    return syllable;
  }
  const toneIndex = tone - 1;

  // 标准标调顺序：a > o/e > iu(标u)/ui(标i) > i/u/ü
  let targetIndex = syllable.indexOf('a');
  if (targetIndex < 0) {
    targetIndex = syllable.indexOf('o');
  }
  if (targetIndex < 0) {
    targetIndex = syllable.indexOf('e');
  }
  if (targetIndex < 0) {
    const iu = syllable.indexOf('iu');
    const ui = syllable.indexOf('ui');
    if (iu >= 0) {
      targetIndex = iu + 1;
    } else if (ui >= 0) {
      targetIndex = ui + 1;
    }
  }
  if (targetIndex < 0) {
    for (let i = 0; i < syllable.length; i += 1) {
      if (Object.hasOwn(TONE_MARKS, syllable[i])) {
        targetIndex = i;
        break;
      }
    }
  }

  if (targetIndex < 0) {
    return syllable;
  }
  const vowel = syllable[targetIndex];
  const marks = TONE_MARKS[vowel];
  if (!marks) {
    return syllable;
  }
  return `${syllable.slice(0, targetIndex)}${marks[toneIndex]}${syllable.slice(targetIndex + 1)}`;
}

function formatSingleSyllable(rawSyllable: string): string {
  const normalized = rawSyllable.trim().toLowerCase().replaceAll('u:', 'ü').replaceAll('v', 'ü');
  const match = normalized.match(/^([a-zü]+)([1-5])$/);
  if (!match) {
    return normalized;
  }
  const [, body, toneText] = match;
  const tone = Number.parseInt(toneText, 10);
  return tone === 5 ? body : applyToneMark(body, tone);
}

/**
 * 将词典原始数字声调拼音串转为带声调符号拼音。
 * 无效或 `*` 占位返回 `undefined`。
 */
export function formatToneNumberPinyin(raw: string | null | undefined): string | undefined {
  const cleaned = raw?.trim();
  if (!cleaned || cleaned === '*') {
    return undefined;
  }
  const parts = cleaned
    .split(/\s+/)
    .map((part) => formatSingleSyllable(part))
    .filter((part) => part.length > 0 && part !== '*');
  return parts.length > 0 ? parts.join(' ') : undefined;
}
