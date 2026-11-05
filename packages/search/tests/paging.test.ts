/**
 * 分页契约（0.63.0）：
 * - 组粒度：同一首歌的全部命中必须落在同一页，页尾整组带入；
 * - 分页拼接后的歌组顺序 / 组内顺序 / 命中集合与全量搜索逐位一致；
 * - cursor 是组游标，非法 / 越界不破坏总数语义；
 * - 原文分页只计算当前页 matches，tokens 仍为空。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { SearchQueryError, SqliteSearchService, type SearchHit } from '../src/index.js';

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

function withVocabDb(run: (service: SqliteSearchService) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-search-paging-'));
  const dbPath = path.join(dir, 'search.sqlite');
  const db = new Database(dbPath);
  createSchema(db);
  const insertLyric = db.prepare(
    'INSERT INTO song_lyrics (id, song_id, timestamp, original_text, media_kind) VALUES (?, ?, ?, ?, ?)'
  );
  const insertToken = db.prepare(
    'INSERT INTO lyric_tokens (lyric_id, token_index, surface, reading, base_form, pos, lang) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );

  // song-a：3 条命中（精确形 / 其它活用 / 其它活用）。
  insertLyric.run(1, 'song-a', 1, '壊す', 'audio');
  insertToken.run(1, 0, '壊す', 'こわす', '壊す', '動詞-自立', 'ja');
  insertLyric.run(2, 'song-a', 2, '壊した', 'audio');
  insertToken.run(2, 0, '壊し', 'こわし', '壊す', '動詞-自立', 'ja');
  insertToken.run(2, 1, 'た', 'た', 'た', '助動詞', 'ja');
  insertLyric.run(3, 'song-a', 3, '壊さない', 'audio');
  insertToken.run(3, 0, '壊さ', 'こわさ', '壊す', '動詞-自立', 'ja');
  insertToken.run(3, 1, 'ない', 'ない', 'ない', '助動詞', 'ja');

  // song-b：2 条命中（精确形 / 不同词典形，强度 0）。
  insertLyric.run(4, 'song-b', 1, '壊す', 'audio');
  insertToken.run(4, 0, '壊す', 'こわす', '壊す', '動詞-自立', 'ja');
  insertLyric.run(5, 'song-b', 2, '壊れた', 'audio');
  insertToken.run(5, 0, '壊れ', 'こわれ', '壊れる', '動詞-自立', 'ja');
  insertToken.run(5, 1, 'た', 'た', 'た', '助動詞', 'ja');
  db.close();

  return (async () => {
    try {
      await run(new SqliteSearchService({ dbPath }));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  })();
}

function withRawDb(run: (service: SqliteSearchService) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-raw-paging-'));
  const dbPath = path.join(dir, 'search.sqlite');
  const db = new Database(dbPath);
  createSchema(db);
  const insertLyric = db.prepare(
    'INSERT INTO song_lyrics (id, song_id, timestamp, original_text, media_kind) VALUES (?, ?, ?, ?, ?)'
  );

  insertLyric.run(1, 'song-r1', 1, '君の名前を呼ぶ', 'audio');
  insertLyric.run(2, 'song-r1', 2, '君と歩く', 'audio');
  insertLyric.run(3, 'song-r1', 3, '君だけ', 'video');
  insertLyric.run(4, 'song-r2', 1, '君を想う', 'audio');
  insertLyric.run(5, 'song-r2', 2, '君の声', 'audio');
  insertLyric.run(6, 'song-r3', 1, '関係ない行', 'audio');
  db.close();

  return (async () => {
    try {
      await run(new SqliteSearchService({ dbPath }));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  })();
}

function groupShape(hits: readonly SearchHit[]): Array<{ songId: string; times: number[] }> {
  const bySong = new Map<string, number[]>();
  for (const hit of hits) {
    const times = bySong.get(hit.songId);
    if (times) {
      times.push(hit.time);
    } else {
      bySong.set(hit.songId, [hit.time]);
    }
  }
  return [...bySong.entries()].map(([songId, times]) => ({ songId, times }));
}

const VOCAB_QUERY = {
  terms: ['壊す', '壊れる'],
  options: { primaryTerm: '壊す', primaryBaseForms: ['壊す'] }
};

test('searchPage：分页拼接与全量搜索的歌组顺序、组内命中、命中对象一致', async () => {
  await withVocabDb(async (service) => {
    const full = await service.searchAny(VOCAB_QUERY.terms, VOCAB_QUERY.options);
    assert.equal(full.length, 5);

    const first = await service.searchPage(VOCAB_QUERY.terms, {
      ...VOCAB_QUERY.options,
      targetHits: 2
    });
    assert.equal(first.totalHits, full.length);
    assert.equal(first.totalGroups, 2);
    assert.equal(first.hasMore, true);
    assert.equal(first.nextCursor, '1');
    // 组粒度：第一页整组带入 song-a 的 3 条，因此超过 target=2。
    assert.deepEqual(groupShape(first.hits), [{ songId: 'song-a', times: [1, 2, 3] }]);

    const second = await service.searchPage(VOCAB_QUERY.terms, {
      ...VOCAB_QUERY.options,
      targetHits: 2,
      cursor: first.nextCursor
    });
    assert.equal(second.hasMore, false);
    assert.equal(second.nextCursor, null);
    // 总数是「整次查询」口径，每一页都一样；renderer 的「已显示 X / Y」直接读它。
    assert.equal(second.totalHits, full.length);
    assert.equal(second.totalGroups, 2);
    assert.deepEqual(groupShape(second.hits), [{ songId: 'song-b', times: [1, 2] }]);

    const paged = [...first.hits, ...second.hits];
    assert.deepEqual(groupShape(paged), groupShape(full));
    for (const hit of paged) {
      const expected = full.find((item) => item.songId === hit.songId && item.time === hit.time);
      assert.deepEqual(hit, expected);
    }
  });
});

test('searchPage：非法 / 越界 cursor 与零命中保持总数语义', async () => {
  await withVocabDb(async (service) => {
    const first = await service.searchPage(VOCAB_QUERY.terms, VOCAB_QUERY.options);
    const invalid = await service.searchPage(VOCAB_QUERY.terms, {
      ...VOCAB_QUERY.options,
      cursor: 'not-a-cursor'
    });
    assert.deepEqual(invalid, first);

    const beyond = await service.searchPage(VOCAB_QUERY.terms, {
      ...VOCAB_QUERY.options,
      cursor: '99'
    });
    assert.deepEqual(beyond.hits, []);
    assert.equal(beyond.totalHits, 5);
    assert.equal(beyond.totalGroups, 2);
    assert.equal(beyond.nextCursor, null);
    assert.equal(beyond.hasMore, false);

    const empty = await service.searchPage(['存在しない'], { targetHits: 2 });
    assert.deepEqual(empty, {
      hits: [],
      totalHits: 0,
      totalGroups: 0,
      nextCursor: null,
      hasMore: false
    });
  });
});

test('searchPage：单页覆盖全部结果时 nextCursor 为空', async () => {
  await withVocabDb(async (service) => {
    const page = await service.searchPage(VOCAB_QUERY.terms, {
      ...VOCAB_QUERY.options,
      targetHits: 200
    });
    assert.equal(page.hits.length, 5);
    assert.equal(page.totalHits, 5);
    assert.equal(page.totalGroups, 2);
    assert.equal(page.nextCursor, null);
    assert.equal(page.hasMore, false);
    assert.deepEqual(
      groupShape(page.hits),
      groupShape(await service.searchAny(VOCAB_QUERY.terms, VOCAB_QUERY.options))
    );
  });
});

test('searchRawPage：原文分页拼接与全量搜索一致，tokens 为空、matches 只在当前页计算', async () => {
  await withRawDb(async (service) => {
    const full = await service.searchRaw('君');
    assert.equal(full.length, 5);

    const first = await service.searchRawPage('君', { targetHits: 2 });
    assert.equal(first.totalHits, 5);
    assert.equal(first.totalGroups, 2);
    assert.equal(first.hasMore, true);
    assert.deepEqual(groupShape(first.hits), [{ songId: 'song-r1', times: [1, 2, 3] }]);
    assert.ok(first.hits.every((hit) => hit.tokens.length === 0));
    assert.deepEqual(first.hits[0].matches, [{ start: 0, end: 1 }]);
    assert.equal(first.hits[2].mediaKind, 'video');

    const second = await service.searchRawPage('君', {
      targetHits: 2,
      cursor: first.nextCursor
    });
    assert.deepEqual(groupShape(second.hits), [{ songId: 'song-r2', times: [1, 2] }]);
    assert.equal(second.hasMore, false);
    assert.equal(second.totalHits, full.length, '原文分页的总数也是整次查询口径');

    const paged = [...first.hits, ...second.hits];
    assert.deepEqual(groupShape(paged), groupShape(full));
    for (const hit of paged) {
      const expected = full.find((item) => item.songId === hit.songId && item.time === hit.time);
      assert.deepEqual(hit, expected);
    }
  });
});

test('searchPage / searchRawPage：库不可用与 SQL 失败仍抛 SearchQueryError', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-search-paging-err-'));
  try {
    const missing = new SqliteSearchService({ dbPath: path.join(dir, 'no-such-dir', 'nope.sqlite') });
    await assert.rejects(
      () => missing.searchPage(['壊す']),
      (error: unknown) => error instanceof SearchQueryError && error.code === 'db_unavailable'
    );
    await assert.rejects(
      () => missing.searchRawPage('君'),
      (error: unknown) => error instanceof SearchQueryError && error.code === 'db_unavailable'
    );

    const emptyPath = path.join(dir, 'empty.sqlite');
    new Database(emptyPath).close();
    const empty = new SqliteSearchService({ dbPath: emptyPath });
    await assert.rejects(
      () => empty.searchPage(['壊す']),
      (error: unknown) => error instanceof SearchQueryError && error.code === 'sql_failed'
    );
    await assert.rejects(
      () => empty.searchRawPage('君'),
      (error: unknown) => error instanceof SearchQueryError && error.code === 'sql_failed'
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
