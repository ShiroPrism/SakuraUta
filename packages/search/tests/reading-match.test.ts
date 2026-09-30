/**
 * 跨形召回（reading 列匹配）回归测试：可愛い ↔ かわいい ↔ カワイイ。
 *
 * 查询侧由 expandReadingCandidates 构造读音候选，searchAny 的
 * base_form OR reading 匹配负责命中三个书写形的同一单词。
 * 候选构造本身在 jp-nlp（reading-variants.test.ts）与本测试间接覆盖。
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
    'INSERT INTO lyric_tokens (lyric_id, token_index, surface, base_form, reading, pos, lang) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );

  // 三种书写形的同一单词各一行
  insertLyric.run(1, 'song-kanji', 10.0, '可愛いね');
  insertToken.run(1, 0, '可愛い', '可愛い', 'かわいい', '形容詞-自立', 'ja');
  insertToken.run(1, 1, 'ね', 'ね', 'ね', '助詞', 'ja');

  insertLyric.run(2, 'song-hiragana', 20.0, 'かわいいって言った');
  insertToken.run(2, 0, 'かわいい', 'かわいい', 'かわいい', '形容詞-自立', 'ja');
  insertToken.run(2, 1, 'って', 'って', 'って', '助詞', 'ja');
  insertToken.run(2, 2, '言っ', '言う', 'いっ', '動詞-自立', 'ja');
  insertToken.run(2, 3, 'た', 'た', 'た', '助動詞', 'ja');

  // 片假名形：未知词 token（base=surface，reading 为 NULL）
  insertLyric.run(3, 'song-katakana', 30.0, 'カワイイだね');
  insertToken.run(3, 0, 'カワイイ', 'カワイイ', null, '名詞-固有名詞-組織', 'ja');
  insertToken.run(3, 1, 'だ', 'だ', 'だ', '助動詞', 'ja');

  db.close();
}

test('searchAny: 汉字查询命中三种书写形（可愛い → かわいい/カワイイ 行）', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-search-reading-'));
  const dbPath = path.join(dir, 'reading.sqlite');
  try {
    setupDb(dbPath);
    const service = new SqliteSearchService({ dbPath });

    // 模拟查询侧候选：可愛い 的 base + reading + 片假名变体
    const hits = (await service.searchAny(['可愛い', 'かわいい', 'カワイイ'], { primaryTerm: '可愛い' })) ?? [];
    assert.equal(hits.length, 3, `三种书写形都应命中，got ${hits.length}`);
    const songIds = hits.map((h) => h.songId);
    assert.ok(songIds.includes('song-kanji') && songIds.includes('song-hiragana') && songIds.includes('song-katakana'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('searchAny: 假名查询经 reading 列命中汉字形（かわいい → 可愛い 行）', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-search-reading-'));
  const dbPath = path.join(dir, 'reading.sqlite');
  try {
    setupDb(dbPath);
    const service = new SqliteSearchService({ dbPath });

    // かわいい 查询候选无法直接推导汉字形，可愛い 行只能靠 reading 列命中
    const hits = (await service.searchAny(['かわいい', 'カワイイ'], { primaryTerm: 'かわいい' })) ?? [];
    assert.equal(hits.length, 3, `三行都应命中（含 reading 匹配的汉字行），got ${hits.length}`);

    const kanjiHit = hits.find((h) => h.songId === 'song-kanji');
    assert.ok(kanjiHit, '可愛い 行应经 reading 列命中');
    const kawaiiToken = kanjiHit.tokens.find((t) => t.base === '可愛い');
    assert.ok(kawaiiToken?.matched, 'reading 命中的 token 应标记 matched');

    // 排序：假名整词命中（strength 2）排在 reading 等价命中（strength 0）之前
    assert.equal(hits[0].songId, 'song-hiragana');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('searchAny: 候选只匹配 reading 不匹配 base 时仍命中且不误伤无关行', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-search-reading-'));
  const dbPath = path.join(dir, 'reading.sqlite');
  try {
    setupDb(dbPath);
    const service = new SqliteSearchService({ dbPath });

    // 片假名单独查询（候选仅 カワイイ）：base_form 精确命中片假名行；
    // 汉字/假名行的 reading 为平假名 かわいい，与片假名候选不等 → 不命中
    //（查询侧 expandReadingCandidates 会补平假名形，此用例验证裸候选的 SQL 语义）
    const hits = (await service.searchAny(['カワイイ'], { primaryTerm: 'カワイイ' })) ?? [];
    const songIds = hits.map((h) => h.songId);
    assert.deepEqual(songIds, ['song-katakana']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
