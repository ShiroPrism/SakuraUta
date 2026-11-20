/**
 * 只读统计核心的行为：worker 只是传输壳，媒体行存在性/范围/筛选参数必须在这里可判。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { WORD_STATS_SCHEMA_VERSION } from '@okashi/core';
import { clearWordStatsScopedCache, executeWordStatsRead } from '../src/main/services/wordStatsRead.ts';

function setupDb(dbPath, { withMeta = true } = {}) {
  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE song_lyrics (
      id INTEGER PRIMARY KEY,
      song_id TEXT NOT NULL,
      timestamp REAL NOT NULL,
      original_text TEXT NOT NULL,
      media_kind TEXT NOT NULL DEFAULT 'audio'
    );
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

    INSERT INTO song_lyrics (id, song_id, timestamp, original_text) VALUES
      (1, 'song-a', 1, '愛'),
      (2, 'song-b', 1, '夢'),
      (3, 'song-empty', 1, '');

    INSERT INTO word_stats_by_song
      (song_id, lang, base_form, pos, reading, reading_initial, token_count)
    VALUES
      ('song-a', 'ja', '愛', '名詞-一般', 'あい', 'あ', 2),
      ('song-b', 'ja', '夢', '名詞-一般', 'ゆめ', 'ゆ', 1);

    INSERT INTO word_stats_library
      (lang, pos_filter, base_form, pos, reading, initial, song_count, token_count)
    VALUES
      ('ja', 'content', '愛', '名詞-一般', 'あい', 'あ', 2, 2),
      ('ja', 'content', '夢', '名詞-一般', 'ゆめ', 'ゆ', 1, 1);

    INSERT INTO word_stats_totals
      (lang, pos_filter, initial, total_songs, total_count, total_words)
    VALUES
      ('ja', 'content', '', 2, 3, 2),
      ('ja', 'content', 'あ', 1, 2, 1),
      ('ja', 'content', 'ゆ', 1, 1, 1);
  `);
  if (withMeta) {
    db.prepare('INSERT INTO word_stats_meta (id, schema_version, built_at, source_token_rows) VALUES (1, ?, 1, 3)').run(
      WORD_STATS_SCHEMA_VERSION
    );
  }
  db.close();
}

async function withDb(run, options) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-word-stats-read-'));
  const dbPath = path.join(dir, 'stats.sqlite');
  let db;
  try {
    setupDb(dbPath, options);
    db = new Database(dbPath, { readonly: true });
    await run(db, dbPath);
  } finally {
    db?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const request = (overrides = {}) => ({
  posFilter: 'content',
  scope: 'library',
  songIds: [],
  limit: 500,
  offset: 0,
  sort: 'songCount',
  singleOnly: false,
  ...overrides
});

test('library 忽略 renderer 传来的 songIds，并传递分页/首字/单次词', () =>
  withDb(async (db, dbPath) => {
    const result = await executeWordStatsRead(db, dbPath, request({ songIds: ['song-b'] }));
    assert.deepEqual(
      result.entries.map((entry) => entry.word),
      ['愛', '夢']
    );
    assert.equal(result.totalSongs, 2);
    assert.equal(result.matchedWords, 2);

    const filtered = await executeWordStatsRead(db, dbPath, request({ initial: 'あ', singleOnly: false }));
    assert.deepEqual(
      filtered.entries.map((entry) => entry.word),
      ['愛']
    );

    const single = await executeWordStatsRead(db, dbPath, request({ singleOnly: true }));
    assert.deepEqual(
      single.entries.map((entry) => entry.word),
      ['夢']
    );

    const secondPage = await executeWordStatsRead(db, dbPath, request({ limit: 1, offset: 1 }));
    assert.deepEqual(
      secondPage.entries.map((entry) => entry.word),
      ['夢']
    );
  }));

test('playlist 只统计传入 songIds，空集合不回落成全曲库', () =>
  withDb(async (db, dbPath) => {
    const result = await executeWordStatsRead(db, dbPath, request({ scope: 'playlist', songIds: ['song-b'] }));
    assert.deepEqual(
      result.entries.map((entry) => entry.word),
      ['夢']
    );
    assert.equal(result.totalSongs, 1);

    const empty = await executeWordStatsRead(db, dbPath, request({ scope: 'playlist', songIds: [] }));
    assert.deepEqual(empty, {
      entries: [],
      totalSongs: 0,
      totalCount: 0,
      totalWords: 0,
      matchedWords: 0,
      hasMore: false
    });

    const blank = await executeWordStatsRead(db, dbPath, request({ scope: 'playlist', songIds: [' ', ''] }));
    assert.equal(blank.entries.length, 0);
  }));

test('media 只信 song_lyrics 行：无歌词/缺席均空态，存在时只返回该曲目', () =>
  withDb(async (db, dbPath) => {
    const empty = await executeWordStatsRead(db, dbPath, request({ scope: 'media', songIds: ['song-empty'] }));
    assert.equal(empty.entries.length, 0);

    const missing = await executeWordStatsRead(db, dbPath, request({ scope: 'media', songIds: ['song-missing'] }));
    assert.equal(missing.entries.length, 0);

    const present = await executeWordStatsRead(db, dbPath, request({ scope: 'media', songIds: ['song-a'] }));
    assert.deepEqual(
      present.entries.map((entry) => entry.word),
      ['愛']
    );
    assert.equal(present.totalSongs, 1);
    assert.equal(present.matchedWords, 1);
  }));

test('playlist/media 分页复用缓存：只聚合第一页一次，后续页切片并重算 hasMore', () =>
  withDb(async (db, dbPath) => {
    const playlist = { scope: 'playlist', songIds: ['song-a', 'song-b'] };
    const first = await executeWordStatsRead(db, dbPath, request({ ...playlist, limit: 1, offset: 0 }));
    assert.deepEqual(
      first.entries.map((entry) => entry.word),
      ['愛']
    );
    assert.equal(first.hasMore, true);

    // 缓存命中后不应再访问派生聚合表；删掉 by_song 行后第二页仍来自同一份全量结果。
    const writer = new Database(dbPath);
    writer.prepare('DELETE FROM word_stats_by_song').run();
    writer.close();

    const second = await executeWordStatsRead(db, dbPath, request({ ...playlist, limit: 1, offset: 1 }));
    assert.deepEqual(
      second.entries.map((entry) => entry.word),
      ['夢']
    );
    assert.equal(second.hasMore, false);

    clearWordStatsScopedCache();
    const afterClear = await executeWordStatsRead(db, dbPath, request({ ...playlist, limit: 1, offset: 1 }));
    assert.equal(afterClear.entries.length, 0, '清缓存后必须重新读库');
  }));

test('派生表 meta 缺失时 not_ready 原样上抛', () =>
  withDb(
    async (db, dbPath) => {
      await assert.rejects(
        () => executeWordStatsRead(db, dbPath, request()),
        (error) => error?.code === 'not_ready'
      );
    },
    { withMeta: false }
  ));
