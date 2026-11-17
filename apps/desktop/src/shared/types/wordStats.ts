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
  limit?: number;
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
  /** @deprecated 兼容旧调用方；renderer 只读 `tokenCount`。 */
  count: number;
  percentage: number;
}

export interface WordStatsApiResponse {
  entries: WordStatsApiEntry[];
  totalSongs: number;
  totalCount: number;
  totalWords: number;
  hasMore: boolean;
}
