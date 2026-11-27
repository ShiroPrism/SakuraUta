/**
 * 显式错误模型（C6 / 审计 A-08）：查询失败必须抛错，而不是静默成「零命中 / 空结果」。
 *
 * 这些用例是**行为契约**：任何把异常吞成空结果的「优化」都会让界面重新无法区分
 * 「没有匹配」与「查询坏了」——本仓已因静默降级踩过坑（docs/glossary.md「静默降级」）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { WORD_STATS_SCHEMA_VERSION } from '@okashi/core';
import { SearchQueryError, SqliteSearchService } from '../src/index.js';
import { createWordStatsDb, insertMeta } from './word-stats-fixtures.js';

test('库不存在（父目录缺失，无法创建）：searchAny 抛 SearchQueryError(db_unavailable)', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'okashi-search-err-'));
  try {
    const service = new SqliteSearchService({ dbPath: path.join(dir, 'no-such-dir', 'nope.sqlite') });
    await assert.rejects(
      () => service.searchAny(['食べる']),
      (error: unknown) => error instanceof SearchQueryError && error.code === 'db_unavailable'
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('库不存在：wordStats（只读打开）抛 SearchQueryError(db_unavailable)', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'okashi-search-err-'));
  try {
    const service = new SqliteSearchService({ dbPath: path.join(dir, 'nope.sqlite') });
    await assert.rejects(
      () => service.wordStats(),
      (error: unknown) => error instanceof SearchQueryError && error.code === 'db_unavailable'
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('库能打开但缺表：searchAny 抛 sql_failed；wordStats 无 meta 抛 not_ready', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'okashi-search-err-'));
  const dbPath = path.join(dir, 'empty.sqlite');
  try {
    const Database = (await import('better-sqlite3')).default;
    new Database(dbPath).close(); // 建一个空库（无表）

    const service = new SqliteSearchService({ dbPath });
    await assert.rejects(
      () => service.searchAny(['食べる']),
      (error: unknown) => error instanceof SearchQueryError && error.code === 'sql_failed'
    );
    await assert.rejects(
      () => service.wordStats(),
      (error: unknown) => error instanceof SearchQueryError && error.code === 'not_ready'
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('word_stats_meta 版本不符：抛 SearchQueryError(not_ready)', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'okashi-search-err-'));
  const dbPath = path.join(dir, 'stale.sqlite');
  try {
    const db = createWordStatsDb(dbPath);
    insertMeta(db, { version: WORD_STATS_SCHEMA_VERSION - 1 });
    db.close();

    const service = new SqliteSearchService({ dbPath });
    await assert.rejects(
      () => service.wordStats(),
      (error: unknown) => error instanceof SearchQueryError && error.code === 'not_ready'
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('meta 正常但派生表缺失：抛 SearchQueryError(sql_failed)', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'okashi-search-err-'));
  const dbPath = path.join(dir, 'broken.sqlite');
  try {
    const db = createWordStatsDb(dbPath);
    insertMeta(db);
    db.exec('DROP TABLE word_stats_library;');
    db.close();

    const service = new SqliteSearchService({ dbPath });
    await assert.rejects(
      () => service.wordStats(),
      (error: unknown) => error instanceof SearchQueryError && error.code === 'sql_failed'
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('零命中仍是正常返回（不是错误）', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'okashi-search-err-'));
  const dbPath = path.join(dir, 'empty.sqlite');
  try {
    // 建一个只有空表的库：能打开、能查询、没有命中。
    const db = createWordStatsDb(dbPath);
    insertMeta(db);
    db.exec(
      'CREATE TABLE lyric_tokens (lyric_id INTEGER, token_index INTEGER, surface TEXT, base_form TEXT, reading TEXT, pos TEXT, lang TEXT);'
    );
    db.exec(
      "CREATE TABLE song_lyrics (id INTEGER PRIMARY KEY, song_id TEXT, timestamp REAL, original_text TEXT, media_kind TEXT NOT NULL DEFAULT 'audio');"
    );
    db.close();

    const service = new SqliteSearchService({ dbPath });
    assert.deepEqual(await service.searchAny(['食べる']), []);
    const stats = await service.wordStats();
    assert.equal(stats.entries.length, 0);
    assert.equal(stats.totalWords, 0);
    assert.equal(stats.matchedWords, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
