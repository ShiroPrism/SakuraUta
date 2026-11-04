/**
 * 查询形态排序（0.62.0）：
 *   精确表面形 > 原文包含查询串（被拆词） > 词典形 > 同一词典形的其它活用 > 仅读音/变体。
 *
 * 覆盖两条用户路径：
 *   - 查词典形「壊す」：原文就是「壊す」的行优先于「壊した」等活用。
 *   - 查活用形「壊れた」：原文是「壊れた」的行优先，其次是词典形「壊れる」，最后是其它活用。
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
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-form-ranking-'));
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

  insertLyric.run(1, 'song-exact', 1, '壊す', 'audio');
  insertToken.run(1, 0, '壊す', 'こわす', '壊す', '動詞-自立', 'ja');

  insertLyric.run(2, 'song-past-other', 2, '壊した', 'audio');
  insertToken.run(2, 0, '壊し', 'こわし', '壊す', '動詞-自立', 'ja');
  insertToken.run(2, 1, 'た', 'た', 'た', '助動詞', 'ja');

  insertLyric.run(3, 'song-dict', 3, '壊れる', 'audio');
  insertToken.run(3, 0, '壊れる', 'こわれる', '壊れる', '動詞-自立', 'ja');

  insertLyric.run(4, 'song-past', 4, '壊れた', 'audio');
  insertToken.run(4, 0, '壊れ', 'こわれ', '壊れる', '動詞-自立', 'ja');
  insertToken.run(4, 1, 'た', 'た', 'た', '助動詞', 'ja');

  insertLyric.run(5, 'song-negative', 5, '壊れない', 'audio');
  insertToken.run(5, 0, '壊れ', 'こわれ', '壊れる', '動詞-自立', 'ja');
  insertToken.run(5, 1, 'ない', 'ない', 'ない', '助動詞', 'ja');

  db.close();

  return (async () => {
    try {
      await run(new SqliteSearchService({ dbPath }));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  })();
}

test('查词典形「壊す」：原文就是「壊す」排在同词根的其它活用之前', async () => {
  await withTempDb(async (service) => {
    const hits = await service.searchAny(['壊す'], {
      primaryTerm: '壊す',
      primaryBaseForms: ['壊す']
    });
    assert.deepEqual(
      hits.map((hit) => hit.songId),
      ['song-exact', 'song-past-other']
    );
  });
});

test('查活用形「壊れた」：精确活用 > 词典形 > 其它活用', async () => {
  await withTempDb(async (service) => {
    const hits = await service.searchAny(['壊れる', '壊れた', '壊れ'], {
      primaryTerm: '壊れた',
      primaryBaseForms: ['壊れる']
    });
    assert.deepEqual(
      hits.map((hit) => hit.songId),
      ['song-past', 'song-dict', 'song-negative']
    );
  });
});

test('没有 primaryBaseForms 时仍按 primaryTerm 精确形优先（向后兼容）', async () => {
  await withTempDb(async (service) => {
    const hits = await service.searchAny(['壊す'], { primaryTerm: '壊す' });
    assert.deepEqual(
      hits.map((hit) => hit.songId),
      ['song-exact', 'song-past-other']
    );
  });
});
