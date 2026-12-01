/**
 * NLP 语种边界（ADR-0057 / ADR-0063 / ADR-0082）。
 *
 * 日 / 英 / 中 / 韩四语均开放完整学习面与词汇搜索：
 * - **词形学习面（Token Learning Surface）**：ja / en / zh / ko 均可显示分词、词性、词典形与词典查询；
 * - **完整学习面（Full Learning Surface）**：TTS、Anki、词频等支持 ja / en / zh / ko；
 * - **索引分词语种（Indexed NLP Language）**：ja / en / zh / ko 的 token 都可入库并服务词汇搜索。
 *
 * ⚠️ 默认路由 / 兜底 token 语言与日语假名注音是**另外两个概念**，不得继续借用
 * 「完整学习面」常量：
 * - `DEFAULT_ROUTE_LANGUAGE`：路由缺省值 / 阶段一兜底 token 的语言；
 * - `JAPANESE_READING_LANGUAGE`：假名注音、假名读音等日语专用能力。
 *
 * 这些常量是跨包唯一口径：indexer 的写入门禁、search 的匹配 / 词频口径、desktop 的
 * 读路径都读它们，不得在调用方另写字面量。
 */

/** 允许显示词形学习面（分词、词性、词典形、词典查询）的语种。 */
export const TOKEN_LEARNING_NLP_LANGUAGES = ['ja', 'en', 'zh', 'ko'] as const;

/** 允许使用完整学习能力（TTS、Anki、词频等）的语种。 */
export const FULL_LEARNING_NLP_LANGUAGES = ['ja', 'en', 'zh', 'ko'] as const;

/** 路由缺省值 / 阶段一兜底 token 的语言（不是完整学习能力）。 */
export const DEFAULT_ROUTE_LANGUAGE = 'ja' as const;

/** 日语假名读音 / 假名注音专用语言（不是完整学习能力）。 */
export const JAPANESE_READING_LANGUAGE = 'ja' as const;

/** 允许写入 `lyric_tokens` 并参与词汇搜索的语种。 */
export const INDEXED_NLP_LANGUAGES = ['ja', 'ko', 'zh', 'en'] as const;

export type TokenLearningNlpLanguage = (typeof TOKEN_LEARNING_NLP_LANGUAGES)[number];
export type FullLearningNlpLanguage = (typeof FULL_LEARNING_NLP_LANGUAGES)[number];
export type DefaultRouteLanguage = typeof DEFAULT_ROUTE_LANGUAGE;
export type JapaneseReadingLanguage = typeof JAPANESE_READING_LANGUAGE;
export type IndexedNlpLanguage = (typeof INDEXED_NLP_LANGUAGES)[number];

/** 该路由结果是否支持词形学习面。`null` / `undefined` 一律不是。 */
export function isTokenLearningNlpLanguage(lang: string | null | undefined): lang is TokenLearningNlpLanguage {
  return typeof lang === 'string' && (TOKEN_LEARNING_NLP_LANGUAGES as readonly string[]).includes(lang);
}

/** 该路由结果是否支持完整学习面。 */
export function isFullLearningNlpLanguage(lang: string | null | undefined): lang is FullLearningNlpLanguage {
  return typeof lang === 'string' && (FULL_LEARNING_NLP_LANGUAGES as readonly string[]).includes(lang);
}

/** 该路由结果是否允许写入 `lyric_tokens` 并参与词汇搜索。 */
export function isIndexedNlpLanguage(lang: string | null | undefined): lang is IndexedNlpLanguage {
  return typeof lang === 'string' && (INDEXED_NLP_LANGUAGES as readonly string[]).includes(lang);
}
