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
