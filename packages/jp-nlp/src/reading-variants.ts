/**
 * 查询候选读音扩展（跨形搜索：可愛い ↔ かわいい ↔ カワイイ）。
 *
 * 原理：base_form 精确匹配只覆盖同形词。查询 token 的 reading（平假名）
 * 及其片假名形作为附加候选，配合 lyric_tokens.reading 列匹配，即可命中
 * 「汉字形 ↔ 假名形 ↔ 片假名形」的同一单词。与 ADR-0009 汉字变体扩展
 * 同属查询侧候选构造，绝不作用于索引侧。
 */

import type { Token } from './index.js';

const HIRAGANA_START = 0x3041;
const HIRAGANA_END = 0x3096;
const KATAKANA_START = 0x30a1;
const KATAKANA_END = 0x30f6;
/** 平假名/片假名/长音符构成的纯假名串（混入汉字的串不做脚本转换，如 可愛い→可愛イ 无意义）。 */
const RE_PURE_KANA = /^[\u3041-\u3096\u30a1-\u30f6\u30fc]+$/u;

export function hiraganaToKatakana(text: string): string {
  return [...text]
    .map((char) => {
      const code = char.charCodeAt(0);
      if (code >= HIRAGANA_START && code <= HIRAGANA_END) {
        return String.fromCharCode(code + 0x60);
      }
      return char;
    })
    .join('');
}

export function katakanaToHiragana(text: string): string {
  return [...text]
    .map((char) => {
      const code = char.charCodeAt(0);
      if (code >= KATAKANA_START && code <= KATAKANA_END) {
        return String.fromCharCode(code - 0x60);
      }
      return char;
    })
    .join('');
}

/**
 * 生成纯假名串的另一脚本形（不含原串自身）。
 * 非纯假名输入（含汉字/拉丁等）返回空数组。
 */
export function expandKanaVariants(term: string): string[] {
  const cleaned = term.trim();
  if (!cleaned || !RE_PURE_KANA.test(cleaned)) {
    return [];
  }
  const converted =
    [...cleaned][0].charCodeAt(0) >= KATAKANA_START
      ? katakanaToHiragana(cleaned)
      : hiraganaToKatakana(cleaned);
  return converted !== cleaned ? [converted] : [];
}

/**
 * 从查询分析 tokens 提取读音候选（ja token 的 reading + 假名脚本变体）。
 * 仅日语：zh token 的 reading 为拼音、ko 为谚文，不属于日语跨形召回范围。
 */
export function expandReadingCandidates(tokens: Array<Token | { reading?: string; lang?: string }>): string[] {
  const variants: string[] = [];
  const seen = new Set<string>();
  for (const token of tokens) {
    if (token.lang && token.lang !== 'ja') {
      continue;
    }
    const reading = token.reading?.trim();
    if (!reading) {
      continue;
    }
    for (const variant of [reading, ...expandKanaVariants(reading)]) {
      if (!seen.has(variant)) {
        seen.add(variant);
        variants.push(variant);
      }
    }
  }
  return variants;
}
