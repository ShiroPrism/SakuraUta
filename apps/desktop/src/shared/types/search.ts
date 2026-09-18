import type { MediaKind } from '@okashi/core';

export interface SearchTokenHit {
  surface: string;
  base: string;
  reading?: string;
  pos?: string;
  matched: boolean;
}

export interface SearchHitItem {
  songId: string;
  time: number;
  rawText?: string;
  /** 媒体类型（ADR-0027 §4.4）：命中行来自音频条目还是视频条目。 */
  mediaKind: MediaKind;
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
  /** 归属条目的媒体类型（组内所有命中同源，故放在组上）。 */
  mediaKind: MediaKind;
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
