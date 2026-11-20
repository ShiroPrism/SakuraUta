import type { WordStatsLanguage } from '@okashi/core';

export type { WordStatsLanguage } from '@okashi/core';

export type WordStatsScope = 'library' | 'playlist' | 'media';

export type WordStatsPosFilter = 'content' | 'noun' | 'verb' | 'adjective' | 'adverb' | 'all';

export type WordStatsSort = 'songCount' | 'tokenCount';

export interface WordStatsQuery {
  /** 统计语言；缺省 ja。 */
  lang?: WordStatsLanguage;
  scope: WordStatsScope;
  pos: WordStatsPosFilter;
  sort?: WordStatsSort;
  /** 首字筛选；缺省表示全部。日语为基本假名或 other，英语为 A-Z。 */
  initial?: string;
  /** 只保留 tokenCount = 1 的词。 */
  singleOnly?: boolean;
  limit?: number;
  offset?: number;
  songIds?: string[];
  /** 仅 `scope=media`：服务端校验为单个 song_id，不接受任意集合。 */
  songId?: string;
}

export interface WordStatsApiEntry {
  lang: WordStatsLanguage;
  word: string;
  reading: string;
  romaji: string;
  pos: string;
  songCount: number;
  tokenCount: number;
  percentage: number;
}

export interface WordStatsApiResponse {
  entries: WordStatsApiEntry[];
  totalSongs: number;
  totalCount: number;
  totalWords: number;
  /** 应用完全部筛选（含 singleOnly）后的词数。 */
  matchedWords: number;
  hasMore: boolean;
}
