/**
 * 搜索媒体筛选（ADR-0075）：筛选是查询条件，计数、游标与分组都按筛选后口径。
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

function createSchema(db: InstanceType<typeof Database>): void {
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
}

function insertRows(db: InstanceType<typeof Database>): void {
  const insertLyric = db.prepare(
    'INSERT INTO song_lyrics (id, song_id, timestamp, original_text, media_kind) VALUES (?, ?, ?, ?, ?)'
  );
  const insertToken = db.prepare(
    'INSERT INTO lyric_tokens (lyric_id, token_index, surface, reading, base_form, pos, lang) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );

  // 音频条目 A：3 条命中，用于验证组粒度分页。
  insertLyric.run(1, 'audio-a', 1, '壊す', 'audio');
  insertToken.run(1, 0, '壊す', 'こわす', '壊す', '動詞-自立', 'ja');
  insertLyric.run(2, 'audio-a', 2, '壊した', 'audio');
  insertToken.run(2, 0, '壊し', 'こわし', '壊す', '動詞-自立', 'ja');
  insertLyric.run(3, 'audio-a', 3, '壊さない', 'audio');
  insertToken.run(3, 0, '壊さ', 'こわさ', '壊す', '動詞-自立', 'ja');

  // 音频条目 B：1 条命中。
  insertLyric.run(4, 'audio-b', 1, '壊す', 'audio');
  insertToken.run(4, 0, '壊す', 'こわす', '壊す', '動詞-自立', 'ja');

  // 视频条目：2 条命中。
  insertLyric.run(5, 'video:show', 1, '壊す', 'video');
  insertToken.run(5, 0, '壊す', 'こわす', '壊す', '動詞-自立', 'ja');
  insertLyric.run(6, 'video:show', 2, '壊した', 'video');
  insertToken.run(6, 0, '壊し', 'こわし', '壊す', '動詞-自立', 'ja');
}

function withTempDb(run: (service: SqliteSearchService) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-media-filter-'));
  const dbPath = path.join(dir, 'search.sqlite');
  const db = new Database(dbPath);
  createSchema(db);
  insertRows(db);
  db.close();

  return (async () => {
    try {
      await run(new SqliteSearchService({ dbPath }));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  })();
}

function withLegacyTempDb(run: (service: SqliteSearchService) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-media-filter-legacy-'));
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
    'legacy-audio',
    1,
    '壊す'
  );
  db.prepare(
    'INSERT INTO lyric_tokens (lyric_id, token_index, surface, reading, base_form, pos, lang) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(1, 0, '壊す', 'こわす', '壊す', '動詞-自立', 'ja');
  db.close();

  return (async () => {
    try {
      await run(new SqliteSearchService({ dbPath }));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  })();
}

test('searchAny：mediaKind 只返回音频或视频，缺省混排', async () => {
  await withTempDb(async (service) => {
    const all = await service.searchAny(['壊す']);
    assert.equal(all.length, 6);

    const audio = await service.searchAny(['壊す'], { mediaKind: 'audio' });
    assert.deepEqual(
      audio.map((hit) => hit.songId),
      ['audio-a', 'audio-a', 'audio-a', 'audio-b']
    );
    assert.ok(audio.every((hit) => hit.mediaKind === 'audio'));

    const video = await service.searchAny(['壊す'], { mediaKind: 'video' });
    assert.deepEqual(
      video.map((hit) => hit.songId),
      ['video:show', 'video:show']
    );
    assert.ok(video.every((hit) => hit.mediaKind === 'video'));
  });
});

test('searchPage：筛选后的总数、组数与页尾整组带入都一致', async () => {
  await withTempDb(async (service) => {
    const video = await service.searchPage(['壊す'], { mediaKind: 'video', targetHits: 1 });
    assert.equal(video.totalHits, 2);
    assert.equal(video.totalGroups, 1);
    assert.equal(video.hasMore, false);
    assert.deepEqual(
      video.hits.map((hit) => hit.songId),
      ['video:show', 'video:show']
    );

    const firstAudioPage = await service.searchPage(['壊す'], { mediaKind: 'audio', targetHits: 2 });
    assert.equal(firstAudioPage.totalHits, 4);
    assert.equal(firstAudioPage.totalGroups, 2);
    assert.equal(firstAudioPage.hasMore, true);
    assert.equal(firstAudioPage.nextCursor, '1');
    assert.deepEqual(
      firstAudioPage.hits.map((hit) => hit.songId),
      ['audio-a', 'audio-a', 'audio-a']
    );

    const secondAudioPage = await service.searchPage(['壊す'], {
      mediaKind: 'audio',
      targetHits: 2,
      cursor: firstAudioPage.nextCursor
    });
    assert.deepEqual(
      secondAudioPage.hits.map((hit) => hit.songId),
      ['audio-b']
    );
    assert.equal(secondAudioPage.hasMore, false);
  });
});

test('searchRaw / searchRawPage：原文搜索同样按媒体筛选，matches 保留', async () => {
  await withTempDb(async (service) => {
    const all = await service.searchRaw('壊');
    assert.equal(all.length, 6);

    const video = await service.searchRaw('壊', { mediaKind: 'video' });
    assert.equal(video.length, 2);
    assert.ok(video.every((hit) => hit.mediaKind === 'video'));
    assert.deepEqual(video[0].matches, [{ start: 0, end: 1 }]);

    const audioPage = await service.searchRawPage('壊', { mediaKind: 'audio', targetHits: 1 });
    assert.equal(audioPage.totalHits, 4);
    assert.equal(audioPage.totalGroups, 2);
    assert.equal(audioPage.nextCursor, '1');
    assert.deepEqual(
      audioPage.hits.map((hit) => hit.songId),
      ['audio-a', 'audio-a', 'audio-a']
    );

    const videoPage = await service.searchRawPage('壊', { mediaKind: 'video', targetHits: 1 });
    assert.equal(videoPage.totalHits, 2);
    assert.equal(videoPage.totalGroups, 1);
    assert.equal(videoPage.hasMore, false);
  });
});

test('旧库缺 media_kind：音频筛选可用，视频筛选零结果且不抛 SQL 错误', async () => {
  await withLegacyTempDb(async (service) => {
    const audio = await service.searchAny(['壊す'], { mediaKind: 'audio' });
    assert.equal(audio.length, 1);
    assert.equal(audio[0].mediaKind, 'audio');

    const video = await service.searchAny(['壊す'], { mediaKind: 'video' });
    assert.deepEqual(video, []);

    const rawAudio = await service.searchRaw('壊', { mediaKind: 'audio' });
    assert.equal(rawAudio.length, 1);

    const rawVideo = await service.searchRawPage('壊', { mediaKind: 'video' });
    assert.equal(rawVideo.totalHits, 0);
    assert.deepEqual(rawVideo.hits, []);
  });
});
