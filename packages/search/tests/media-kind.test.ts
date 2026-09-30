/**
 * 搜索结果的媒体类型（ADR-0027 §4.4 / prd R5.1）。
 *
 * 命中行来自 `song_lyrics`，其 `media_kind` 列是唯一来源：音频条目与视频条目
 * 混排在同一次搜索里，卡片徽标直接读 `SearchHit.mediaKind`，不必再查库。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { SqliteSearchService } from '../src/index.js';

const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');

function withTempDb(run: (service: SqliteSearchService) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-media-kind-'));
  const dbPath = path.join(dir, 'search.sqlite');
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
  `);
  const insertLyric = db.prepare(
    'INSERT INTO song_lyrics (id, song_id, timestamp, original_text, media_kind) VALUES (?, ?, ?, ?, ?)'
  );
  const insertToken = db.prepare(
    'INSERT INTO lyric_tokens (lyric_id, token_index, surface, reading, base_form, pos, lang) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );

  // 音频条目（老库形态：DEFAULT 'audio'）
  insertLyric.run(1, 'Artist - Song', 12.0, '可愛いと言えた', 'audio');
  insertToken.run(1, 0, '可愛い', 'かわいい', '可愛い', '形容詞', 'ja');
  // 视频条目（ADR-0027：songId 带 video: 前缀，media_kind='video'）
  insertLyric.run(2, 'video:Show - 01', 30.0, '可愛いね', 'video');
  insertToken.run(2, 0, '可愛い', 'かわいい', '可愛い', '形容詞', 'ja');
  db.close();

  return (async () => {
    try {
      await run(new SqliteSearchService({ dbPath }));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  })();
}

/**
 * 0.29.0 之前的库：`song_lyrics` 没有 `media_kind` 列（迁移只在重建里跑）。
 * 这条用例锁住「搜索不因缺列而静默零命中」——`searchAny` 的 `catch { return [] }`
 * 会把 SQL 错误吞掉，所以缺列必须靠查询侧兜底，而不是靠报错暴露。
 */
function withLegacyTempDb(run: (service: SqliteSearchService) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-media-kind-legacy-'));
  const dbPath = path.join(dir, 'search.sqlite');
  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE song_lyrics (
      id INTEGER PRIMARY KEY,
      song_id TEXT NOT NULL,
      timestamp REAL NOT NULL,
      original_text TEXT NOT NULL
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
  `);
  db.prepare('INSERT INTO song_lyrics (id, song_id, timestamp, original_text) VALUES (?, ?, ?, ?)').run(
    1,
    'Artist - Song',
    12.0,
    '可愛いと言えた'
  );
  db.prepare(
    'INSERT INTO lyric_tokens (lyric_id, token_index, surface, reading, base_form, pos, lang) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(1, 0, '可愛い', 'かわいい', '可愛い', '形容詞', 'ja');
  db.close();

  return (async () => {
    try {
      await run(new SqliteSearchService({ dbPath }));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  })();
}

test('searchAny：命中带出 mediaKind，音频与视频条目在同一次搜索里混排', async () => {
  await withTempDb(async (service) => {
    const hits = await service.searchAny(['可愛い']);
    const bySongId = new Map(hits.map((hit) => [hit.songId, hit]));

    assert.equal(hits.length, 2);
    assert.equal(bySongId.get('Artist - Song')?.mediaKind, 'audio');
    assert.equal(bySongId.get('video:Show - 01')?.mediaKind, 'video');
  });
});

test('searchAny：老库缺 media_kind 列时仍能命中，并按 audio 兜底（不静默零命中）', async () => {
  await withLegacyTempDb(async (service) => {
    const hits = await service.search('可愛い');
    assert.equal(hits.length, 1);
    assert.equal(hits[0].songId, 'Artist - Song');
    assert.equal(hits[0].mediaKind, 'audio');
  });
});
