/**
 * 词频统计用例（ADR-0038 决策 4：用例层承载业务规则与响应形状）。
 *
 * 为什么这件事需要一个家：`word-stats` 的白名单与 entries 整形此前在
 * `handlers/queryHandlers.ts` 与 `services/searchRuntime.ts` **各写一份**
 * （审计 A-05），IPC 通道删除后只保留一处 —— 否则下一次改口径仍会分叉。
 */
import { toRomajiFromKana } from '@okashi/nlp';
import type { WordStatsPosFilter, WordStatsResult, WordStatsSort } from '@okashi/search';
import type { WordStatsApiEntry, WordStatsApiResponse, WordStatsLanguage } from '@shared/types/wordStats.js';

/** 合法词性筛选（非法值按 `content` 兜底，与既有行为一致）。 */
export const WORD_STATS_POS_FILTERS: ReadonlySet<string> = new Set<string>([
  'content',
  'noun',
  'verb',
  'adjective',
  'adverb',
  'all'
]);

export const WORD_STATS_SORTS: ReadonlySet<string> = new Set<string>(['songCount', 'tokenCount']);
export const WORD_STATS_LANGUAGES: ReadonlySet<string> = new Set<string>(['ja', 'en']);

/** `?pos=` 查询参数 → 词性筛选（非法/缺省回落 `content`）。 */
export function resolveWordStatsPosFilter(posParam: string | null): WordStatsPosFilter {
  return (posParam && WORD_STATS_POS_FILTERS.has(posParam) ? posParam : 'content') as WordStatsPosFilter;
}

/** `?sort=` 查询参数 → 排序（非法/缺省按范围回落：media 按次数，其余按歌曲数）。 */
export function resolveWordStatsSort(sortParam: string | null, scope: string): WordStatsSort {
  if (sortParam && WORD_STATS_SORTS.has(sortParam)) {
    return sortParam as WordStatsSort;
  }
  return scope === 'media' ? 'tokenCount' : 'songCount';
}

/** `?lang=` 查询参数 → 统计语言（非法/缺省回落 ja）。 */
export function resolveWordStatsLang(langParam: string | null): WordStatsLanguage {
  return langParam && WORD_STATS_LANGUAGES.has(langParam) ? (langParam as WordStatsLanguage) : 'ja';
}

/** 统计结果 → API 形状（罗马音与占比在这里算，renderer 只呈现）。 */
export function toWordStatsApiResponse(result: WordStatsResult): WordStatsApiResponse {
  const entries: WordStatsApiEntry[] = result.entries.map((entry) => ({
    lang: entry.lang,
    word: entry.word,
    reading: entry.reading,
    romaji: entry.lang === 'ja' && entry.reading ? toRomajiFromKana(entry.reading) : '',
    pos: entry.pos,
    songCount: entry.songCount,
    tokenCount: entry.tokenCount,
    count: entry.tokenCount,
    percentage: result.totalCount > 0 ? entry.tokenCount / result.totalCount : 0
  }));

  return {
    entries,
    totalSongs: result.totalSongs,
    totalCount: result.totalCount,
    totalWords: result.totalWords,
    hasMore: result.hasMore
  };
}
