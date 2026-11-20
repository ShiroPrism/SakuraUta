/**
 * 词频统计查询（ADR-0013 / ADR-0071）。
 *
 * 这些测试只构造派生表：曲库范围读 `word_stats_library` + `word_stats_totals`，
 * 播放队列/当前歌曲读 `word_stats_by_song` 并在 service 内聚合。任何回退到
 * `lyric_tokens` 的实时聚合都会让「只放派生表」的夹具失败。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SqliteSearchService } from '../src/index.js';
import { createWordStatsDb, insertBySong, insertLibrary, insertMeta, insertTotals } from './word-stats-fixtures.js';

function seedLibrary(dbPath: string): void {
  const db = createWordStatsDb(dbPath);
  try {
    insertMeta(db);
    insertLibrary(db, [
      {
        posFilter: 'content',
        baseForm: '愛',
        pos: '名詞',
        reading: 'あい',
        initial: 'あ',
        songCount: 2,
        tokenCount: 4
      },
      {
        posFilter: 'content',
        baseForm: '空',
        pos: '名詞',
        reading: 'そら',
        initial: 'そ',
        songCount: 3,
        tokenCount: 3
      },
      {
        posFilter: 'content',
        baseForm: 'する',
        pos: '動詞',
        reading: 'する',
        initial: 'す',
        songCount: 1,
        tokenCount: 3
      },
      {
        posFilter: 'content',
        baseForm: '広い',
        pos: '形容詞',
        reading: 'ひろい',
        initial: 'ひ',
        songCount: 1,
        tokenCount: 2
      },
      {
        posFilter: 'content',
        baseForm: 'ゆっくり',
        pos: '副詞',
        reading: 'ゆっくり',
        initial: 'ゆ',
        songCount: 1,
        tokenCount: 1
      },
      {
        posFilter: 'noun',
        baseForm: '愛',
        pos: '名詞',
        reading: 'あい',
        initial: 'あ',
        songCount: 2,
        tokenCount: 4
      },
      {
        posFilter: 'noun',
        baseForm: '空',
        pos: '名詞',
        reading: 'そら',
        initial: 'そ',
        songCount: 3,
        tokenCount: 3
      },
      {
        posFilter: 'noun',
        baseForm: 'する',
        pos: '名詞',
        reading: 'すれ',
        initial: 'す',
        songCount: 1,
        tokenCount: 1
      },
      {
        posFilter: 'verb',
        baseForm: 'する',
        pos: '動詞',
        reading: 'する',
        initial: 'す',
        songCount: 1,
        tokenCount: 2
      },
      {
        posFilter: 'adjective',
        baseForm: '広い',
        pos: '形容詞',
        reading: 'ひろい',
        initial: 'ひ',
        songCount: 1,
        tokenCount: 2
      },
      {
        posFilter: 'adverb',
        baseForm: 'ゆっくり',
        pos: '副詞',
        reading: 'ゆっくり',
        initial: 'ゆ',
        songCount: 1,
        tokenCount: 1
      },
      {
        posFilter: 'all',
        baseForm: '愛',
        pos: '名詞',
        reading: 'あい',
        initial: 'あ',
        songCount: 2,
        tokenCount: 4
      },
      {
        posFilter: 'all',
        baseForm: '空',
        pos: '名詞',
        reading: 'そら',
        initial: 'そ',
        songCount: 3,
        tokenCount: 3
      },
      {
        posFilter: 'all',
        baseForm: 'する',
        pos: '動詞',
        reading: 'する',
        initial: 'す',
        songCount: 1,
        tokenCount: 3
      },
      {
        posFilter: 'all',
        baseForm: '広い',
        pos: '形容詞',
        reading: 'ひろい',
        initial: 'ひ',
        songCount: 1,
        tokenCount: 2
      },
      {
        posFilter: 'all',
        baseForm: 'ゆっくり',
        pos: '副詞',
        reading: 'ゆっくり',
        initial: 'ゆ',
        songCount: 1,
        tokenCount: 1
      },
      {
        posFilter: 'all',
        baseForm: 'の',
        pos: '助詞',
        reading: 'の',
        initial: 'の',
        songCount: 1,
        tokenCount: 1
      }
    ]);
    insertTotals(db, [
      { posFilter: 'content', initial: '', totalSongs: 3, totalCount: 13, totalWords: 5 },
      { posFilter: 'content', initial: 'あ', totalSongs: 2, totalCount: 4, totalWords: 1 },
      { posFilter: 'content', initial: 'そ', totalSongs: 3, totalCount: 3, totalWords: 1 },
      { posFilter: 'content', initial: 'す', totalSongs: 1, totalCount: 3, totalWords: 1 },
      { posFilter: 'content', initial: 'ひ', totalSongs: 1, totalCount: 2, totalWords: 1 },
      { posFilter: 'content', initial: 'ゆ', totalSongs: 1, totalCount: 1, totalWords: 1 },
      { posFilter: 'noun', initial: '', totalSongs: 3, totalCount: 8, totalWords: 3 },
      { posFilter: 'verb', initial: '', totalSongs: 1, totalCount: 2, totalWords: 1 },
      { posFilter: 'adjective', initial: '', totalSongs: 1, totalCount: 2, totalWords: 1 },
      { posFilter: 'adverb', initial: '', totalSongs: 1, totalCount: 1, totalWords: 1 },
      { posFilter: 'all', initial: '', totalSongs: 3, totalCount: 14, totalWords: 6 },
      { posFilter: 'all', initial: 'の', totalSongs: 1, totalCount: 1, totalWords: 1 }
    ]);
  } finally {
    db.close();
  }
}

async function withLibraryDb(run: (service: SqliteSearchService) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-word-stats-query-'));
  const dbPath = path.join(dir, 'stats.sqlite');
  try {
    seedLibrary(dbPath);
    await run(new SqliteSearchService({ dbPath }));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('曲库范围：总量来自 totals，默认按歌曲数排序，entry 不含 count 别名', () =>
  withLibraryDb(async (service) => {
    const result = await service.wordStats();
    assert.equal(result.totalSongs, 3);
    assert.equal(result.totalCount, 13);
    assert.equal(result.totalWords, 5);
    assert.equal(result.matchedWords, 5);
    assert.equal(result.hasMore, false);

    assert.deepEqual(
      result.entries.map((entry) => [entry.word, entry.songCount, entry.tokenCount]),
      [
        ['空', 3, 3],
        ['愛', 2, 4],
        ['する', 1, 3],
        ['広い', 1, 2],
        ['ゆっくり', 1, 1]
      ]
    );
    assert.equal(result.entries[1].reading, 'あい');
    assert.equal(result.entries[1].pos, '名詞');
    assert.ok(!('count' in result.entries[0]), 'WordStatEntry 不得再有 count 兼容别名');
  }));

test('曲库范围：tokenCount 排序优先次数、次键歌曲数；分页 hasMore/matchedWords 正确', () =>
  withLibraryDb(async (service) => {
    const first = await service.wordStats({ sort: 'tokenCount', limit: 2 });
    assert.deepEqual(
      first.entries.map((entry) => entry.word),
      ['愛', '空']
    );
    assert.equal(first.hasMore, true);
    assert.equal(first.matchedWords, 5);

    const second = await service.wordStats({ sort: 'tokenCount', limit: 2, offset: 2 });
    assert.deepEqual(
      second.entries.map((entry) => entry.word),
      ['する', '広い']
    );
    assert.equal(second.hasMore, true);

    const last = await service.wordStats({ sort: 'tokenCount', limit: 2, offset: 4 });
    assert.deepEqual(
      last.entries.map((entry) => entry.word),
      ['ゆっくり']
    );
    assert.equal(last.hasMore, false);
  }));

test('曲库范围：initial 同时筛选列表与 totals', () =>
  withLibraryDb(async (service) => {
    const result = await service.wordStats({ initial: 'あ' });
    assert.equal(result.totalSongs, 2);
    assert.equal(result.totalCount, 4);
    assert.equal(result.totalWords, 1);
    assert.equal(result.matchedWords, 1);
    assert.deepEqual(
      result.entries.map((entry) => entry.word),
      ['愛']
    );

    const none = await service.wordStats({ initial: 'か' });
    assert.equal(none.totalSongs, 0);
    assert.equal(none.totalCount, 0);
    assert.equal(none.totalWords, 0);
    assert.equal(none.matchedWords, 0);
    assert.deepEqual(none.entries, []);
  }));

test('曲库范围：posFilter 选用对应口径的物化词表与汇总', () =>
  withLibraryDb(async (service) => {
    const noun = await service.wordStats({ posFilter: 'noun' });
    assert.equal(noun.totalCount, 8);
    assert.equal(noun.totalWords, 3);
    assert.equal(noun.entries.find((entry) => entry.word === 'する')?.tokenCount, 1);

    const verb = await service.wordStats({ posFilter: 'verb' });
    assert.deepEqual(
      verb.entries.map((entry) => [entry.word, entry.tokenCount]),
      [['する', 2]]
    );

    const all = await service.wordStats({ posFilter: 'all' });
    assert.equal(all.totalCount, 14);
    assert.equal(all.totalWords, 6);
    assert.ok(all.entries.some((entry) => entry.word === 'の'));
  }));

test('曲库范围：singleOnly 只筛列表，不改变汇总与占比分母', () =>
  withLibraryDb(async (service) => {
    const result = await service.wordStats({ singleOnly: true });
    assert.equal(result.totalSongs, 3, 'singleOnly 不得改变 totalSongs');
    assert.equal(result.totalCount, 13, 'singleOnly 不得改变 totalCount');
    assert.equal(result.totalWords, 5, 'singleOnly 不得改变 totalWords');
    assert.equal(result.matchedWords, 1, 'matchedWords 应用全部筛选');
    assert.deepEqual(
      result.entries.map((entry) => [entry.word, entry.tokenCount]),
      [['ゆっくり', 1]]
    );

    const withInitial = await service.wordStats({ initial: 'あ', singleOnly: true });
    assert.equal(withInitial.totalCount, 4, 'initial 汇总忽略 singleOnly');
    assert.equal(withInitial.matchedWords, 0);
    assert.deepEqual(withInitial.entries, []);
  }));

test('曲库范围：默认分页 500 条', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-word-stats-page-'));
  const dbPath = path.join(dir, 'stats.sqlite');
  try {
    const db = createWordStatsDb(dbPath);
    try {
      insertMeta(db);
      const rows = Array.from({ length: 600 }, (_, index) => ({
        posFilter: 'content',
        baseForm: `word-${String(index).padStart(3, '0')}`,
        pos: '名詞',
        reading: `わーど${index}`,
        initial: 'わ',
        songCount: 1,
        tokenCount: 600 - index
      }));
      insertLibrary(db, rows);
      insertTotals(db, [
        { posFilter: 'content', initial: '', totalSongs: 1, totalCount: 180300, totalWords: 600 },
        { posFilter: 'content', initial: 'わ', totalSongs: 1, totalCount: 180300, totalWords: 600 }
      ]);
    } finally {
      db.close();
    }

    const result = await new SqliteSearchService({ dbPath }).wordStats();
    assert.equal(result.entries.length, 500);
    assert.equal(result.matchedWords, 600);
    assert.equal(result.hasMore, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('播放队列：只读 by_song 并在 JS 聚合众数/歌曲并集/首字', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-word-stats-playlist-'));
  const dbPath = path.join(dir, 'stats.sqlite');
  try {
    const db = createWordStatsDb(dbPath);
    try {
      insertMeta(db);
      insertBySong(db, [
        { songId: 'song-a', baseForm: '愛', pos: '名詞', reading: 'あい', tokenCount: 2 },
        { songId: 'song-a', baseForm: '愛', pos: '名詞', reading: 'かなた', tokenCount: 1 },
        { songId: 'song-a', baseForm: 'する', pos: '動詞', reading: 'する', tokenCount: 2 },
        { songId: 'song-a', baseForm: 'する', pos: '名詞', reading: 'すれ', tokenCount: 1 },
        { songId: 'song-b', baseForm: '愛', pos: '名詞', reading: 'あい', tokenCount: 1 },
        { songId: 'song-b', baseForm: 'ゆっくり', pos: '副詞', reading: 'ゆっくり', tokenCount: 1 },
        { songId: 'song-c', baseForm: '空', pos: '名詞', reading: 'そら', tokenCount: 9 }
      ]);
    } finally {
      db.close();
    }

    const service = new SqliteSearchService({ dbPath });
    const result = await service.wordStats({ songIds: ['song-a', 'song-b'] });
    assert.equal(result.totalSongs, 2);
    assert.equal(result.totalCount, 8);
    assert.equal(result.totalWords, 3);
    assert.deepEqual(
      result.entries.map((entry) => [entry.word, entry.songCount, entry.tokenCount, entry.reading, entry.pos]),
      [
        ['愛', 2, 4, 'あい', '名詞'],
        ['する', 1, 3, 'する', '動詞'],
        ['ゆっくり', 1, 1, 'ゆっくり', '副詞']
      ]
    );

    const initial = await service.wordStats({ songIds: ['song-a', 'song-b'], initial: 'あ' });
    assert.equal(initial.totalSongs, 2);
    assert.equal(initial.totalCount, 4);
    assert.equal(initial.totalWords, 1);
    assert.deepEqual(
      initial.entries.map((entry) => entry.word),
      ['愛']
    );

    const single = await service.wordStats({ songIds: ['song-a', 'song-b'], singleOnly: true });
    assert.equal(single.totalCount, 8, 'singleOnly 不改变队列汇总');
    assert.equal(single.totalWords, 3);
    assert.equal(single.matchedWords, 1);
    assert.deepEqual(
      single.entries.map((entry) => entry.word),
      ['ゆっくり']
    );

    const verb = await service.wordStats({ songIds: ['song-a', 'song-b'], posFilter: 'verb' });
    assert.equal(verb.totalCount, 2);
    assert.deepEqual(
      verb.entries.map((entry) => [entry.word, entry.tokenCount]),
      [['する', 2]]
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('当前歌曲：单个 songId 走同一 by_song 聚合路径', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-word-stats-media-'));
  const dbPath = path.join(dir, 'stats.sqlite');
  try {
    const db = createWordStatsDb(dbPath);
    try {
      insertMeta(db);
      insertBySong(db, [
        { songId: 'song-a', baseForm: '愛', pos: '名詞', reading: 'あい', tokenCount: 2 },
        { songId: 'song-a', baseForm: '愛', pos: '名詞', reading: 'かなた', tokenCount: 2 },
        { songId: 'song-a', baseForm: 'する', pos: '動詞', reading: 'する', tokenCount: 3 },
        { songId: 'song-b', baseForm: '愛', pos: '名詞', reading: 'あい', tokenCount: 9 }
      ]);
    } finally {
      db.close();
    }

    const result = await new SqliteSearchService({ dbPath }).wordStats({ songIds: ['song-a'] });
    assert.equal(result.totalSongs, 1);
    assert.equal(result.totalCount, 7);
    assert.equal(result.totalWords, 2);
    assert.deepEqual(
      result.entries.map((entry) => [entry.word, entry.songCount, entry.tokenCount, entry.reading]),
      [
        ['愛', 1, 4, 'あい'],
        ['する', 1, 3, 'する']
      ]
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('播放队列：500 首聚合保持精确歌曲数', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-word-stats-queue-'));
  const dbPath = path.join(dir, 'stats.sqlite');
  try {
    const db = createWordStatsDb(dbPath);
    try {
      insertMeta(db);
      const songIds = Array.from({ length: 500 }, (_, index) => `song-${index}`);
      insertBySong(
        db,
        songIds.map((songId) => ({
          songId,
          baseForm: '単語',
          pos: '名詞',
          reading: 'たんご',
          tokenCount: 1
        }))
      );
    } finally {
      db.close();
    }

    const result = await new SqliteSearchService({ dbPath }).wordStats({ songIds: songIdsOf(500) });
    assert.equal(result.totalSongs, 500);
    assert.equal(result.totalCount, 500);
    assert.equal(result.totalWords, 1);
    assert.deepEqual(
      result.entries.map((entry) => [entry.word, entry.songCount, entry.tokenCount]),
      [['単語', 500, 500]]
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

function songIdsOf(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `song-${index}`);
}

test('曲库范围：只有 lyric_tokens 的旧库不会触发实时聚合', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-word-stats-derived-only-'));
  const dbPath = path.join(dir, 'stats.sqlite');
  try {
    const db = createWordStatsDb(dbPath);
    try {
      insertMeta(db);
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
        INSERT INTO song_lyrics (id, song_id, timestamp, original_text) VALUES (1, 'song-a', 1, '愛');
        INSERT INTO lyric_tokens VALUES (1, 0, '愛', 'あい', '愛', '名詞', 'ja');
      `);
    } finally {
      db.close();
    }

    const result = await new SqliteSearchService({ dbPath }).wordStats();
    assert.deepEqual(result.entries, []);
    assert.equal(result.totalWords, 0);
    assert.equal(result.totalCount, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
