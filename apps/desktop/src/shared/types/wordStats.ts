export type WordStatsScope = 'library' | 'playlist';

export type WordStatsPosFilter = 'content' | 'noun' | 'verb' | 'adjective' | 'adverb' | 'all';

export interface WordStatsQuery {
  scope: WordStatsScope;
  pos: WordStatsPosFilter;
  limit?: number;
  songIds?: string[];
}

export interface WordStatsApiEntry {
  word: string;
  reading: string;
  romaji: string;
  pos: string;
  count: number;
  percentage: number;
}

export interface WordStatsApiResponse {
  entries: WordStatsApiEntry[];
  totalCount: number;
  totalWords: number;
}
