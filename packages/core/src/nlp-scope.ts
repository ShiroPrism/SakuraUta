/**
 * 官方 NLP 语种（ADR-0054）。
 *
 * 语种路由仍识别 ja/ko/zh/en，但**官方只对日语执行形态素分析、token 入库与词汇搜索**。
 * 该常量是跨包唯一口径：indexer 的写入门禁、search 的词汇过滤、desktop 的展示都读它，
 * 不得在调用方另写 `'ja'` 字面量。
 */
export const OFFICIAL_NLP_LANGUAGE = 'ja' as const;

export type OfficialNlpLanguage = typeof OFFICIAL_NLP_LANGUAGE;

/** 该路由结果是否属于官方 NLP 语种。`null` / `undefined` 一律不是。 */
export function isOfficialNlpLanguage(lang: string | null | undefined): lang is OfficialNlpLanguage {
  return lang === OFFICIAL_NLP_LANGUAGE;
}
