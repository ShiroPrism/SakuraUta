/** 英语屈折 lemma 候选（ADR-0063）：node-lemmatizer 是唯一候选源。 */

import { createRequire } from 'node:module';
import { ENGLISH_CLITIC_BASES, lemmaPosForUniversalPos, type EnglishLemmaPos } from './english-pos.js';

interface NodeLemmatizer {
  only_lemmas(word: string, pos: EnglishLemmaPos): string[];
  wordlists?: Record<string, Record<string, string>>;
  exceptions?: Record<string, Record<string, string>>;
}

// node-lemmatizer 是未带类型声明的 CJS 包；本地接口只描述实际使用的 API，
// 不再向仓库注入全局 ambient module 声明，避免跨包 paths 解析差异。
const require = createRequire(import.meta.url);
const lemmatizer = require('node-lemmatizer') as NodeLemmatizer;

const LEMMA_POS_ORDER: readonly EnglishLemmaPos[] = ['noun', 'verb', 'adj', 'adv'];

/**
 * 该词是否在 node-lemmatizer 的英语 WordNet 词表 / 不规则表里。
 *
 * 这是“像不像英语”的唯一词表判据：`love / build / you` 等已知词保留原文；
 * `taberu / kawaii` 等不在英语词表里的拉丁串仍按日语 romaji 处理。
 */
export function isKnownEnglishWord(surface: string): boolean {
  const normalized = surface.trim().toLowerCase();
  if (!normalized || !/[a-z]/i.test(normalized)) {
    return false;
  }
  return LEMMA_POS_ORDER.some((pos) =>
    Boolean(lemmatizer.wordlists?.[pos]?.[normalized] || lemmatizer.exceptions?.[pos]?.[normalized])
  );
}

function safeOnlyLemmas(word: string, pos: EnglishLemmaPos): string[] {
  try {
    return lemmatizer
      .only_lemmas(word, pos)
      .map((lemma) => lemma.trim().toLowerCase())
      .filter(Boolean);
  } catch {
    return [];
  }
}

/** 某一词性下的全部候选；自身词形可能排在首位，调用方按上下文取用。 */
export function englishLemmaCandidatesForPos(surface: string, pos: EnglishLemmaPos): string[] {
  const normalized = surface.trim().toLowerCase();
  if (!normalized) {
    return [];
  }
  return [...new Set([normalized, ...safeOnlyLemmas(normalized, pos)])];
}

/**
 * 查询侧词性无关候选：保留 surface 与所有常见词性的 lemma。
 *
 * 这是查询展开，不是入库 lemma 的选择；歧义形（rose / saw）必须同时保留两条路径。
 */
export function collectEnglishLemmaCandidates(surface: string, pos?: string): string[] {
  const normalized = surface.trim().toLowerCase();
  if (!normalized) {
    return [];
  }

  const clitic = ENGLISH_CLITIC_BASES[normalized];
  const preferredPos = pos ? lemmaPosForUniversalPos(pos) : null;
  const orderedPos = preferredPos
    ? [preferredPos, ...LEMMA_POS_ORDER.filter((candidate) => candidate !== preferredPos)]
    : LEMMA_POS_ORDER;

  const candidates = [normalized];
  for (const lemmaPos of orderedPos) {
    candidates.push(...safeOnlyLemmas(normalized, lemmaPos));
  }
  if (clitic) {
    candidates.push(clitic);
  }
  return [...new Set(candidates.filter(Boolean))];
}

export function firstNonSelfLemma(candidates: readonly string[], surface: string): string | null {
  const self = surface.trim().toLowerCase();
  return candidates.find((candidate) => candidate !== self) ?? null;
}
