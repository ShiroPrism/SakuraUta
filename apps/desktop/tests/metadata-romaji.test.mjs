/**
 * 歌词元信息面板的罗马音口径（ADR-0033）。
 *
 * 必须按 `lyric_tokens` 的 token 边界整词合并，与左侧分词面板同源；
 * 不得复用 `/api/song-lines` 的逐假名单位罗马音。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { readPerTokenRomajiByTime } from '../src/main/services/metadataRomaji.ts';

async function makeDb() {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-metadata-romaji-'));
  const db = new Database(path.join(dir, 'fixture.sqlite'));
  db.exec(`
    CREATE TABLE song_lyrics (
      id INTEGER PRIMARY KEY,
      song_id TEXT NOT NULL,
      timestamp REAL NOT NULL,
      original_text TEXT NOT NULL,
      end_sec REAL
    );
    CREATE TABLE lyric_tokens (
      lyric_id INTEGER NOT NULL,
      token_index INTEGER NOT NULL,
      surface TEXT NOT NULL,
      reading TEXT,
      base_form TEXT NOT NULL,
      pos TEXT
    );
  `);
  return { dir, db };
}

function insertLine(db, songId, id, time, text) {
  db.prepare('INSERT INTO song_lyrics (id, song_id, timestamp, original_text) VALUES (?, ?, ?, ?)').run(
    id,
    songId,
    time,
    text
  );
}

function insertToken(db, lyricId, index, surface, reading, pos = '名詞-普通名詞-一般') {
  db.prepare(
    'INSERT INTO lyric_tokens (lyric_id, token_index, surface, reading, base_form, pos) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(lyricId, index, surface, reading, surface, pos);
}

test('元信息罗马音按词合并，与左侧分词面板同源', async () => {
  const { dir, db } = await makeDb();
  try {
    insertLine(db, 'song/a', 1, 10, '本当のことが わからなくなって');
    insertToken(db, 1, 0, '本当', 'ほんとう');
    insertToken(db, 1, 1, 'の', 'の', '助詞-格助詞');
    insertToken(db, 1, 2, 'こと', 'こと');
    insertToken(db, 1, 3, 'が', 'が', '助詞-格助詞');
    insertToken(db, 1, 4, 'わから', 'わから');
    insertToken(db, 1, 5, 'なく', 'なく');
    insertToken(db, 1, 6, 'なっ', 'なっ');
    insertToken(db, 1, 7, 'て', 'て', '助詞-接続助詞');

    const romaji = readPerTokenRomajiByTime(db, 'song/a');
    assert.equal(romaji['10.000'], 'hontou no koto ga wakara naku na te');
    assert.notEqual(romaji['10.000'], 'ho n to u no ko to ga wa ka ra na ku na t te');
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('没有 token 的行不生成罗马音，不退回逐假名口径', async () => {
  const { dir, db } = await makeDb();
  try {
    insertLine(db, 'song/a', 2, 20, '歌を歌う');
    const romaji = readPerTokenRomajiByTime(db, 'song/a');
    assert.deepEqual(romaji, {});
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('unknown 残渣 token 不参与，避免拼出子串垃圾', async () => {
  const { dir, db } = await makeDb();
  try {
    insertLine(db, 'song/a', 3, 30, '君を想う');
    insertToken(db, 3, 0, '君', 'きみ');
    insertToken(db, 3, 1, 'を', 'を', '助詞-格助詞');
    insertToken(db, 3, 2, '想う', 'おもう');
    insertToken(db, 3, 3, '想', 'そう', 'unknown');

    const romaji = readPerTokenRomajiByTime(db, 'song/a');
    assert.equal(romaji['30.000'], 'kimi wo omou');
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
