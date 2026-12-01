import Database from 'better-sqlite3';
import { WORD_STATS_SCHEMA_VERSION } from '@okashi/core';

export type FixtureLang = 'ja' | 'en' | 'zh' | 'ko';

export const WORD_STATS_SCHEMA = `
  CREATE TABLE word_stats_by_song (
    song_id TEXT NOT NULL,
    lang TEXT NOT NULL,
    base_form TEXT NOT NULL,
    pos TEXT NOT NULL,
    reading TEXT NOT NULL,
    reading_initial TEXT NOT NULL,
    token_count INTEGER NOT NULL,
    PRIMARY KEY (song_id, lang, base_form, pos, reading)
  );
  CREATE INDEX idx_word_stats_by_song_song ON word_stats_by_song(song_id, lang);
  CREATE INDEX idx_word_stats_by_song_word ON word_stats_by_song(lang, base_form);
  CREATE TABLE word_stats_library (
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
  CREATE INDEX idx_word_stats_library_sort_song
    ON word_stats_library(lang, pos_filter, initial, song_count DESC, token_count DESC, base_form);
  CREATE INDEX idx_word_stats_library_sort_token
    ON word_stats_library(lang, pos_filter, initial, token_count DESC, song_count DESC, base_form);
  CREATE TABLE word_stats_totals (
    lang TEXT NOT NULL,
    pos_filter TEXT NOT NULL,
    initial TEXT NOT NULL,
    total_songs INTEGER NOT NULL,
    total_count INTEGER NOT NULL,
    total_words INTEGER NOT NULL,
    PRIMARY KEY (lang, pos_filter, initial)
  );
  CREATE TABLE word_stats_meta (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    schema_version INTEGER NOT NULL,
    built_at INTEGER NOT NULL,
    source_token_rows INTEGER NOT NULL
  );
`;

export interface BySongFixture {
  songId: string;
  lang?: FixtureLang;
  baseForm: string;
  pos: string;
  reading: string;
  tokenCount: number;
}

export interface LibraryFixture {
  lang?: FixtureLang;
  posFilter: string;
  baseForm: string;
  pos: string;
  reading: string;
  initial: string;
  songCount: number;
  tokenCount: number;
}

export interface TotalsFixture {
  lang?: FixtureLang;
  posFilter: string;
  initial: string;
  totalSongs: number;
  totalCount: number;
  totalWords: number;
}

export function createWordStatsDb(dbPath: string): Database.Database {
  const db = new Database(dbPath);
  db.exec(WORD_STATS_SCHEMA);
  return db;
}

export function insertMeta(
  db: Database.Database,
  options?: { version?: number; builtAt?: number; sourceTokenRows?: number }
): void {
  db.prepare('INSERT INTO word_stats_meta (id, schema_version, built_at, source_token_rows) VALUES (1, ?, ?, ?)').run(
    options?.version ?? WORD_STATS_SCHEMA_VERSION,
    options?.builtAt ?? 1,
    options?.sourceTokenRows ?? 0
  );
}

export function insertBySong(db: Database.Database, rows: readonly BySongFixture[]): void {
  const statement = db.prepare(
    `INSERT INTO word_stats_by_song (
       song_id, lang, base_form, pos, reading, reading_initial, token_count
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  for (const row of rows) {
    const lang = row.lang ?? 'ja';
    statement.run(row.songId, lang, row.baseForm, row.pos, row.reading, '', row.tokenCount);
  }
}

export function insertLibrary(db: Database.Database, rows: readonly LibraryFixture[]): void {
  const statement = db.prepare(
    `INSERT INTO word_stats_library (
       lang, pos_filter, base_form, pos, reading, initial, song_count, token_count
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const row of rows) {
    statement.run(
      row.lang ?? 'ja',
      row.posFilter,
      row.baseForm,
      row.pos,
      row.reading,
      row.initial,
      row.songCount,
      row.tokenCount
    );
  }
}

export function insertTotals(db: Database.Database, rows: readonly TotalsFixture[]): void {
  const statement = db.prepare(
    `INSERT INTO word_stats_totals (
       lang, pos_filter, initial, total_songs, total_count, total_words
     ) VALUES (?, ?, ?, ?, ?, ?)`
  );
  for (const row of rows) {
    statement.run(row.lang ?? 'ja', row.posFilter, row.initial, row.totalSongs, row.totalCount, row.totalWords);
  }
}
