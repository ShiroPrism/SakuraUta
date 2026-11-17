/**
 * 英语词频口径（ADR-0064）：按 UPOS 统计，默认实词排除 PRON / NUM，
 * 名词筛选含 PROPN，reading 为空，且语言之间不串榜。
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

function setupDb(dbPath: string): void {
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

  const insertLyric = db.prepare('INSERT INTO song_lyrics (id, song_id, timestamp, original_text) VALUES (?, ?, ?, ?)');
  const insertToken = db.prepare(
    'INSERT INTO lyric_tokens (lyric_id, token_index, surface, reading, base_form, pos, lang) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );

  insertLyric.run(1, 'song-en', 1, 'I learn kindness, you learn it.');
  let index = 0;
  const push = (surface: string, base: string, pos: string, lang = 'en', reading: string | null = null): void => {
    insertToken.run(1, index++, surface, reading, base, pos, lang);
  };
  // learn：VERB x2 / NOUN x1 → content 计 3，众数词性 VERB
  push('learn', 'learn', 'VERB');
  push('learn', 'learn', 'VERB');
  push('learn', 'learn', 'NOUN');
  // 名词 / 专有名词 / 形容词 / 副词
  push('kindness', 'kindness', 'NOUN');
  push('Angel', 'angel', 'PROPN');
  push('happy', 'happy', 'ADJ');
  push('quickly', 'quickly', 'ADV');
  // 功能词 / 代词 / 数词：content 排除，all 可见
  push('I', 'i', 'PRON');
  push('you', 'you', 'PRON');
  push('two', 'two', 'NUM');
  push('the', 'the', 'DET');
  push('and', 'and', 'CCONJ');
  // 标点：任何口径都不计入
  push(',', ',', 'PUNCT');
  // 日语 token：英语榜不得混入
  push('愛', '愛', '名詞', 'ja', 'あい');

  insertLyric.run(2, 'song-en-b', 2, 'Learn again.');
  insertToken.run(2, 0, 'Learn', null, 'learn', 'VERB', 'en');

  db.close();
}

async function withTempDb(run: (service: SqliteSearchService) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-word-stats-en-'));
  const dbPath = path.join(dir, 'stats.sqlite');
  try {
    setupDb(dbPath);
    const service = new SqliteSearchService({ dbPath });
    await run(service);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('英语默认实词：NOUN / PROPN / VERB / ADJ / ADV，排除 PRON / NUM / 功能词', () =>
  withTempDb(async (service) => {
    const result = await service.wordStats({ lang: 'en' });
    const words = result.entries.map((entry) => entry.word);
    assert.deepEqual(new Set(words), new Set(['learn', 'kindness', 'angel', 'happy', 'quickly']));
    assert.ok(!words.includes('i'), 'PRON 不得进入默认实词');
    assert.ok(!words.includes('two'), 'NUM 不得进入默认实词');
    assert.ok(!words.includes('the'), 'DET 不得进入默认实词');
    assert.ok(!words.includes('愛'), '日语 token 不得混入英语榜');

    const learn = result.entries.find((entry) => entry.word === 'learn');
    assert.ok(learn);
    assert.equal(learn!.lang, 'en');
    assert.equal(learn!.reading, '');
    assert.equal(learn!.tokenCount, 4, 'song-en 3 + song-en-b 1');
    assert.equal(learn!.pos, 'VERB', '众数词性');
  }));

test('英语名词筛选：含 PROPN，不含 PRON / NUM', () =>
  withTempDb(async (service) => {
    const result = await service.wordStats({ lang: 'en', posFilter: 'noun' });
    const words = result.entries.map((entry) => entry.word).sort();
    assert.deepEqual(words, ['angel', 'kindness', 'learn']);
    assert.ok(!words.includes('i'));
    assert.ok(!words.includes('two'));
  }));

test('英语全部口径：包含 PRON / NUM / 功能词，但排除标点与日语 token', () =>
  withTempDb(async (service) => {
    const result = await service.wordStats({ lang: 'en', posFilter: 'all' });
    const words = result.entries.map((entry) => entry.word);
    for (const word of ['i', 'you', 'two', 'the', 'and']) {
      assert.ok(words.includes(word), `${word} 应在 all 口径可见`);
    }
    assert.ok(!words.includes(','));
    assert.ok(!words.includes('愛'));
  }));

test('语言隔离：ja 口径不返回英语 token，en 口径不返回日语 token', () =>
  withTempDb(async (service) => {
    const ja = await service.wordStats({ lang: 'ja' });
    assert.deepEqual(
      ja.entries.map((entry) => entry.word),
      ['愛']
    );
    assert.equal(ja.entries[0]?.lang, 'ja');
    assert.equal(ja.entries[0]?.reading, 'あい');

    const en = await service.wordStats({ lang: 'en', posFilter: 'all' });
    assert.ok(!en.entries.some((entry) => entry.word === '愛'));
  }));
