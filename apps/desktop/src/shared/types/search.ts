export interface SearchTokenHit {
  surface: string;
  base: string;
  reading?: string;
  pos?: string;
  matched: boolean;
  glosses?: string[];
}

export interface SearchHitItem {
  songId: string;
  time: number;
  rawText?: string;
  tokens: SearchTokenHit[];
}

/**
 * A self-owned playback queue entry: a flattened search hit plus the title of
 * the song it belongs to (derived from the `songId` "artist - title" format),
 * so the queue panel can render entries without touching search results.
 */
export interface QueueEntry extends SearchHitItem {
  songTitle: string;
}

export interface GroupedSearchResult {
  songId: string;
  hits: SearchHitItem[];
}

export interface QueryTokenMeta {
  surface: string;
  base: string;
  pos: string;
  reading?: string;
}

export interface SearchQueryMeta {
  originalWord: string;
  word: string;
  normalizedByWanakana: boolean;
  candidates: string[];
  tokens: QueryTokenMeta[];
}
