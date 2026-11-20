/**
 * 混合行搜索（prd AC4）：日文行里的 en token 仍按英语 lemma 命中，
 * 命中上下文保留原文行与每个 token 的自身语言；日语搜索不受影响。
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
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-mixed-search-'));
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

  insertLyric.run(1, 'song-mixed', 1, 'ありがとう thank you', 'audio');
  insertToken.run(1, 0, 'ありがとう', 'ありがとう', 'ありがとう', '感動詞', 'ja');
  insertToken.run(1, 1, 'thank', null, 'thank', 'VERB', 'en');
  insertToken.run(1, 2, 'you', null, 'you', 'PRON', 'en');

  insertLyric.run(2, 'song-mixed-lemma', 2, '君は I built a home', 'audio');
  insertToken.run(2, 0, '君', 'きみ', '君', '名詞-代名詞-一般', 'ja');
  insertToken.run(2, 1, 'は', 'は', 'は', '助詞-係助詞', 'ja');
  insertToken.run(2, 2, 'I', null, 'i', 'PRON', 'en');
  insertToken.run(2, 3, 'built', null, 'build', 'VERB', 'en');
  insertToken.run(2, 4, 'a', null, 'a', 'DET', 'en');
  insertToken.run(2, 5, 'home', null, 'home', 'NOUN', 'en');

  insertLyric.run(3, 'song-ja', 3, 'ありがとう', 'audio');
  insertToken.run(3, 0, 'ありがとう', 'ありがとう', 'ありがとう', '感動詞', 'ja');

  insertLyric.run(4, 'song-en', 4, 'built', 'audio');
  insertToken.run(4, 0, 'built', null, 'build', 'VERB', 'en');

  db.close();
  return (async () => {
    try {
      await run(new SqliteSearchService({ dbPath }));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  })();
}

test('英语搜索：日文混排行里的 built 按 lemma build 命中，且保留 token lang', async () => {
  await withTempDb(async (service) => {
    const hits = await service.searchAny(['build'], {
      primaryTerm: 'build',
      primaryBaseForms: ['build']
    });

    const mixed = hits.find((hit) => hit.songId === 'song-mixed-lemma');
    assert.ok(mixed, 'mixed ja line must be hit by English lemma');
    assert.equal(mixed.rawText, '君は I built a home');
    const built = mixed.tokens.find((token) => token.surface === 'built');
    assert.ok(built);
    assert.equal(built.lang, 'en');
    assert.equal(built.base, 'build');
    assert.equal(built.pos, 'VERB');

    assert.ok(hits.some((hit) => hit.songId === 'song-en'));
  });
});

test('英语搜索：thank 命中混排行但不串到纯日文行', async () => {
  await withTempDb(async (service) => {
    const hits = await service.searchAny(['thank'], {
      primaryTerm: 'thank',
      primaryBaseForms: ['thank']
    });
    assert.deepEqual(
      hits.map((hit) => hit.songId),
      ['song-mixed']
    );
    assert.deepEqual(
      hits[0].tokens.map((token) => [token.surface, token.lang]),
      [
        ['ありがとう', 'ja'],
        ['thank', 'en'],
        ['you', 'en']
      ]
    );
  });
});

test('日语搜索：ありがとう 只命中含该日语 token 的行', async () => {
  await withTempDb(async (service) => {
    const hits = await service.searchAny(['ありがとう'], {
      primaryTerm: 'ありがとう',
      primaryBaseForms: ['ありがとう']
    });
    assert.deepEqual(hits.map((hit) => hit.songId).sort(), ['song-ja', 'song-mixed']);
    assert.equal(
      hits.some((hit) => hit.songId === 'song-en' || hit.songId === 'song-mixed-lemma'),
      false,
      '英语 token 不应被日语查询命中'
    );
  });
});
