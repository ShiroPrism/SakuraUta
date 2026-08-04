/**
 * Japanese search input normalization.
 *
 * Extracted from apps/desktop/src/services/searchEngine.ts.
 * Uses wanakana for IME-style input conversion (romaji → kana).
 */

import { isJapanese, toHiragana as wanakanaToHiragana, toKana } from "wanakana";

export interface NormalizedJapaneseInput {
  /** The original user input, trimmed */
  originalWord: string;
  /** Normalized form: romaji is converted to kana, Japanese left as-is */
  normalizedWord: string;
  /** Hiragana version of the normalized word */
  hiraganaWord: string;
  /** Whether wanakana normalization changed the input */
  normalizedByWanakana: boolean;
}

/**
 * Normalize a search word for Japanese text search.
 *
 * - If input is romaji (non-Japanese), convert to kana using IME mode.
 * - If input is already Japanese, keep as-is.
 * - Always produce a hiragana version for dictionary matching.
 */
export function normalizeJapaneseInput(word: string): NormalizedJapaneseInput {
  const originalWord = word.trim();
  if (!originalWord) {
    return {
      originalWord: "",
      normalizedWord: "",
      hiraganaWord: "",
      normalizedByWanakana: false,
    };
  }

  const normalizedWord = isJapanese(originalWord)
    ? originalWord
    : toKana(originalWord, { IMEMode: true });

  return {
    originalWord,
    normalizedWord,
    hiraganaWord: wanakanaToHiragana(normalizedWord),
    normalizedByWanakana: normalizedWord !== originalWord,
  };
}
