/**
 * 分词显示模块相关类型定义
 */

export interface TokenDetail {
  surface: string;
  base: string;
  reading?: string;
  pos?: string;
  romaji?: string;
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
