import type Database from 'better-sqlite3';
import {
  WORD_STATS_SCHEMA_VERSION,
  isRemoteSongId,
  isWordStatsLanguage,
  normalizeWordStatsInitial,
  posMatchesWordStatsFilter,
  type WordStatsLanguage,
  type WordStatsPosFilter,
  type WordStatsSort
} from '@okashi/core';
import { SearchQueryError, type WordStatEntry, type WordStatsOptions, type WordStatsResult } from './types.js';

interface WordStatsLibraryRow {
  base_form: string;
  pos: string;
  reading: string;
  song_count: number | bigint;
  token_count: number | bigint;
}

interface WordStatsBySongRow {
  song_id: string;
  base_form: string;
  pos: string;
  reading: string;
  token_count: number | bigint;
}

interface WordStatsTotalsRow {
  total_songs: number | bigint;
  total_count: number | bigint;
  total_words: number | bigint;
}

interface ResolvedWordStatsQuery {
  lang: WordStatsLanguage;
  posFilter: WordStatsPosFilter;
  sort: WordStatsSort;
  initial: string;
  singleOnly: boolean;
  songIds: string[];
  excludeRemote: boolean;
  limit: number;
  offset: number;
}

function toCount(value: number | bigint | null | undefined): number {
  const count = Number(value ?? 0);
  return Number.isFinite(count) && count > 0 ? count : 0;
}

function readWordStatsSchemaVersion(db: Database.Database): number | null {
  const table = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'word_stats_meta'").get() as
    { name?: string } | undefined;
  if (!table) {
    return null;
  }
  const row = db.prepare('SELECT schema_version FROM word_stats_meta WHERE id = 1').get() as
    { schema_version: number | bigint } | undefined;
  if (!row) {
    return null;
  }
  const version = Number(row.schema_version);
  return Number.isInteger(version) ? version : null;
}

function pickModal(counts: Map<string, number>): string {
  let modal = '';
  let modalCount = -1;
  for (const [value, valueCount] of counts) {
    if (valueCount > modalCount) {
      modal = value;
      modalCount = valueCount;
    }
  }
  return modal;
}

function compareWordStatsEntries(left: WordStatEntry, right: WordStatEntry, sort: WordStatsSort): number {
  const primary = sort === 'tokenCount' ? 'tokenCount' : 'songCount';
  const secondary = primary === 'songCount' ? 'tokenCount' : 'songCount';
  if (left[primary] !== right[primary]) {
    return right[primary] - left[primary];
  }
  if (left[secondary] !== right[secondary]) {
    return right[secondary] - left[secondary];
  }
  return left.word < right.word ? -1 : left.word > right.word ? 1 : 0;
}

function queryLibraryWordStats(db: Database.Database, query: ResolvedWordStatsQuery): WordStatsResult {
  const totals = db
    .prepare(
      `SELECT total_songs, total_count, total_words
       FROM word_stats_totals
       WHERE lang = ? AND pos_filter = ? AND initial = ?`
    )
    .get(query.lang, query.posFilter, query.initial) as WordStatsTotalsRow | undefined;
  const totalSongs = toCount(totals?.total_songs);
  const totalCount = toCount(totals?.total_count);
  const totalWords = toCount(totals?.total_words);

  const where = ['lang = ?', 'pos_filter = ?'];
  const params: Array<string | number> = [query.lang, query.posFilter];
  if (query.initial) {
    where.push('initial = ?');
    params.push(query.initial);
  }
  if (query.singleOnly) {
    where.push('token_count = 1');
  }
  const filterSql = where.join(' AND ');

  let matchedWords = totalWords;
  if (query.singleOnly) {
    const row = db.prepare(`SELECT COUNT(*) AS n FROM word_stats_library WHERE ${filterSql}`).get(...params) as {
      n: number | bigint;
    };
    matchedWords = toCount(row.n);
  }

  const orderSql =
    query.sort === 'tokenCount'
      ? 'token_count DESC, song_count DESC, base_form ASC'
      : 'song_count DESC, token_count DESC, base_form ASC';
  const paginationSql = query.limit > 0 ? ' LIMIT ? OFFSET ?' : '';
  const pageParams = query.limit > 0 ? [...params, query.limit, query.offset] : params;
  const rows = db
    .prepare(
      `SELECT base_form, pos, reading, song_count, token_count
       FROM word_stats_library
       WHERE ${filterSql}
       ORDER BY ${orderSql}${paginationSql}`
    )
    .all(...pageParams) as WordStatsLibraryRow[];

  const entries = rows.map((row): WordStatEntry => ({
    lang: query.lang,
    word: row.base_form,
    reading: row.reading,
    pos: row.pos,
    songCount: toCount(row.song_count),
    tokenCount: toCount(row.token_count)
  }));

  return {
    entries,
    totalSongs,
    totalCount,
    totalWords,
    matchedWords,
    hasMore: query.limit > 0 ? query.offset + entries.length < matchedWords : false
  };
}

function queryScopedWordStats(
  db: Database.Database,
  query: ResolvedWordStatsQuery,
  options?: { excludeRemoteLibrary?: boolean }
): WordStatsResult {
  interface ScopedWordAggregate {
    word: string;
    songIds: Set<string>;
    tokenCount: number;
    posCounts: Map<string, number>;
    readingCounts: Map<string, number>;
  }

  const byWord = new Map<string, ScopedWordAggregate>();
  const accumulateRows = (rows: WordStatsBySongRow[]): void => {
    for (const row of rows) {
      if (!posMatchesWordStatsFilter(query.lang, row.pos, query.posFilter)) {
        continue;
      }
      const tokenCount = toCount(row.token_count);
      if (tokenCount <= 0) {
        continue;
      }
      const reading = query.lang === 'en' || query.lang === 'ko' ? '' : row.reading;
      let aggregate = byWord.get(row.base_form);
      if (!aggregate) {
        aggregate = {
          word: row.base_form,
          songIds: new Set(),
          tokenCount: 0,
          posCounts: new Map(),
          readingCounts: new Map()
        };
        byWord.set(row.base_form, aggregate);
      }
      aggregate.songIds.add(row.song_id);
      aggregate.tokenCount += tokenCount;
      aggregate.posCounts.set(row.pos, (aggregate.posCounts.get(row.pos) ?? 0) + tokenCount);
      aggregate.readingCounts.set(reading, (aggregate.readingCounts.get(reading) ?? 0) + tokenCount);
    }
  };

  if (options?.excludeRemoteLibrary) {
    const rows = db
      .prepare(
        `SELECT song_id, base_form, pos, reading, token_count
         FROM word_stats_by_song
         WHERE lang = ? AND song_id NOT LIKE 'remote:%'
         ORDER BY song_id, base_form, pos, reading`
      )
      .all(query.lang) as WordStatsBySongRow[];
    accumulateRows(rows);
  } else {
    const chunkSize = 900;
    for (let index = 0; index < query.songIds.length; index += chunkSize) {
      const chunk = query.songIds.slice(index, index + chunkSize);
      const rows = db
        .prepare(
          `SELECT song_id, base_form, pos, reading, token_count
           FROM word_stats_by_song
           WHERE lang = ? AND song_id IN (${chunk.map(() => '?').join(', ')})
           ORDER BY song_id, base_form, pos, reading`
        )
        .all(query.lang, ...chunk) as WordStatsBySongRow[];
      accumulateRows(rows);
    }
  }

  const merged = [...byWord.values()]
    .map((aggregate) => {
      const reading = query.lang === 'en' || query.lang === 'ko' ? '' : pickModal(aggregate.readingCounts);
      return {
        entry: {
          lang: query.lang,
          word: aggregate.word,
          reading,
          pos: pickModal(aggregate.posCounts),
          songCount: aggregate.songIds.size,
          tokenCount: aggregate.tokenCount
        } satisfies WordStatEntry,
        initial: normalizeWordStatsInitial(query.lang, aggregate.word, reading)
      };
    })
    .filter((item) => !query.initial || item.initial === query.initial);

  const totalSongIds = new Set<string>();
  let totalCount = 0;
  for (const item of merged) {
    for (const songId of byWord.get(item.entry.word)?.songIds ?? []) {
      totalSongIds.add(songId);
    }
    totalCount += item.entry.tokenCount;
  }
  const totalWords = merged.length;
  const matchedWords = query.singleOnly ? merged.filter((item) => item.entry.tokenCount === 1).length : totalWords;
  const entries = merged
    .map((item) => item.entry)
    .filter((entry) => !query.singleOnly || entry.tokenCount === 1)
    .sort((left, right) => compareWordStatsEntries(left, right, query.sort));

  return {
    entries: query.limit > 0 ? entries.slice(query.offset, query.offset + query.limit) : entries,
    totalSongs: totalSongIds.size,
    totalCount,
    totalWords,
    matchedWords,
    hasMore: query.limit > 0 ? query.offset + Math.min(entries.length, query.limit) < matchedWords : false
  };
}

export function executeWordStats(db: Database.Database, options?: WordStatsOptions): WordStatsResult {
  if (readWordStatsSchemaVersion(db) !== WORD_STATS_SCHEMA_VERSION) {
    throw new SearchQueryError('词频统计尚未准备好，请先重建索引', 'not_ready');
  }

  const lang: WordStatsLanguage = isWordStatsLanguage(options?.lang) ? options.lang : 'ja';
  const posFilter: WordStatsPosFilter = options?.posFilter ?? 'content';
  const sort: WordStatsSort = options?.sort === 'tokenCount' ? 'tokenCount' : 'songCount';
  const initial = typeof options?.initial === 'string' ? options.initial.trim() : '';
  const singleOnly = options?.singleOnly === true;
  const excludeRemote = options?.excludeRemote === true;
  const hasExplicitSongIds = options?.songIds !== undefined;
  const rawSongIds = [...new Set((options?.songIds ?? []).map((id) => id.trim()).filter((id) => id.length > 0))];
  const songIds = excludeRemote ? rawSongIds.filter((id) => !isRemoteSongId(id)) : rawSongIds;

  if (hasExplicitSongIds && songIds.length === 0) {
    return { entries: [], totalSongs: 0, totalCount: 0, totalWords: 0, matchedWords: 0, hasMore: false };
  }

  let effectiveLimit = 500;
  if (typeof options?.limit === 'number' && Number.isFinite(options.limit)) {
    effectiveLimit = options.limit > 0 ? Math.floor(options.limit) : 0;
  }
  const offset =
    typeof options?.offset === 'number' && Number.isFinite(options.offset) && options.offset > 0
      ? Math.floor(options.offset)
      : 0;

  const query: ResolvedWordStatsQuery = {
    lang,
    posFilter,
    sort,
    initial,
    singleOnly,
    songIds,
    excludeRemote,
    limit: effectiveLimit,
    offset
  };
  if (songIds.length > 0) {
    return queryScopedWordStats(db, query);
  }
  if (excludeRemote) {
    const hasRemoteRows = Boolean(
      db.prepare("SELECT 1 FROM word_stats_by_song WHERE lang = ? AND song_id LIKE 'remote:%' LIMIT 1").get(lang)
    );
    if (hasRemoteRows) {
      return queryScopedWordStats(db, query, { excludeRemoteLibrary: true });
    }
  }
  return queryLibraryWordStats(db, query);
}
