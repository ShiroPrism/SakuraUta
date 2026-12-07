import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

import {
  MULTI_EXTERNAL_SOURCE_ID,
  NETEASE_EXTERNAL_SOURCE_ID,
  SUTA_BUNDLE_FORMAT_VERSION,
  SUTA_BUNDLE_SCHEMA,
  YOUTUBE_EXTERNAL_SOURCE_ID,
  buildScopedAudioSongId,
  formatExternalMediaRef,
  serializeSutaBundle
} from '@okashi/core';
import { StubNlpAnalyzer } from '@okashi/nlp';
import { SqliteIndexer, scanSongFiles } from '../src/index.js';
import { hashLibraryRoot } from '../src/scanner.js';

async function makeTempDir(): Promise<string> {
  return mkdtemp(path.join(tmpdir(), 'okashi-suta-indexer-'));
}

function readSongStates(
  dbPath: string
): Array<{ song_id: string; text_path: string; media_path: string; source_id: string | null }> {
  const db = new Database(dbPath);
  try {
    return db
      .prepare('SELECT song_id, text_path, media_path, source_id FROM song_state ORDER BY song_id ASC')
      .all() as Array<{ song_id: string; text_path: string; media_path: string; source_id: string | null }>;
  } finally {
    db.close();
  }
}

function readSongLyrics(dbPath: string, songId: string): string[] {
  const db = new Database(dbPath);
  try {
    const rows = db
      .prepare('SELECT original_text FROM song_lyrics WHERE song_id = ? ORDER BY id ASC')
      .all(songId) as Array<{ original_text: string }>;
    return rows.map((row) => row.original_text);
  } finally {
    db.close();
  }
}

test('.suta 学习包：本地音频、外链音源与孤儿跳过语义', async () => {
  const dir = await makeTempDir();
  const dbPath = path.join(dir, 'index.sqlite');
  try {
    await writeFile(path.join(dir, 'local-song.mp3'), Buffer.from('mp3'));
    await writeFile(
      path.join(dir, 'local-song.suta'),
      serializeSutaBundle({
        lrc: ['[00:01.00]青い風'],
        grammar: { schemaVersion: 4 }
      }),
      'utf8'
    );

    await writeFile(
      path.join(dir, 'yt-song.suta'),
      serializeSutaBundle({
        audioSources: {
          youtube: ['not-a-valid-youtube-link', 'https://youtu.be/dQw4w9WgXcQ?si=share', 'https://youtu.be/Y_I_NOHVwzI']
        },
        lrc: ['[00:02.00]光の中へ'],
        grammar: { schemaVersion: 4 }
      }),
      'utf8'
    );

    await writeFile(
      path.join(dir, 'ncm-song.suta'),
      serializeSutaBundle({
        audioSources: {
          netease: ['bad', 'https://music.163.com/song?id=2139365702']
        },
        lrc: ['[00:02.10]星屑'],
        grammar: { schemaVersion: 4 }
      }),
      'utf8'
    );

    await writeFile(
      path.join(dir, 'multi-song.suta'),
      serializeSutaBundle({
        audioSources: {
          netease: ['2139365702'],
          youtube: ['https://youtu.be/Y_I_NOHVwzI']
        },
        lrc: ['[00:02.20]二重奏'],
        grammar: { schemaVersion: 4 }
      }),
      'utf8'
    );

    // 严格单一真相：.suta 内嵌 lrc 即使写了 [yt:...] 但顶层无 audioSources，也不得回退扫描入库
    await writeFile(
      path.join(dir, 'lrc-tag-ignored.suta'),
      serializeSutaBundle({
        lrc: ['[yt:https://youtu.be/Y_I_NOHVwzI]', '[00:02.50]無効フォールバック'],
        grammar: { schemaVersion: 4 }
      }),
      'utf8'
    );

    await writeFile(
      path.join(dir, 'orphan-song.suta'),
      serializeSutaBundle({
        lrc: ['[00:03.00]孤立歌詞'],
        grammar: { schemaVersion: 4 }
      }),
      'utf8'
    );

    const h = hashLibraryRoot(dir);
    const scanned = await scanSongFiles({ audioDirs: [dir], lyricsDirs: [dir] });
    assert.equal(scanned.length, 4);
    assert.deepEqual(
      scanned.map((s) => s.songId),
      [
        buildScopedAudioSongId(h, 'local-song'),
        buildScopedAudioSongId(h, 'multi-song'),
        buildScopedAudioSongId(h, 'ncm-song'),
        buildScopedAudioSongId(h, 'yt-song')
      ]
    );
    assert.equal(scanned[1].sourceId, MULTI_EXTERNAL_SOURCE_ID);
    assert.equal(scanned[1].mediaPath, formatExternalMediaRef({ netease: ['2139365702'], youtube: ['Y_I_NOHVwzI'] }));
    assert.equal(scanned[2].sourceId, NETEASE_EXTERNAL_SOURCE_ID);
    assert.equal(scanned[2].mediaPath, 'netease:2139365702');
    assert.equal(scanned[3].sourceId, YOUTUBE_EXTERNAL_SOURCE_ID);
    assert.equal(
      scanned[3].mediaPath,
      formatExternalMediaRef({ netease: [], youtube: ['dQw4w9WgXcQ', 'Y_I_NOHVwzI'] })
    );

    const indexer = new SqliteIndexer({ dbPath, audioDirs: [dir], analyzer: new StubNlpAnalyzer() });
    const summary = await indexer.index();
    assert.equal(summary.indexedSongs, 4);

    const states = readSongStates(dbPath);
    assert.equal(states.length, 4);
    assert.deepEqual(readSongLyrics(dbPath, buildScopedAudioSongId(h, 'local-song')), ['青い風']);
    assert.deepEqual(readSongLyrics(dbPath, buildScopedAudioSongId(h, 'yt-song')), ['光の中へ']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('.suta 同目录无条件优先于 .lrc，且外层损坏时绝不静默回退 .lrc', async () => {
  const dir = await makeTempDir();
  const dbPath = path.join(dir, 'index.sqlite');
  try {
    // 1. 合法 .suta + 同名 .lrc 并存：只认 .suta
    await writeFile(path.join(dir, 'priority.mp3'), Buffer.from('mp3'));
    await writeFile(path.join(dir, 'priority.lrc'), '[00:01.00]旧的LRC歌词\n', 'utf8');
    await writeFile(
      path.join(dir, 'priority.suta'),
      serializeSutaBundle({
        lrc: ['[00:01.00]学习包里的歌词'],
        grammar: { invalidInnerGrammar: true }
      }),
      'utf8'
    );

    // 2. 损坏外层 .suta + 合法同名 .lrc：跳过且绝不回退
    await writeFile(path.join(dir, 'broken.mp3'), Buffer.from('mp3'));
    await writeFile(path.join(dir, 'broken.lrc'), '[00:01.00]不应该回退读到\n', 'utf8');
    await writeFile(path.join(dir, 'broken.suta'), '{broken json', 'utf8');

    // 3. 版本不支持的 .suta + 合法同名 .lrc：同样不回退
    await writeFile(path.join(dir, 'future.mp3'), Buffer.from('mp3'));
    await writeFile(path.join(dir, 'future.lrc'), '[00:01.00]不应该回退读到\n', 'utf8');
    await writeFile(
      path.join(dir, 'future.suta'),
      JSON.stringify({
        schema: SUTA_BUNDLE_SCHEMA,
        formatVersion: SUTA_BUNDLE_FORMAT_VERSION + 1,
        lrc: ['[00:01.00]未来版本'],
        grammar: {}
      }),
      'utf8'
    );

    const indexer = new SqliteIndexer({ dbPath, audioDirs: [dir], analyzer: new StubNlpAnalyzer() });
    const summary = await indexer.index();
    assert.equal(summary.scannedSongs, 1);
    assert.equal(summary.indexedSongs, 1);

    const h = hashLibraryRoot(dir);
    const states = readSongStates(dbPath);
    assert.equal(states.length, 1);
    assert.equal(states[0].song_id, buildScopedAudioSongId(h, 'priority'));
    assert.equal(path.basename(states[0].text_path), 'priority.suta');
    assert.deepEqual(readSongLyrics(dbPath, buildScopedAudioSongId(h, 'priority')), ['学习包里的歌词']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('同目录由 .lrc 升级为同名 .suta 时，增量索引保持 songId 不变并原位更新', async () => {
  const dir = await makeTempDir();
  const dbPath = path.join(dir, 'index.sqlite');
  try {
    await writeFile(path.join(dir, 'upgrade.mp3'), Buffer.from('mp3'));
    await writeFile(path.join(dir, 'upgrade.lrc'), '[00:01.00]升级前歌词\n', 'utf8');

    const indexer = new SqliteIndexer({ dbPath, audioDirs: [dir], analyzer: new StubNlpAnalyzer() });
    await indexer.index();

    let states = readSongStates(dbPath);
    assert.equal(states.length, 1);
    assert.equal(path.basename(states[0].text_path), 'upgrade.lrc');

    await writeFile(
      path.join(dir, 'upgrade.suta'),
      serializeSutaBundle({
        lrc: ['[00:01.00]升级后学习包歌词'],
        grammar: {}
      }),
      'utf8'
    );

    const second = await indexer.index();
    assert.equal(second.indexedSongs, 1);
    assert.equal(second.removedSongs, 0);

    const h = hashLibraryRoot(dir);
    states = readSongStates(dbPath);
    assert.equal(states.length, 1);
    assert.equal(states[0].song_id, buildScopedAudioSongId(h, 'upgrade'));
    assert.equal(path.basename(states[0].text_path), 'upgrade.suta');
    assert.deepEqual(readSongLyrics(dbPath, buildScopedAudioSongId(h, 'upgrade')), ['升级后学习包歌词']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
