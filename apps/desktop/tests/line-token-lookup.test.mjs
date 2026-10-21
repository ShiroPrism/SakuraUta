/**
 * /api/line-tokens 的时间定位查询：精确优先 + 最近行兜底。
 *
 * 环境无关：临时目录里建最小 SQLite 夹具，零网络、零真实曲库。
 * 运行：pnpm check:renderer（由 tests/*.test.mjs 收集）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import {
  findLineRowsAtTime,
  findNearestLineTime,
  resolveLineTokenRows,
  selectJapaneseAndTranslationRows
} from '../src/main/services/lineTokenLookup.ts';

const createDb = async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-line-token-lookup-'));
  const db = new Database(path.join(dir, 'fixture.sqlite'));
  db.exec(`
    CREATE TABLE song_lyrics (
      id INTEGER PRIMARY KEY,
      song_id TEXT NOT NULL,
      timestamp REAL NOT NULL,
      original_text TEXT NOT NULL
    );
  `);
  return { dir, db };
};

const insertLine = (db, songId, time, text) => {
  db.prepare('INSERT INTO song_lyrics (song_id, timestamp, original_text) VALUES (?, ?, ?)').run(
    songId,
    time,
    text
  );
};

test('精确时间命中：返回该行', async () => {
  const { dir, db } = await createDb();
  try {
    insertLine(db, 'song/a', 10.0, '君を想う');
    insertLine(db, 'song/b', 10.0, '別の歌');

    assert.equal(findNearestLineTime(db, 'song/a', 10.0), 10.0);
    const rows = findLineRowsAtTime(db, 'song/a', 10.0);
    assert.equal(rows.length, 1);
    assert.equal(selectJapaneseAndTranslationRows(rows).japaneseRow.raw_text, '君を想う');
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('162.8 落在两行之间：退到最近行 163.815', async () => {
  const { dir, db } = await createDb();
  try {
    insertLine(db, 'song/a', 160.0, '前の行');
    insertLine(db, 'song/a', 163.815, '君を想う');
    insertLine(db, 'song/a', 167.0, '次の行');

    assert.equal(findNearestLineTime(db, 'song/a', 162.8), 163.815);
    const rows = findLineRowsAtTime(db, 'song/a', 163.815);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].raw_text, '君を想う');
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('handleLineTokens 的生产定位路径：162.8 → 163.815，并配对日文 + 译文', async () => {
  const { dir, db } = await createDb();
  try {
    insertLine(db, 'song/a', 160.0, '前の行');
    insertLine(db, 'song/a', 163.815, '君を想う');
    insertLine(db, 'song/a', 163.815, 'I miss you');
    insertLine(db, 'song/a', 167.0, '次の行');

    const selected = resolveLineTokenRows(db, 'song/a', 162.8);
    assert.ok(selected, '最近行兜底必须返回目标行组，而不是 null/404');
    assert.equal(selected.lineTime, 163.815, '生产路径必须选最近行 163.815');
    assert.equal(selected.japaneseRow.time, 163.815);
    assert.equal(selected.japaneseRow.raw_text, '君を想う', '日文行必须是同时间戳组中含假名的那条');
    assert.equal(selected.translationRow?.raw_text, 'I miss you', '译文必须来自同一目标时间戳');
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('同时间戳日文 + 译文：日文选含假名行，译文选另一条不含假名的行', async () => {
  const { dir, db } = await createDb();
  try {
    insertLine(db, 'song/a', 20.0, 'I miss you');
    insertLine(db, 'song/a', 20.0, '君を想う');

    const rows = findLineRowsAtTime(db, 'song/a', 20.0);
    const selected = selectJapaneseAndTranslationRows(rows);
    assert.equal(selected.japaneseRow.raw_text, '君を想う');
    assert.equal(selected.translationRow?.raw_text, 'I miss you');
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('空库 / 无该歌曲行：返回 null', async () => {
  const { dir, db } = await createDb();
  try {
    assert.equal(findNearestLineTime(db, 'song/missing', 1.0), null);
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('时间早于第一行：最近行语义返回第一行', async () => {
  const { dir, db } = await createDb();
  try {
    insertLine(db, 'song/a', 100.0, '最初の行');
    insertLine(db, 'song/a', 120.0, '次の行');

    assert.equal(findNearestLineTime(db, 'song/a', 1.0), 100.0);
    assert.equal(findLineRowsAtTime(db, 'song/a', 100.0)[0]?.raw_text, '最初の行');
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
