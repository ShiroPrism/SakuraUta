import type { SearchPageResult } from './types.js';

export const DEFAULT_SEARCH_PAGE_HITS = 200;
export const MAX_SEARCH_PAGE_HITS = 2000;

export interface SongGroup<T> {
  songId: string;
  items: T[];
}

export function resolveSearchPageTarget(value?: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_SEARCH_PAGE_HITS;
  }
  return Math.min(MAX_SEARCH_PAGE_HITS, Math.max(1, Math.floor(value)));
}

export function parseGroupCursor(cursor: string | null | undefined, groupCount: number): number {
  if (cursor === null || cursor === undefined || cursor === '') {
    return 0;
  }
  const parsed = Number.parseInt(cursor, 10);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return 0;
  }
  return Math.min(Math.floor(parsed), groupCount);
}

export function groupBySong<T>(items: readonly T[], getSongId: (item: T) => string): SongGroup<T>[] {
  const groups: SongGroup<T>[] = [];
  const bySong = new Map<string, SongGroup<T>>();
  for (const item of items) {
    const songId = getSongId(item);
    let group = bySong.get(songId);
    if (!group) {
      group = { songId, items: [] };
      bySong.set(songId, group);
      groups.push(group);
    }
    group.items.push(item);
  }
  return groups;
}

export function takeGroupPage<T>(
  groups: readonly SongGroup<T>[],
  startGroup: number,
  targetHits: number
): { endGroup: number; selectedSongIds: Set<string> } {
  let endGroup = Math.min(Math.max(0, Math.floor(startGroup)), groups.length);
  if (endGroup >= groups.length) {
    return { endGroup: groups.length, selectedSongIds: new Set() };
  }

  let hitCount = 0;
  const selectedSongIds = new Set<string>();
  do {
    const group = groups[endGroup];
    selectedSongIds.add(group.songId);
    hitCount += group.items.length;
    endGroup += 1;
  } while (endGroup < groups.length && hitCount < targetHits);

  return { endGroup, selectedSongIds };
}

export function emptySearchPage(): SearchPageResult {
  return { hits: [], totalHits: 0, totalGroups: 0, nextCursor: null, hasMore: false };
}
