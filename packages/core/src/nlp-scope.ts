/**
 * NLP 语种边界（ADR-0057，修订 ADR-0054）。
 *
 * 语种路由仍识别 ja/ko/zh/en，但两条链路的能力边界不同：
 * - **学习分词（Learning NLP）**：只有 ja 提供分词学习、注音、释义、制卡、词频等学习面；
 * - **索引分词（Indexed NLP）**：ja/ko/zh 的 token 都可入库，服务词汇搜索。
 *
 * 该常量是跨包唯一口径：indexer 的写入门禁、search 的匹配 / 词频口径、desktop 的
 * 学习读路径都读它，不得在调用方另写 `'ja'` / `['ja','ko','zh']` 字面量。
 */

export const LEARNING_NLP_LANGUAGE = 'ja' as const;

/** 允许写入 `lyric_tokens` 并参与词汇搜索的语种。 */
export const INDEXED_NLP_LANGUAGES = ['ja', 'ko', 'zh'] as const;

export type LearningNlpLanguage = typeof LEARNING_NLP_LANGUAGE;
export type IndexedNlpLanguage = (typeof INDEXED_NLP_LANGUAGES)[number];

/** 该路由结果是否属于学习分词语种。`null` / `undefined` 一律不是。 */
export function isLearningNlpLanguage(lang: string | null | undefined): lang is LearningNlpLanguage {
  return lang === LEARNING_NLP_LANGUAGE;
}

/** 该路由结果是否允许写入 `lyric_tokens` 并参与词汇搜索。 */
export function isIndexedNlpLanguage(lang: string | null | undefined): lang is IndexedNlpLanguage {
  return typeof lang === 'string' && (INDEXED_NLP_LANGUAGES as readonly string[]).includes(lang);
}
