import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

import { SONG_LINES_SQL } from '../src/main/services/songLinesQuery.ts';

test('/api/song-lines 查询按 timestamp, id 稳定排序', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-song-lines-order-'));
  const db = new Database(path.join(dir, 'fixture.sqlite'));
  try {
    db.exec(`
      CREATE TABLE song_lyrics (
        id INTEGER PRIMARY KEY,
        song_id TEXT NOT NULL,
        timestamp REAL NOT NULL,
        original_text TEXT NOT NULL,
        end_sec REAL
      );
    `);
    const insert = db.prepare('INSERT INTO song_lyrics (id, song_id, timestamp, original_text) VALUES (?, ?, ?, ?)');
    // 故意按 id 之外的顺序插入；同时间戳下正文/译文身份只能由 id 顺序恢复。
    insert.run(2, 'song/a', 10, 'translation');
    insert.run(3, 'song/a', 10, 'text');
    insert.run(9, 'song/a', 15, 'middle');
    insert.run(10, 'song/a', 20, 'later');

    const rows = db.prepare(SONG_LINES_SQL).all('song/a');
    assert.deepEqual(
      rows.map((row) => [row.id, row.time, row.raw_text]),
      [
        [2, 10, 'translation'],
        [3, 10, 'text'],
        [9, 15, 'middle'],
        [10, 20, 'later']
      ]
    );
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
