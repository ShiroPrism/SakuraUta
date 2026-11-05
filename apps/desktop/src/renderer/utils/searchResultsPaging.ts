import type { GroupedSearchResult, SearchHitItem } from '@shared/types/search.js';

/**
 * 搜索结果分页后的追加工具。
 *
 * 后端按歌组切页，正常情况下 incoming 与 existing 的 songId 不相交；
 * 这里仍按 songId 合并、按 `songId + time` 去重，作为版本漂移 / 重试的防御性兜底。
 * 组位置保持首次出现顺序，新命中追加到已有组尾部。
 */

export function countSearchHits(results: readonly GroupedSearchResult[]): number {
  let total = 0;
  for (const group of results) {
    total += group.hits.length;
  }
  return total;
}

const hitKey = (hit: SearchHitItem): string => `${hit.songId}\u0000${hit.time}`;

export function appendResultGroups(
  existing: readonly GroupedSearchResult[],
  incoming: readonly GroupedSearchResult[]
): GroupedSearchResult[] {
  const next = existing.map((group) => ({ ...group, hits: [...group.hits] }));
  if (incoming.length === 0) {
    return next;
  }

  const bySong = new Map(next.map((group) => [group.songId, group]));
  for (const incomingGroup of incoming) {
    const target = bySong.get(incomingGroup.songId);
    if (!target) {
      const copy = { ...incomingGroup, hits: [...incomingGroup.hits] };
      next.push(copy);
      bySong.set(copy.songId, copy);
      continue;
    }

    if (!target.displayTitle && incomingGroup.displayTitle) {
      target.displayTitle = incomingGroup.displayTitle;
    }
    if (!target.displayArtist && incomingGroup.displayArtist) {
      target.displayArtist = incomingGroup.displayArtist;
    }

    const seen = new Set(target.hits.map(hitKey));
    for (const hit of incomingGroup.hits) {
      const key = hitKey(hit);
      if (seen.has(key)) {
        continue;
      }
      target.hits.push(hit);
      seen.add(key);
    }
  }

  return next;
}
