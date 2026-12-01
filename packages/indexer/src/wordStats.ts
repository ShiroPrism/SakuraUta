import Database from 'better-sqlite3';
import {
  WORD_STATS_LANGUAGES,
  WORD_STATS_SCHEMA_VERSION,
  isLyricToken,
  isWordStatsLanguage,
  isWordStatsWordForLanguage,
  normalizeWordStatsInitial,
  posMatchesWordStatsFilter,
  type WordStatsLanguage,
  type WordStatsPosFilter
} from '@okashi/core';
import { withIndexWriteLock } from './writeLock.js';

export { WORD_STATS_SCHEMA_VERSION };

export interface WordStatsBuildSummary {
  schemaVersion: number;
  builtAt: number;
  sourceTokenRows: number;
}

const WORD_STATS_POS_FILTERS = ['content', 'noun', 'verb', 'adjective', 'adverb', 'all'] as const;

/** 建词频统计派生表；写路径与 WebDAV 删除等短写共用，避免 DDL 第二份。 */
export function ensureWordStatsSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS word_stats_by_song (
      song_id TEXT NOT NULL,
      lang TEXT NOT NULL,
      base_form TEXT NOT NULL,
      pos TEXT NOT NULL,
      reading TEXT NOT NULL,
      reading_initial TEXT NOT NULL,
      token_count INTEGER NOT NULL,
      PRIMARY KEY (song_id, lang, base_form, pos, reading)
    );
  `);
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_word_stats_by_song_song
    ON word_stats_by_song(song_id, lang);
  `);
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_word_stats_by_song_word
    ON word_stats_by_song(lang, base_form);
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS word_stats_library (
      lang TEXT NOT NULL,
      pos_filter TEXT NOT NULL,
      base_form TEXT NOT NULL,
      pos TEXT NOT NULL,
      reading TEXT NOT NULL,
      initial TEXT NOT NULL,
      song_count INTEGER NOT NULL,
      token_count INTEGER NOT NULL,
      PRIMARY KEY (lang, pos_filter, base_form)
    );
  `);
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_word_stats_library_sort_song
    ON word_stats_library(lang, pos_filter, initial, song_count DESC, token_count DESC, base_form);
  `);
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_word_stats_library_sort_token
    ON word_stats_library(lang, pos_filter, initial, token_count DESC, song_count DESC, base_form);
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS word_stats_totals (
      lang TEXT NOT NULL,
      pos_filter TEXT NOT NULL,
      initial TEXT NOT NULL,
      total_songs INTEGER NOT NULL,
      total_count INTEGER NOT NULL,
      total_words INTEGER NOT NULL,
      PRIMARY KEY (lang, pos_filter, initial)
    );
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS word_stats_meta (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      schema_version INTEGER NOT NULL,
      built_at INTEGER NOT NULL,
      source_token_rows INTEGER NOT NULL
    );
  `);
}

interface SourceRow {
  song_id: string;
  lang: string;
  base_form: string;
  pos: string;
  reading: string;
  token_count: number | bigint;
}

interface SongIdRow {
  song_id: string;
}

interface WordAggregate {
  lang: WordStatsLanguage;
  posFilter: WordStatsPosFilter;
  baseForm: string;
  songIds: Set<string>;
  tokenCount: number;
  posCounts: Map<string, number>;
  readingCounts: Map<string, number>;
}

interface TotalsAggregate {
  lang: WordStatsLanguage;
  posFilter: WordStatsPosFilter;
  initial: string;
  songIds: Set<string>;
  totalCount: number;
  totalWords: number;
}

function toPositiveCount(value: number | bigint): number {
  const count = Number(value);
  return Number.isFinite(count) && count > 0 ? count : 0;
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

/** 当前连接里 `word_stats_meta` 的版本；缺表或缺行返回 null。 */
export function readWordStatsMetaVersion(db: Database.Database): number | null {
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

/** 派生表是否已经按当前 schema 构建完成。 */
export function isWordStatsReady(db: Database.Database): boolean {
  return readWordStatsMetaVersion(db) === WORD_STATS_SCHEMA_VERSION;
}

/** 让词频派生表进入 not_ready；删除类短事务在移除 token 后调用，随后由后台任务重建。 */
export function invalidateWordStatsMeta(db: Database.Database): void {
  try {
    db.prepare('DELETE FROM word_stats_meta WHERE id = 1').run();
  } catch {
    // 表不存在时本来就 not_ready；不要用第二套错误模型打断删除事务。
  }
}

function ensureTotals(
  totals: Map<string, TotalsAggregate>,
  lang: WordStatsLanguage,
  posFilter: WordStatsPosFilter,
  initial: string
): TotalsAggregate {
  const key = `${lang}\u0000${posFilter}\u0000${initial}`;
  const existing = totals.get(key);
  if (existing) {
    return existing;
  }
  const created: TotalsAggregate = {
    lang,
    posFilter,
    initial,
    songIds: new Set(),
    totalCount: 0,
    totalWords: 0
  };
  totals.set(key, created);
  return created;
}

/**
 * 从 `lyric_tokens` 重建三张词频派生表与 meta（ADR-0071）。
 *
 * 派生表唯一写者。调用方必须在索引族写锁内、token 写入事务提交之后调用；
 * 本函数自己开一个 `BEGIN IMMEDIATE` 事务，失败整体回滚，保留上一版派生表与 meta。
 */
export function rebuildWordStats(db: Database.Database): WordStatsBuildSummary {
  ensureWordStatsSchema(db);
  const songPageSize = 200;
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.exec(`
      DELETE FROM word_stats_by_song;
      DELETE FROM word_stats_library;
      DELETE FROM word_stats_totals;
      DELETE FROM word_stats_meta;
    `);

    const insertBySong = db.prepare(
      `INSERT INTO word_stats_by_song (
         song_id, lang, base_form, pos, reading, reading_initial, token_count
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    const insertLibrary = db.prepare(
      `INSERT INTO word_stats_library (
         lang, pos_filter, base_form, pos, reading, initial, song_count, token_count
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertTotals = db.prepare(
      `INSERT INTO word_stats_totals (
         lang, pos_filter, initial, total_songs, total_count, total_words
       ) VALUES (?, ?, ?, ?, ?, ?)`
    );
    const insertMeta = db.prepare(
      `INSERT INTO word_stats_meta (id, schema_version, built_at, source_token_rows)
       VALUES (1, ?, ?, ?)`
    );
    const selectFirstSongPage = db.prepare(
      `SELECT DISTINCT song_id
       FROM song_lyrics
       ORDER BY song_id
       LIMIT ?`
    );
    const selectSongPageAfter = db.prepare(
      `SELECT DISTINCT song_id
       FROM song_lyrics
       WHERE song_id > ?
       ORDER BY song_id
       LIMIT ?`
    );
    const langPlaceholders = WORD_STATS_LANGUAGES.map(() => '?').join(', ');
    const selectSongRange = db.prepare(
      `
        SELECT
          sl.song_id AS song_id,
          lt.lang AS lang,
          lt.base_form AS base_form,
          lt.pos AS pos,
          CASE
            WHEN lt.lang IN ('en', 'ko') THEN ''
            WHEN lt.lang = 'zh' THEN COALESCE(NULLIF(lt.reading, '*'), '')
            ELSE COALESCE(NULLIF(lt.reading, '*'), lt.surface)
          END AS reading,
          COUNT(*) AS token_count
        FROM lyric_tokens lt
        JOIN song_lyrics sl ON sl.id = lt.lyric_id
        WHERE sl.song_id >= ?
          AND sl.song_id <= ?
          AND lt.lang IN (${langPlaceholders})
          AND lt.pos != 'unknown'
          AND lt.base_form != ''
        GROUP BY sl.song_id, lt.lang, lt.base_form, lt.pos, reading
        ORDER BY sl.song_id, lt.lang, lt.base_form, lt.pos, reading
      `
    );

    const aggregates = new Map<string, WordAggregate>();
    let sourceTokenRows = 0;
    let lastSongId: string | null = null;

    while (true) {
      const songPage = (
        lastSongId === null ? selectFirstSongPage.all(songPageSize) : selectSongPageAfter.all(lastSongId, songPageSize)
      ) as SongIdRow[];
      if (songPage.length === 0) {
        break;
      }
      const firstSongId = songPage[0].song_id;
      const pageLastSongId = songPage[songPage.length - 1].song_id;
      const rows = selectSongRange.all(firstSongId, pageLastSongId, ...WORD_STATS_LANGUAGES) as SourceRow[];

      for (const row of rows) {
        const tokenCount = toPositiveCount(row.token_count);
        if (tokenCount <= 0) {
          continue;
        }
        if (!isWordStatsLanguage(row.lang)) {
          continue;
        }
        const lang: WordStatsLanguage = row.lang;
        const pos = row.pos ?? '';
        if (!isLyricToken({ base: row.base_form, pos })) {
          continue;
        }
        if (!isWordStatsWordForLanguage(lang, row.base_form)) {
          continue;
        }
        const reading = lang === 'en' || lang === 'ko' ? '' : (row.reading ?? '');
        const readingInitial = normalizeWordStatsInitial(lang, row.base_form, reading);
        sourceTokenRows += tokenCount;

        insertBySong.run(row.song_id, lang, row.base_form, pos, reading, readingInitial, tokenCount);

        for (const posFilter of WORD_STATS_POS_FILTERS) {
          if (!posMatchesWordStatsFilter(lang, pos, posFilter)) {
            continue;
          }
          const key = `${lang}\u0000${posFilter}\u0000${row.base_form}`;
          let aggregate = aggregates.get(key);
          if (!aggregate) {
            aggregate = {
              lang,
              posFilter,
              baseForm: row.base_form,
              songIds: new Set(),
              tokenCount: 0,
              posCounts: new Map(),
              readingCounts: new Map()
            };
            aggregates.set(key, aggregate);
          }
          aggregate.songIds.add(row.song_id);
          aggregate.tokenCount += tokenCount;
          aggregate.posCounts.set(pos, (aggregate.posCounts.get(pos) ?? 0) + tokenCount);
          aggregate.readingCounts.set(reading, (aggregate.readingCounts.get(reading) ?? 0) + tokenCount);
        }
      }

      lastSongId = pageLastSongId;
    }

    const totals = new Map<string, TotalsAggregate>();
    for (const aggregate of aggregates.values()) {
      const pos = pickModal(aggregate.posCounts);
      const reading = aggregate.lang === 'en' || aggregate.lang === 'ko' ? '' : pickModal(aggregate.readingCounts);
      const initial = normalizeWordStatsInitial(aggregate.lang, aggregate.baseForm, reading);

      insertLibrary.run(
        aggregate.lang,
        aggregate.posFilter,
        aggregate.baseForm,
        pos,
        reading,
        initial,
        aggregate.songIds.size,
        aggregate.tokenCount
      );

      for (const totalsInitial of [initial, '']) {
        const totalsAggregate = ensureTotals(totals, aggregate.lang, aggregate.posFilter, totalsInitial);
        for (const songId of aggregate.songIds) {
          totalsAggregate.songIds.add(songId);
        }
        totalsAggregate.totalCount += aggregate.tokenCount;
        totalsAggregate.totalWords += 1;
      }
    }

    for (const aggregate of totals.values()) {
      insertTotals.run(
        aggregate.lang,
        aggregate.posFilter,
        aggregate.initial,
        aggregate.songIds.size,
        aggregate.totalCount,
        aggregate.totalWords
      );
    }

    const builtAt = Date.now();
    insertMeta.run(WORD_STATS_SCHEMA_VERSION, builtAt, sourceTokenRows);
    db.exec('COMMIT;');
    return { schemaVersion: WORD_STATS_SCHEMA_VERSION, builtAt, sourceTokenRows };
  } catch (error) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // 保留原始错误：回滚失败通常意味着连接已经不可用。
    }
    throw error;
  }
}

/**
 * 索引族后台入口：在 worker 内取跨进程写锁、打开库、建表并重建。
 *
 * 主进程不得直接调用 `rebuildWordStats`（better-sqlite3 同步，真实库约 12.5s）；
 * 删除类短事务只负责作废 meta，然后由本函数所在的 `word-stats` light 任务重建。
 */
export async function rebuildWordStatsAtPath(dbPath: string): Promise<WordStatsBuildSummary> {
  return withIndexWriteLock(dbPath, 'word-stats', async () => {
    const db = new Database(dbPath);
    try {
      db.pragma('journal_mode = WAL');
      db.pragma('synchronous = NORMAL');
      db.pragma('temp_store = MEMORY');
      db.pragma('cache_size = -65536');
      db.pragma('mmap_size = 268435456');
      return rebuildWordStats(db);
    } finally {
      db.close();
    }
  });
}
