/**
 * 分词显示模块相关类型定义
 */

import type { TokenLang } from './tokenize.js';

export interface TokenDetail {
  surface: string;
  base: string;
  reading?: string;
  pos?: string;
  romaji?: string;
  /**
   * 该 token 自身的语言（不是整行路由语种）。
   *
   * 实时分析链路（`POST /api/tokenize`）与 `/api/line-tokens` 都会填充；
   * 元信息分词等只读日语学习面可能缺省，消费方必须用 `token.lang ?? null`。
   * 混合行（如日语行中的英文词）可以同时出现 ja / en token；句级语言看
   * `LineTokensResponse.language`。
   */
  lang?: TokenLang;
}

export interface WordDetailEntry {
  id: number;
  dictionaryId: string;
  expression: string;
  reading: string;
  definitionTags: string[];
  termTags: string[];
  rules: string[];
  score: number;
  sequence: number | null;
  glossaryHtml: string;
  /** 查询期匹配等级（越小越精确：词形一致 < 同音）。0 = 与点击词形完全一致。 */
  matchRank?: number;
}

export interface WordDetailDictionaryResult {
  dictionaryId: string;
  dictionaryTitle: string;
  priority: number;
  entries: WordDetailEntry[];
}

export interface LineTokensResponse {
  songId: string;
  time: number;
  rawText: string;
  /** 该行路由语种；学习面据此区分「ja 缺词典」与「中韩不支持学习」（ADR-0057）。 */
  language: TokenLang | null;
  rubyText?: string;
  romajiText?: string;
  translationText?: string;
  isExternalLrc?: true;
  tokens: TokenDetail[];
}

/** Editable text from one dictionary, in configured dictionary priority order. */
export interface AnkiDefinitionSource {
  dictionaryId: string;
  dictionaryTitle: string;
  draft: string;
  text: string;
}

export interface WordDetailResponse {
  term: string;
  surface?: string;
  base?: string;
  reading?: string;
  previewGlosses: string[];
  /** Included when /api/word-detail is requested for Anki. */
  ankiDefinitions?: AnkiDefinitionSource[];
  results: WordDetailDictionaryResult[];
}
