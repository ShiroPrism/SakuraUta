/**
 * 词频统计的**跨分词词典**口径回归（ADR-0020）。
 *
 * 背景：UniDic / SudachiDict 把 な-形容词的词性写成 `形状詞-*`，而 IPADIC 写成
 * `名詞-形容動詞語幹`。若实词口径按 IPADIC 的词性串硬编码，换成 UniDic 后
 * **整类 な-形容词会静默漏掉**（实测 `綺麗`/`静か`/`大切` 三词全落空）。
 *
 * 本文件用与词典无关的最小数据验证：口径对两种体系的词性串都给出一致答案，
 * 且记号类在任何口径下都不计入。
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

  insertLyric.run(1, 'song-ipadic', 10.0, '綺麗な静かな大切な歌');
  // IPADIC 体系的 な-形容词（首段 名詞，旧口径天然命中）
  insertToken.run(1, 0, '綺麗', 'きれい', '綺麗', '名詞-形容動詞語幹', 'ja');
  insertToken.run(1, 1, '静か', 'しずか', '静か', '名詞-形容動詞語幹', 'ja');
  // IPADIC 的普通名词/动词
  insertToken.run(1, 2, '歌', 'うた', '歌', '名詞-一般', 'ja');
  insertToken.run(1, 3, '走っ', 'はしっ', '走る', '動詞-自立', 'ja');
  // 记号类：任何口径都不得计入
  insertToken.run(1, 4, '。', '', '。', '記号-句点', 'ja');

  insertLyric.run(2, 'song-unidic', 20.0, '大切な瞬間');
  // UniDic / SudachiDict 体系：な-形容词首段是 形状詞（旧口径漏掉）
  insertToken.run(2, 0, '大切', 'たいせつ', '大切', '形状詞-一般', 'ja');
  // UniDic 的名词细分（首段同为 名詞，应命中）
  insertToken.run(2, 1, '瞬間', 'しゅんかん', '瞬間', '名詞-普通名詞-副詞可能', 'ja');
  // UniDic 对 ASCII 符号给 補助記号（比 IPADIC 的 名詞-サ変接続 兜底更规范）
  insertToken.run(2, 2, '、', '', '、', '補助記号-読点', 'ja');
  insertToken.run(2, 3, 'ー', '', 'ー', '補助記号-一般', 'ja');

  db.close();
}

async function withTempDb(run: (service: SqliteSearchService) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-pos-taxonomy-'));
  const dbPath = path.join(dir, 'stats.sqlite');
  try {
    setupDb(dbPath);
    const service = new SqliteSearchService({ dbPath });
    await run(service);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('wordStats: 实词口径必须同时接受 IPADIC 与 UniDic 两种体系的 な-形容词', () =>
  withTempDb(async (service) => {
    const result = await service.wordStats({ posFilter: 'content' });
    const words = result.entries.map((entry) => entry.word);

    // IPADIC 体系（首段 名詞）
    assert.ok(words.includes('綺麗'), 'IPADIC 的 名詞-形容動詞語幹 应计入实词口径');
    assert.ok(words.includes('静か'), 'IPADIC 的 名詞-形容動詞語幹 应计入实词口径');
    // UniDic / SudachiDict 体系（首段 形状詞）——旧口径在此静默漏词
    assert.ok(words.includes('大切'), 'UniDic 的 形状詞-一般 应计入实词口径');
    // 两种体系的名词细分都应命中
    assert.ok(words.includes('歌'), 'IPADIC 的 名詞-一般 应计入');
    assert.ok(words.includes('瞬間'), 'UniDic 的 名詞-普通名詞-副詞可能 应计入');
    assert.ok(words.includes('走る'), '动词应计入');
  }));

test('wordStats: 记号类在 UniDic 的 補助記号 命名下依然任何口径都不计入', () =>
  withTempDb(async (service) => {
    for (const posFilter of ['content', 'all'] as const) {
      const result = await service.wordStats({ posFilter });
      const words = result.entries.map((entry) => entry.word);
      assert.ok(!words.includes('。'), `${posFilter} 口径不应计入 IPADIC 的 記号-句点`);
      assert.ok(!words.includes('、'), `${posFilter} 口径不应计入 UniDic 的 補助記号-読点`);
      assert.ok(!words.includes('ー'), `${posFilter} 口径不应计入 UniDic 的 補助記号-一般`);
    }
  }));

test('wordStats: content 与 all 的差额只来自虚词，不来自被漏掉的实词', () =>
  withTempDb(async (service) => {
    const content = await service.wordStats({ posFilter: 'content' });
    const all = await service.wordStats({ posFilter: 'all' });
    // 本夹具里没有助词/助动词，故两口径的实词集合应当一致；
    // 若 形状詞 漏词，content 会少一个词而 all 不会。
    assert.deepEqual([...content.entries.map((e) => e.word)].sort(), [...all.entries.map((e) => e.word)].sort());
  }));
