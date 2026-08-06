/**
 * 内置英语 tokenizer（无引擎依赖，ADR-0008 §4.6）。
 * Lindera 不支持英语；拉丁文本用正则切词 + lowercase。
 */

import type { Token } from "./index.js";

const RE_EN_WORD = /[A-Za-z0-9]+(?:['\u2019._-][A-Za-z0-9]+)*/g;

/**
 * 把英语/拉丁文本切成 Token：小写词形，base=surface，pos="word"；
 * 标点与符号单独成 token（pos="symbol"），保持 surface 拼接可还原原文。
 */
export function tokenizeEnglish(text: string): Token[] {
  const cleaned = text.trim();
  if (!cleaned) {
    return [];
  }

  const tokens: Token[] = [];
  let cursor = 0;
  for (const match of cleaned.matchAll(RE_EN_WORD)) {
    const index = match.index ?? 0;
    if (index > cursor) {
      const symbols = cleaned.slice(cursor, index);
      for (const symbol of symbols) {
        if (!symbol.trim()) {
          continue;
        }
        tokens.push({ surface: symbol, base: symbol, pos: "symbol", lang: "en" });
      }
    }
    const word = match[0];
    const lower = word.toLowerCase();
    tokens.push({ surface: word, base: lower, pos: "word", lang: "en" });
    cursor = index + word.length;
  }

  if (cursor < cleaned.length) {
    for (const symbol of cleaned.slice(cursor)) {
      if (!symbol.trim()) {
        continue;
      }
      tokens.push({ surface: symbol, base: symbol, pos: "symbol", lang: "en" });
    }
  }

  return tokens;
}
