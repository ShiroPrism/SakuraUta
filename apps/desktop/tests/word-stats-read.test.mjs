/**
 * 只读统计核心的行为：worker 只是传输壳，媒体行存在性/范围过滤必须在这里可判。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { executeWordStatsRead } from '../src/main/services/wordStatsRead.ts';

function setupDb(dbPath) {
  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE song_lyrics (
      id INTEGER PRIMARY KEY,
      song_id TEXT NOT NULL,
      timestamp REAL NOT NULL,
      original_text TEXT NOT NULL,
      media_kind TEXT NOT NULL DEFAULT 'audio'
    );
    CREATE TABLE lyric_tokens (
      lyric_id INTEGER NOT NULL,
      token_index INTEGER NOT NULL,
      surface TEXT NOT NULL,
      reading TEXT,
      base_form TEXT NOT NULL,
      pos TEXT,
      lang TEXT NOT NULL DEFAULT 'ja',
      PRIMARY KEY (lyric_id, token_index)
    );
    INSERT INTO song_lyrics (id, song_id, timestamp, original_text) VALUES
      (1, 'song-a', 1, '愛'),
      (2, 'song-b', 1, '夢'),
      (3, 'song-empty', 1, '');
    INSERT INTO lyric_tokens (lyric_id, token_index, surface, reading, base_form, pos, lang) VALUES
      (1, 0, '愛', 'あい', '愛', '名詞', 'ja'),
      (2, 0, '夢', 'ゆめ', '夢', '名詞', 'ja');
  `);
  db.close();
}

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-word-stats-read-'));
  const dbPath = path.join(dir, 'stats.sqlite');
  let db;
  try {
    setupDb(dbPath);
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
  limit: 0,
  sort: 'songCount',
  ...overrides
});

test('library 忽略 renderer 传来的 songIds（范围不能由客户端扩大或缩小）', () =>
  withDb(async (db, dbPath) => {
    const result = await executeWordStatsRead(db, dbPath, request({ songIds: ['song-a'] }));
    assert.deepEqual(
      result.entries.map((entry) => entry.word),
      ['夢', '愛']
    );
    assert.equal(result.totalSongs, 2);
  }));

test('playlist 只统计传入 songIds', () =>
  withDb(async (db, dbPath) => {
    const result = await executeWordStatsRead(db, dbPath, request({ scope: 'playlist', songIds: ['song-b'] }));
    assert.deepEqual(
      result.entries.map((entry) => entry.word),
      ['夢']
    );
    assert.equal(result.totalSongs, 1);
  }));

test('playlist 空集合 → 空结果，不得回落成全曲库', () =>
  withDb(async (db, dbPath) => {
    const result = await executeWordStatsRead(db, dbPath, request({ scope: 'playlist', songIds: [] }));
    assert.deepEqual(result, { entries: [], totalSongs: 0, totalCount: 0, totalWords: 0, hasMore: false });
  }));

test('playlist 只含空白 songIds → 同样按空集合处理，不得回落成全曲库', () =>
  withDb(async (db, dbPath) => {
    const result = await executeWordStatsRead(db, dbPath, request({ scope: 'playlist', songIds: [' ', ''] }));
    assert.deepEqual(result, { entries: [], totalSongs: 0, totalCount: 0, totalWords: 0, hasMore: false });
  }));

test('media 存在 song_lyrics 行但无 token → 空结果（200 空态，不是全库回落）', () =>
  withDb(async (db, dbPath) => {
    const result = await executeWordStatsRead(db, dbPath, request({ scope: 'media', songIds: ['song-empty'] }));
    assert.deepEqual(result, { entries: [], totalSongs: 0, totalCount: 0, totalWords: 0, hasMore: false });
  }));

test('media 不存在于 song_lyrics → 空结果；存在时只返回该曲目', () =>
  withDb(async (db, dbPath) => {
    const missing = await executeWordStatsRead(db, dbPath, request({ scope: 'media', songIds: ['song-missing'] }));
    assert.deepEqual(missing, { entries: [], totalSongs: 0, totalCount: 0, totalWords: 0, hasMore: false });

    const present = await executeWordStatsRead(db, dbPath, request({ scope: 'media', songIds: ['song-a'] }));
    assert.deepEqual(
      present.entries.map((entry) => entry.word),
      ['愛']
    );
    assert.equal(present.totalSongs, 1);
  }));
