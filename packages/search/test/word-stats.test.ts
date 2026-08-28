/**
 * 歌词词频统计（ADR-0013）单元测试。
 *
 * 用临时 SQLite 库构造最小 song_lyrics + lyric_tokens 数据，验证 wordStats：
 *   - 同一词典形多读音/多词性 → 众数取胜（平票稳定）
 *   - 口径过滤：助词/unknown/非 ja/空 base_form 不计入（content 默认口径）
 *   - posFilter 各档位（noun/verb/all）
 *   - songIds 过滤（播放列表范围）
 *   - totalCount / totalWords 不受 limit 影响
 *   - JMdict 原型读音修正：活用形众数读音修正为词典原型读音、众数在候选中保留、
 *     词典无匹配保留、kana 专条、词典缺失失败开放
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
    const service = new SqliteSearchService({ dbPath, jmdictDbPath: path.join(dir, 'missing-jmdict.db') });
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
    assert.equal(ai!.count, 4);
    assert.equal(ai!.reading, 'あい', '众数读音应为 あい');
    assert.equal(ai!.pos, '名詞');

    const suru = byWord.get('する');
    assert.ok(suru, '应包含 する');
    assert.equal(suru!.count, 3);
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
    assert.equal(result.entries[0].count, 2);
    assert.equal(result.totalCount, 2);
    assert.equal(result.totalWords, 1);
  }));

test('wordStats: songIds 过滤（播放列表范围）', () =>
  withTempDb(async (service) => {
    const result = await service.wordStats({ songIds: ['song-b'] });
    assert.equal(result.entries.length, 1);
    assert.equal(result.entries[0].word, '愛');
    assert.equal(result.entries[0].count, 1);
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
 * JMdict 读音修正专用 token 库：
 *   - 知る：知ら(しら)×3 + 知る(しる)×1 → 众数读音为活用形 しら
 *   - 君：きみ×5（词典候选 くん/きみ，众数在候选中）
 *   - てる：词典无匹配
 *   - する：し×2 + する×1 → 众数读音为活用形 し（词典为 kana 专条）
 */
function setupReadingsTokensDb(dbPath: string): void {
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

  const insertLyric = db.prepare('INSERT INTO song_lyrics (id, song_id, timestamp, original_text) VALUES (?, ?, ?, ?)');
  const insertToken = db.prepare(
    'INSERT INTO lyric_tokens (lyric_id, token_index, surface, reading, base_form, pos, lang) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );

  insertLyric.run(1, 'song-a', 10.0, '知らざる。');
  insertToken.run(1, 0, '知ら', 'しら', '知る', '動詞', 'ja');
  insertToken.run(1, 1, '知ら', 'しら', '知る', '動詞', 'ja');
  insertToken.run(1, 2, '知ら', 'しら', '知る', '動詞', 'ja');
  insertToken.run(1, 3, '知る', 'しる', '知る', '動詞', 'ja');

  for (let i = 0; i < 5; i += 1) {
    insertToken.run(1, 4 + i, '君', 'きみ', '君', '名詞', 'ja');
  }

  insertToken.run(1, 9, 'てる', 'てる', 'てる', '動詞', 'ja');
  insertToken.run(1, 10, 'てる', 'てる', 'てる', '動詞', 'ja');

  insertToken.run(1, 11, 'し', 'し', 'する', '動詞', 'ja');
  insertToken.run(1, 12, 'し', 'し', 'する', '動詞', 'ja');
  insertToken.run(1, 13, 'する', 'する', 'する', '動詞', 'ja');

  db.close();
}

/** 临时 JMdict fixture：与 data/jmdict-eng-3.6.2.db 同构（多值单元格 ' | ' 分隔）。 */
function setupJmdictDb(dbPath: string): void {
  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE jmdict (
      ent_seq INTEGER,
      source_index INTEGER,
      kanji TEXT,
      kana TEXT,
      gloss TEXT,
      json_text TEXT
    );
  `);
  const insert = db.prepare(
    'INSERT INTO jmdict (ent_seq, source_index, kanji, kana, gloss, json_text) VALUES (?, ?, ?, ?, ?, ?)'
  );
  // 多值 kanji 单元格：知る | 識る
  insert.run(1, 0, '知る | 識る', 'しる', 'to know', '{}');
  // 多读音词：君 → くん / きみ（两行）
  insert.run(2, 0, '君', 'くん', 'suffix of respect', '{}');
  insert.run(3, 0, '君', 'きみ', 'you', '{}');
  // kana 专条：kanji 为空
  insert.run(4, 0, null, 'する', 'to do', '{}');
  db.close();
}

async function withReadingsFixture(
  withJmdict: boolean,
  run: (service: SqliteSearchService) => Promise<void>
): Promise<void> {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-word-stats-readings-'));
  const dbPath = path.join(dir, 'stats.sqlite');
  const jmdictDbPath = path.join(dir, withJmdict ? 'jmdict.db' : 'missing-jmdict.db');
  try {
    setupReadingsTokensDb(dbPath);
    if (withJmdict) {
      setupJmdictDb(jmdictDbPath);
    }
    const service = new SqliteSearchService({ dbPath, jmdictDbPath });
    await run(service);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('wordStats: JMdict 修正活用形众数读音为原型读音（知る→しる，多值 kanji 单元格命中）', () =>
  withReadingsFixture(true, async (service) => {
    const result = await service.wordStats();
    const byWord = new Map(result.entries.map((entry) => [entry.word, entry]));

    const shiru = byWord.get('知る');
    assert.ok(shiru, '应包含 知る');
    assert.equal(shiru!.reading, 'しる', '众数 しら 来自活用形表层，应修正为词典原型读音 しる');
    assert.equal(shiru!.count, 4);
    assert.equal(shiru!.pos, '動詞', '读音修正不影响众数词性');
  }));

test('wordStats: 众数读音在 JMdict 候选中时保留（多读音词 君 保持 きみ）', () =>
  withReadingsFixture(true, async (service) => {
    const result = await service.wordStats();
    const kimi = result.entries.find((entry) => entry.word === '君');
    assert.ok(kimi, '应包含 君');
    assert.equal(kimi!.reading, 'きみ', '语境众数 きみ 在候选 くん/きみ 中，不被词典首项覆盖');
  }));

test('wordStats: JMdict 无匹配时保留众数读音（てる）', () =>
  withReadingsFixture(true, async (service) => {
    const result = await service.wordStats();
    const teru = result.entries.find((entry) => entry.word === 'てる');
    assert.ok(teru, '应包含 てる');
    assert.equal(teru!.reading, 'てる', '词典无匹配应保留众数读音');
  }));

test('wordStats: kana 专条词典项修正读音（する 众数 し → する）', () =>
  withReadingsFixture(true, async (service) => {
    const result = await service.wordStats();
    const suru = result.entries.find((entry) => entry.word === 'する');
    assert.ok(suru, '应包含 する');
    assert.equal(suru!.reading, 'する', 'kanji 为空的词典条目（kana=する）也应命中并修正');
  }));

test('wordStats: JMdict 词典缺失失败开放（读音保持众数）', () =>
  withReadingsFixture(false, async (service) => {
    const result = await service.wordStats();
    const byWord = new Map(result.entries.map((entry) => [entry.word, entry]));

    assert.equal(byWord.get('知る')?.reading, 'しら', '词典缺失时不做修正');
    assert.equal(byWord.get('する')?.reading, 'し', '词典缺失时不做修正');
    assert.equal(byWord.get('君')?.reading, 'きみ');
  }));
