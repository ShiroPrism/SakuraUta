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
   * 产生该 token 的引擎语种（路由结果）。
   *
   * 仅实时分析链路（`POST /api/tokenize`）填充；`/api/line-tokens` 读库，
   * 入库数据不带该字段，消费方必须用 `token.lang ?? null` 而不是假设存在。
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
  tokens: TokenDetail[];
}

export interface WordDetailResponse {
  term: string;
  surface?: string;
  base?: string;
  reading?: string;
  previewGlosses: string[];
  results: WordDetailDictionaryResult[];
}
