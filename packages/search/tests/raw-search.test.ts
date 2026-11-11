/**
 * 原文搜索（ADR-0054）：字面连续子串、ASCII 大小写不敏感、译文排除、UTF-16 范围。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { SearchQueryError, SqliteSearchService } from '../src/index.js';

const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');

function withTempDb(run: (service: SqliteSearchService) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-raw-search-'));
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

  insertLyric.run(1, 'Artist - Japanese', 1, '君の名前を呼ぶ。', 'audio');
  insertToken.run(1, 0, '君', 'きみ', '君', '名詞', 'ja');
  insertLyric.run(2, 'Artist - Chinese', 2, '你好世界', 'audio');
  insertLyric.run(3, 'Artist - Korean', 3, '사랑해', 'audio');
  // 旧库遗留的非日语 token：searchAny 必须按 lang='ja' 过滤。
  insertToken.run(3, 0, '사랑해', null, '사랑해', '名詞', 'ko');
  insertLyric.run(4, 'Artist - English', 4, 'Hello World', 'audio');
  insertLyric.run(5, 'video:Show - 01', 5, '君の名前', 'video');
  insertLyric.run(6, 'Artist - Translation', 6, '君の名前', 'audio');
  insertLyric.run(7, 'Artist - Translation', 6, '你的名字', 'audio');
  insertLyric.run(8, 'Artist - Percent', 7, '100% pure _underscore_', 'audio');
  insertLyric.run(9, 'Artist - Emoji', 8, 'A😀B😀C', 'audio');
  insertLyric.run(10, 'Artist - Nfc', 9, 'がくせい', 'audio');
  insertLyric.run(11, 'Artist - Nfd', 10, 'か\u3099くせい', 'audio');
  db.close();

  return (async () => {
    try {
      await run(new SqliteSearchService({ dbPath }));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  })();
}

test('searchRaw：命中多语言正文，保留媒体类型，tokens 为空且带 matches', async () => {
  await withTempDb(async (service) => {
    const japanese = await service.searchRaw('君の名前');
    assert.equal(japanese.length, 3, '日语正文 + 视频 + 译文组的正文行');
    assert.deepEqual(
      japanese.map((hit) => hit.songId),
      ['Artist - Japanese', 'Artist - Translation', 'video:Show - 01']
    );
    assert.equal(japanese[0].mediaKind, 'audio');
    assert.equal(japanese[2].mediaKind, 'video');
    assert.deepEqual(japanese[0].tokens, []);
    assert.deepEqual(japanese[0].matches, [{ start: 0, end: 4 }]);
    assert.equal(japanese[0].rawText, '君の名前を呼ぶ。');

    const short = await service.searchRaw('君');
    assert.ok(short.length >= 3, '单字符查询仍按字面命中');
    const punctuation = await service.searchRaw('。');
    assert.equal(punctuation.length, 1, '标点按字面命中');
    assert.equal(punctuation[0].songId, 'Artist - Japanese');
    const spaced = await service.searchRaw('lo Wo');
    assert.equal(spaced.length, 1, '查询中的空格按字面保留');
    assert.deepEqual(spaced[0].matches, [{ start: 3, end: 8 }]);

    const chinese = await service.searchRaw('你好');
    assert.equal(chinese.length, 1);
    assert.equal(chinese[0].songId, 'Artist - Chinese');

    const korean = await service.searchRaw('사랑');
    assert.equal(korean.length, 1);
    assert.equal(korean[0].songId, 'Artist - Korean');

    const english = await service.searchRaw('hello');
    assert.equal(english.length, 1);
    assert.deepEqual(english[0].matches, [{ start: 0, end: 5 }]);
    assert.deepEqual(await service.searchRaw('HELLO'), english, 'ASCII 大小写不敏感');
  });
});

test('searchRaw：译文行不命中；空查询与纯空白返回空', async () => {
  await withTempDb(async (service) => {
    assert.deepEqual(await service.searchRaw('你的名字'), []);
    assert.deepEqual(await service.searchRaw(''), []);
    assert.deepEqual(await service.searchRaw('   '), []);
  });
});

test('searchRaw：% / _ 是普通字符，不是通配符', async () => {
  await withTempDb(async (service) => {
    const percent = await service.searchRaw('%');
    assert.equal(percent.length, 1);
    assert.equal(percent[0].songId, 'Artist - Percent');
    const underscore = await service.searchRaw('_');
    assert.equal(underscore.length, 1);
    assert.equal(underscore[0].songId, 'Artist - Percent');
  });
});

test('searchRaw：emoji / astral 字符使用 JS UTF-16 范围，多出现全部返回', async () => {
  await withTempDb(async (service) => {
    const hits = await service.searchRaw('😀');
    assert.equal(hits.length, 1);
    assert.deepEqual(hits[0].matches, [
      { start: 1, end: 3 },
      { start: 4, end: 6 }
    ]);
    const full = await service.searchRaw('A😀B');
    assert.deepEqual(full[0].matches, [{ start: 0, end: 4 }]);
  });
});

test('searchRaw：NFC / NFD 按字面区分（v1 不做归一化）', async () => {
  await withTempDb(async (service) => {
    assert.equal((await service.searchRaw('が')).length, 1, 'NFC 查询命中 NFC 行');
    assert.equal((await service.searchRaw('か\u3099')).length, 1, 'NFD 查询命中 NFD 行');
    assert.equal((await service.searchRaw('がくせい')).length, 1);
    assert.equal((await service.searchRaw('か\u3099くせい')).length, 1);
  });
});

test('searchAny：非日语 token 进入词汇搜索（ADR-0057）', async () => {
  await withTempDb(async (service) => {
    const korean = await service.searchAny(['사랑해']);
    assert.equal(korean.length, 1);
    assert.equal(korean[0].songId, 'Artist - Korean');
    assert.equal(korean[0].tokens[0].lang, 'ko');
    assert.equal((await service.search('君')).length, 1, '日语 token 仍正常');
  });
});

test('searchRaw：库不可用 / SQL 失败抛 SearchQueryError', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-raw-search-err-'));
  try {
    const missing = new SqliteSearchService({ dbPath: path.join(dir, 'no-such-dir', 'nope.sqlite') });
    await assert.rejects(
      () => missing.searchRaw('x'),
      (error: unknown) => error instanceof SearchQueryError && error.code === 'db_unavailable'
    );

    const emptyPath = path.join(dir, 'empty.sqlite');
    new Database(emptyPath).close();
    const empty = new SqliteSearchService({ dbPath: emptyPath });
    await assert.rejects(
      () => empty.searchRaw('x'),
      (error: unknown) => error instanceof SearchQueryError && error.code === 'sql_failed'
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
