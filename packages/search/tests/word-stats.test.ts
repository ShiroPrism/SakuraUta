/**
 * 歌词词频统计（ADR-0013）单元测试。
 *
 * 用临时 SQLite 库构造最小 song_lyrics + lyric_tokens 数据，验证 wordStats：
 *   - 同一词典形多读音/多词性 → 众数取胜（平票稳定）
 *   - 口径过滤：助词/unknown/非 ja/空 base_form 不计入（content 默认口径）
 *   - posFilter 各档位（noun/verb/all）
 *   - songIds 过滤（播放列表范围）
 *   - totalCount / totalWords 不受 limit 影响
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

  // song-a：多读音/多词性 + 应被过滤的 token
  insertLyric.run(1, 'song-a', 10.0, '愛をする。');
  // 愛：3 次，读音 あい×2 / かなた×1 → 众数读音 あい
  insertToken.run(1, 0, '愛', 'あい', '愛', '名詞', 'ja');
  insertToken.run(1, 1, '愛', 'あい', '愛', '名詞', 'ja');
  insertToken.run(1, 2, '愛', 'かなた', '愛', '名詞', 'ja');
  // する：3 次，词性 動詞×2 / 名詞×1 → 众数词性 動詞；读音 する×2 / すれ×1 → 众数读音 する
  insertToken.run(1, 3, 'する', 'する', 'する', '動詞', 'ja');
  insertToken.run(1, 4, 'した', 'する', 'する', '動詞', 'ja');
  insertToken.run(1, 5, 'すれ', 'すれ', 'する', '名詞', 'ja');
  // 助词（实词口径过滤，all 口径计入）
  insertToken.run(1, 6, 'の', 'の', 'の', '助詞', 'ja');
  // 兜底 unknown（任何口径都不计入）
  insertToken.run(1, 7, '謎', 'なぞ', '謎', 'unknown', 'ja');
  // 非日语（不计入）
  insertToken.run(1, 8, 'love', 'love', 'love', '名詞', 'en');
  // 空 base_form（不计入）
  insertToken.run(1, 9, '。', '', '', '記号', 'ja');

  // song-b：songIds 过滤验证
  insertLyric.run(2, 'song-b', 20.0, '愛');
  insertToken.run(2, 0, '愛', 'あい', '愛', '名詞', 'ja');

  db.close();
}

async function withTempDb(run: (service: SqliteSearchService) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-word-stats-'));
  const dbPath = path.join(dir, 'stats.sqlite');
  try {
    setupDb(dbPath);
    const service = new SqliteSearchService({ dbPath });
    await run(service);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('wordStats: 默认实词口径与众数读音/词性', () =>
  withTempDb(async (service) => {
    const result = await service.wordStats();

    // 実詞のみ：愛(4 = song-a 3 + song-b 1)、する(3)
    assert.equal(result.totalCount, 7, `totalCount 应为 7，实际 ${result.totalCount}`);
    assert.equal(result.totalWords, 2, `totalWords 应为 2，实际 ${result.totalWords}`);
    assert.equal(result.entries.length, 2);

    const byWord = new Map(result.entries.map((entry) => [entry.word, entry]));
    const ai = byWord.get('愛');
    assert.ok(ai, '应包含 愛');
    assert.equal(ai!.songCount, 2);
    assert.equal(ai!.tokenCount, 4);
    assert.equal(ai!.reading, 'あい', '众数读音应为 あい');
    assert.equal(ai!.pos, '名詞');

    const suru = byWord.get('する');
    assert.ok(suru, '应包含 する');
    assert.equal(suru!.songCount, 1);
    assert.equal(suru!.tokenCount, 3);
    assert.equal(suru!.pos, '動詞', '众数词性应为 動詞');
    assert.equal(suru!.reading, 'する', '众数读音应为 する');

    // 降序：愛(4) > する(3)
    assert.deepEqual(
      result.entries.map((entry) => entry.word),
      ['愛', 'する']
    );
  }));

test('wordStats: 口径过滤（助词/unknown/非 ja/空 base_form 不计入；all 含虚词仍排兜底）', () =>
  withTempDb(async (service) => {
    const content = await service.wordStats({ posFilter: 'content' });
    const words = content.entries.map((entry) => entry.word);
    assert.ok(!words.includes('の'), '助词不应计入实词口径');
    assert.ok(!words.includes('謎'), 'unknown 兜底 token 不应计入');
    assert.ok(!words.includes('love'), '非日语 token 不应计入');
    assert.ok(!words.includes('。'), '空 base_form 不应计入');

    const all = await service.wordStats({ posFilter: 'all' });
    const allWords = all.entries.map((entry) => entry.word);
    assert.ok(allWords.includes('の'), 'all 口径应含助词');
    assert.ok(!allWords.includes('謎'), 'all 口径仍排除 unknown 兜底');
    assert.ok(!allWords.includes('love'), 'all 口径仍排除非日语');
    assert.equal(all.totalCount, 8, `all 口径 totalCount 应为 8，实际 ${all.totalCount}`);
    assert.equal(all.totalWords, 3);
  }));

test('wordStats: 单类词性筛选（verb 仅动词）', () =>
  withTempDb(async (service) => {
    const result = await service.wordStats({ posFilter: 'verb' });
    assert.deepEqual(
      result.entries.map((entry) => entry.word),
      ['する']
    );
    // する 的 名詞 实例被动词前缀过滤排除，仅计 2 个 動詞 token
    assert.equal(result.entries[0].tokenCount, 2);
    assert.equal(result.totalCount, 2);
    assert.equal(result.totalWords, 1);
  }));

test('wordStats: songIds 过滤（播放列表范围）', () =>
  withTempDb(async (service) => {
    const result = await service.wordStats({ songIds: ['song-b'] });
    assert.equal(result.entries.length, 1);
    assert.equal(result.entries[0].word, '愛');
    assert.equal(result.entries[0].songCount, 1);
    assert.equal(result.entries[0].tokenCount, 1);
    assert.equal(result.totalCount, 1);
    assert.equal(result.totalWords, 1);

    const none = await service.wordStats({ songIds: ['song-nonexistent'] });
    assert.deepEqual(none.entries, []);
    assert.equal(none.totalCount, 0);
    assert.equal(none.totalWords, 0);
  }));

test('wordStats: totalCount/totalWords 不受 limit 影响；0 = 不限', () =>
  withTempDb(async (service) => {
    const limited = await service.wordStats({ limit: 1 });
    assert.equal(limited.entries.length, 1);
    assert.equal(limited.entries[0].word, '愛', 'limit 截断后榜首仍为最高频词');
    assert.equal(limited.totalCount, 7, 'totalCount 不受 limit 影响');
    assert.equal(limited.totalWords, 2, 'totalWords 不受 limit 影响');

    const unlimited = await service.wordStats({ limit: 0 });
    assert.equal(unlimited.entries.length, 2, 'limit=0 应返回全部');
  }));

/**
 * 双指标排序的判别性夹具：
 * - 広い：只出现在 1 首歌，但出现 50 次；
 * - 愛：出现在 2 首歌，共 23 次。
 * 默认 songCount 必须把「跨歌更广」的 愛排前；显式 tokenCount 则反过来。
 */
function setupSortDb(dbPath: string): void {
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

  insertLyric.run(1, 'song-a', 1, '愛 愛 広い');
  insertLyric.run(2, 'song-b', 1, '愛');
  insertLyric.run(3, 'song-c', 1, '広い');

  let index = 0;
  for (let i = 0; i < 20; i += 1) {
    insertToken.run(1, index++, '愛', 'あい', '愛', '名詞', 'ja');
  }
  for (let i = 0; i < 3; i += 1) {
    insertToken.run(2, i, '愛', 'あい', '愛', '名詞', 'ja');
  }
  for (let i = 0; i < 50; i += 1) {
    insertToken.run(3, i, '広い', 'ひろい', '広い', '形容詞', 'ja');
  }

  db.close();
}

async function withSortDb(run: (service: SqliteSearchService) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-word-stats-sort-'));
  const dbPath = path.join(dir, 'stats.sqlite');
  try {
    setupSortDb(dbPath);
    const service = new SqliteSearchService({ dbPath });
    await run(service);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('wordStats: songCount/tokenCount 分歌去重、同一首歌多行只计一次', () =>
  withSortDb(async (service) => {
    const result = await service.wordStats({ sort: 'songCount' });
    assert.equal(result.totalSongs, 3);
    assert.equal(result.totalCount, 73);

    const [first, second] = result.entries;
    assert.equal(first.word, '愛');
    assert.equal(first.songCount, 2);
    assert.equal(first.tokenCount, 23);
    assert.equal(second.word, '広い');
    assert.equal(second.songCount, 1);
    assert.equal(second.tokenCount, 50);
  }));

test('wordStats: 显式 tokenCount 排序优先次数，次键歌曲数', () =>
  withSortDb(async (service) => {
    const result = await service.wordStats({ sort: 'tokenCount' });
    assert.deepEqual(
      result.entries.map((entry) => [entry.word, entry.songCount, entry.tokenCount]),
      [
        ['広い', 1, 50],
        ['愛', 2, 23]
      ]
    );
  }));

test('wordStats: 单曲范围只返回该 songId，且 songCount 恒为 1', () =>
  withSortDb(async (service) => {
    const result = await service.wordStats({ songIds: ['song-b'], sort: 'tokenCount' });
    assert.equal(result.totalSongs, 1);
    assert.deepEqual(
      result.entries.map((entry) => [entry.word, entry.songCount, entry.tokenCount]),
      [['愛', 1, 3]]
    );
  }));

/**
 * 存量库口径守护（ADR-0017）：老库里存有标点 token，
 * 其中 ASCII 符号带 IPADIC unk.def 兜底词性 名詞-サ変接続，会被实词白名单放过。
 */
function setupSymbolDb(dbPath: string): void {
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

  db.prepare('INSERT INTO song_lyrics (id, song_id, timestamp, original_text) VALUES (?, ?, ?, ?)').run(
    1,
    'song-sym',
    1.0,
    'はい♪(。'
  );
  const insertToken = db.prepare(
    'INSERT INTO lyric_tokens (lyric_id, token_index, surface, reading, base_form, pos, lang) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  const push = (index: number, surface: string, reading: string, base: string, pos: string): void => {
    insertToken.run(1, index, surface, reading, base, pos, 'ja');
  };
  // 实词白名单会放过的符号：名詞-サ変接続（Lindera unk.def 兜底词性）
  push(0, '(', '(', '(', '名詞-サ変接続');
  push(1, '(', '(', '(', '名詞-サ変接続');
  push(2, '(', '(', '(', '名詞-サ変接続');
  push(3, '♪', '♪', '♪', '名詞-サ変接続');
  push(4, '♪', '♪', '♪', '名詞-サ変接続');
  // 词性本就是记号类的符号
  push(5, '：', '：', '：', '記号-一般');
  push(6, '。', '。', '。', '記号-句点');
  push(7, 'ー', 'ー', 'ー', '名詞-一般');
  // 真实歌词词条
  push(8, '愛', 'あい', '愛', '名詞-一般');
  push(9, '愛', 'あい', '愛', '名詞-一般');
  push(10, '走る', 'はしる', '走る', '動詞-自立');

  db.close();
}

async function withSymbolDb(run: (service: SqliteSearchService) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-word-stats-sym-'));
  const dbPath = path.join(dir, 'stats.sqlite');
  try {
    setupSymbolDb(dbPath);
    const service = new SqliteSearchService({ dbPath });
    await run(service);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('wordStats: 存量库标点 token 不计入（实词榜与全部口径都不出现）', () =>
  withSymbolDb(async (service) => {
    const content = await service.wordStats({ posFilter: 'content' });
    assert.deepEqual(
      content.entries.map((entry) => entry.word),
      ['愛', '走る'],
      '标点（含被标成 名詞-サ変接続 的 ASCII 符号）不得进入实词榜'
    );
    assert.equal(content.totalCount, 3, '分母只含真实歌词文字');
    assert.equal(content.totalWords, 2);

    const all = await service.wordStats({ posFilter: 'all' });
    assert.deepEqual(
      all.entries.map((entry) => entry.word),
      ['愛', '走る'],
      '「全部」口径只放开虚词，标点在任何口径下都不计入'
    );
    assert.equal(all.totalCount, 3);
    assert.equal(all.totalWords, 2);

    const noun = await service.wordStats({ posFilter: 'noun' });
    assert.deepEqual(
      noun.entries.map((entry) => entry.word),
      ['愛']
    );
    assert.equal(noun.totalCount, 2);
  }));
