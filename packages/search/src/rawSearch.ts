import type Database from 'better-sqlite3';
import { classifyStoredLyricLines, type MediaKind, type RawMatchRange } from '@okashi/core';
import { groupBySong, parseGroupCursor, resolveSearchPageTarget, takeGroupPage } from './pagination.js';
import type { SearchHit, SearchPageOptions, SearchPageResult, SearchRawOptions } from './types.js';

interface RawTextRow {
  id: number;
  songId: string;
  time: number;
  rawText: string;
  media_kind: string | null;
}

/**
 * SQLite `lower()` 只折叠 ASCII；用同一形状在 JS 侧算范围，保证偏移与 SQL 命中一致，
 * 且不改变字符串长度（`İ` 等 Unicode 大小写转换可能改变长度，不能直接用 toLowerCase）。
 */
function asciiLower(value: string): string {
  return value.replace(/[A-Z]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 32));
}

/** 返回全部非重叠出现位置；偏移是 JS UTF-16 code unit，可直接用于 renderer slice。 */
function buildRawMatches(text: string, query: string): RawMatchRange[] {
  const haystack = asciiLower(text);
  const needle = asciiLower(query);
  if (!needle) {
    return [];
  }

  const matches: RawMatchRange[] = [];
  let from = 0;
  while (from <= haystack.length - needle.length) {
    const start = haystack.indexOf(needle, from);
    if (start < 0) {
      break;
    }
    matches.push({ start, end: start + needle.length });
    from = start + Math.max(1, needle.length);
  }
  return matches;
}

function loadRawTextRows(
  db: Database.Database,
  needle: string,
  mediaKind?: MediaKind,
  excludeRemote?: boolean
): RawTextRow[] {
  const mediaKindCteFilter = mediaKind ? 'AND media_kind = ?' : '';
  const mediaKindOuterFilter = mediaKind ? 'AND sl.media_kind = ?' : '';
  const remoteCteFilter = excludeRemote ? "AND song_id NOT LIKE 'remote:%'" : '';
  const remoteOuterFilter = excludeRemote ? "AND sl.song_id NOT LIKE 'remote:%'" : '';
  const params: string[] = [needle];
  if (mediaKind) {
    params.push(mediaKind, mediaKind);
  }
  // 一次查询完成「命中行 + 同时间戳组兄弟行」：
  // - matched_groups 只保留命中时间戳，避免按整首歌读取；
  // - ±0.001s 让 (song_id, timestamp) 索引可用，并覆盖毫秒四舍五入的边界；
  // - 最终正文 / 译文仍由 core 的 classifyStoredLyricLines() 判定，不在 SQL 复制规则。
  const rows = db
    .prepare(
      `
        WITH matched_groups AS (
          SELECT DISTINCT song_id, timestamp
          FROM song_lyrics
          WHERE instr(lower(original_text), lower(?)) > 0
            ${mediaKindCteFilter}
            ${remoteCteFilter}
        )
        SELECT
          sl.id,
          sl.song_id AS songId,
          sl.timestamp AS time,
          sl.original_text AS rawText,
          sl.media_kind AS media_kind
        FROM song_lyrics sl
        JOIN matched_groups m
          ON m.song_id = sl.song_id
         AND sl.timestamp >= m.timestamp - 0.001
         AND sl.timestamp <= m.timestamp + 0.001
        WHERE 1 = 1
          ${mediaKindOuterFilter}
          ${remoteOuterFilter}
        ORDER BY sl.song_id, sl.timestamp, sl.id
      `
    )
    .all(...params) as RawTextRow[];

  if (rows.length === 0) {
    return [];
  }

  const textRows = classifyStoredLyricLines(rows).text;
  const needleLower = asciiLower(needle);
  return textRows.filter((row) => asciiLower(row.rawText).includes(needleLower));
}

export function executeRawSearch(
  db: Database.Database,
  needle: string,
  options: SearchRawOptions | undefined,
  limit?: number
): SearchHit[] {
  const textRows = loadRawTextRows(db, needle, options?.mediaKind, options?.excludeRemote);
  const hits: SearchHit[] = textRows.map((row) => ({
    songId: row.songId,
    time: Number(row.time),
    rawText: row.rawText,
    mediaKind: row.media_kind === 'video' ? 'video' : 'audio',
    tokens: [],
    matches: buildRawMatches(row.rawText, needle)
  }));

  return limit ? hits.slice(0, limit) : hits;
}

export function executeRawSearchPage(
  db: Database.Database,
  needle: string,
  options: SearchPageOptions | undefined
): SearchPageResult {
  const textRows = loadRawTextRows(db, needle, options?.mediaKind, options?.excludeRemote);
  const groups = groupBySong(textRows, (row) => row.songId);
  const startGroup = parseGroupCursor(options?.cursor, groups.length);
  const targetHits = resolveSearchPageTarget(options?.targetHits);
  const { endGroup, selectedSongIds } = takeGroupPage(groups, startGroup, targetHits);
  const pageRows = selectedSongIds.size === 0 ? [] : textRows.filter((row) => selectedSongIds.has(row.songId));
  const hits: SearchHit[] = pageRows.map((row) => ({
    songId: row.songId,
    time: Number(row.time),
    rawText: row.rawText,
    mediaKind: row.media_kind === 'video' ? 'video' : 'audio',
    tokens: [],
    matches: buildRawMatches(row.rawText, needle)
  }));

  return {
    hits,
    totalHits: textRows.length,
    totalGroups: groups.length,
    nextCursor: endGroup < groups.length ? String(endGroup) : null,
    hasMore: endGroup < groups.length
  };
}
