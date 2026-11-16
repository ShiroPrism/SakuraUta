/**
 * 英语 lemma 级词汇搜索（ADR-0063）。
 *
 * 候选展开在 @okashi/nlp；本文件钉住 search 侧对 `lang='en'` 的 base_form 匹配、
 * 英文排序强度与原文搜索的字面边界。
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
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-english-lemma-'));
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

  insertLyric.run(1, 'song-build-exact', 1, 'build', 'audio');
  insertToken.run(1, 0, 'build', null, 'build', 'VERB', 'en');

  insertLyric.run(2, 'song-built', 2, 'built', 'audio');
  insertToken.run(2, 0, 'built', null, 'build', 'VERB', 'en');

  insertLyric.run(3, 'song-building', 3, 'building a home', 'audio');
  insertToken.run(3, 0, 'building', null, 'build', 'VERB', 'en');

  insertLyric.run(4, 'song-angel', 4, 'angel', 'audio');
  insertToken.run(4, 0, 'angel', null, 'angel', 'NOUN', 'en');

  insertLyric.run(5, 'song-angels', 5, 'angels', 'audio');
  insertToken.run(5, 0, 'angels', null, 'angel', 'NOUN', 'en');

  insertLyric.run(6, 'song-rose-noun', 6, 'a rose', 'audio');
  insertToken.run(6, 1, 'rose', null, 'rose', 'NOUN', 'en');

  insertLyric.run(7, 'song-rose-verb', 7, 'I rose', 'audio');
  insertToken.run(7, 1, 'rose', null, 'rise', 'VERB', 'en');

  db.close();
  return (async () => {
    try {
      await run(new SqliteSearchService({ dbPath }));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  })();
}

test('词汇搜索：build 命中 built / building，且精确 surface 排在前面', async () => {
  await withTempDb(async (service) => {
    const hits = await service.searchAny(['build', 'built', 'building'], {
      primaryTerm: 'build',
      primaryBaseForms: ['build']
    });
    assert.equal(hits[0].songId, 'song-build-exact');
    assert.ok(
      hits.some((hit) => hit.songId === 'song-built'),
      'built 应经 lemma build 命中'
    );
    assert.ok(
      hits.some((hit) => hit.songId === 'song-building'),
      'building 应命中'
    );
    assert.equal(hits[0].tokens[0].lang, 'en');
  });
});

test('词汇搜索：angel 命中 angels；原文搜索仍只做字面包含', async () => {
  await withTempDb(async (service) => {
    const vocabulary = await service.searchAny(['angel'], {
      primaryTerm: 'angel',
      primaryBaseForms: ['angel']
    });
    assert.deepEqual(
      vocabulary.map((hit) => hit.songId),
      ['song-angel', 'song-angels']
    );

    assert.deepEqual(
      (await service.searchRaw('build')).map((hit) => hit.songId),
      ['song-build-exact', 'song-building'],
      '原文 search(build) 只匹配字面；building 含 build，built 不含'
    );
  });
});

test('词汇搜索：rose 同时保留花与 rise 两条路径', async () => {
  await withTempDb(async (service) => {
    const hits = await service.searchAny(['rose', 'rise'], {
      primaryTerm: 'rose',
      primaryBaseForms: ['rose', 'rise']
    });
    assert.deepEqual(
      hits.map((hit) => hit.songId),
      ['song-rose-noun', 'song-rose-verb']
    );
  });
});
