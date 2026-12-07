import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

import {
  MULTI_EXTERNAL_SOURCE_ID,
  NETEASE_EXTERNAL_SOURCE_ID,
  YOUTUBE_EXTERNAL_SOURCE_ID,
  buildScopedAudioSongId,
  formatExternalMediaRef,
  formatYoutubeMediaRef,
  serializeSutaBundle
} from '@okashi/core';
import { StubNlpAnalyzer } from '@okashi/nlp';
import { SqliteIndexer, scanSongFiles } from '../src/index.js';
import { hashLibraryRoot } from '../src/scanner.js';
import { scanLibrary } from '../src/scanner.js';

async function makeTempDir(): Promise<string> {
  return mkdtemp(path.join(tmpdir(), 'okashi-ext-indexer-'));
}

function readSongState(
  dbPath: string,
  songId: string
):
  | {
      song_id: string;
      text_path: string;
      media_path: string;
      source_id: string | null;
      file_size_bytes: number;
      duration_sec: number;
    }
  | undefined {
  const db = new Database(dbPath);
  try {
    return db
      .prepare(
        'SELECT song_id, text_path, media_path, source_id, file_size_bytes, duration_sec FROM song_state WHERE song_id = ?'
      )
      .get(songId) as
      | {
          song_id: string;
          text_path: string;
          media_path: string;
          source_id: string | null;
          file_size_bytes: number;
          duration_sec: number;
        }
      | undefined;
  } finally {
    db.close();
  }
}

function countAllRows(dbPath: string, table: string): number {
  const db = new Database(dbPath);
  try {
    const row = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number };
    return Number(row.n);
  } finally {
    db.close();
  }
}

test('外链音源曲目：仅 .suta 支持网易云/YouTube/双源入库，独立 [yt:] LRC 按孤儿跳过且跳过 backfillDurations', async () => {
  const dir = await makeTempDir();
  const dbPath = path.join(dir, 'index.sqlite');
  try {
    await writeFile(
      path.join(dir, 'standalone-yt.lrc'),
      '[ti:Legacy YT LRC]\n[yt:https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5]\n[00:01.00]旧方式跳过\n',
      'utf8'
    );
    await writeFile(path.join(dir, 'plain-orphan.lrc'), '[00:01.00]孤立歌詞\n', 'utf8');

    await writeFile(
      path.join(dir, 'yt-only.suta'),
      serializeSutaBundle({
        audioSources: { youtube: ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5'] },
        lrc: ['[00:01.00]君が笑う'],
        grammar: { schemaVersion: 4 }
      }),
      'utf8'
    );
    await writeFile(
      path.join(dir, 'ncm-only.suta'),
      serializeSutaBundle({
        audioSources: { netease: ['https://music.163.com/#/song?id=2139365702'] },
        lrc: ['[00:01.00]星が降る'],
        grammar: { schemaVersion: 4 }
      }),
      'utf8'
    );
    await writeFile(
      path.join(dir, 'dual-source.suta'),
      serializeSutaBundle({
        audioSources: {
          netease: ['https://music.163.com/song?id=2139365702', '123456'],
          youtube: ['https://youtu.be/9bZkp7q19f0']
        },
        lrc: ['[00:01.00]夜明け'],
        grammar: { schemaVersion: 4 }
      }),
      'utf8'
    );
    await writeFile(
      path.join(dir, 'invalid-ext.suta'),
      serializeSutaBundle({
        audioSources: {
          netease: ['https://music.163.com/playlist?id=123'],
          youtube: ['not-a-valid-url']
        },
        lrc: ['[00:01.00]無効'],
        grammar: { schemaVersion: 4 }
      }),
      'utf8'
    );

    const h = hashLibraryRoot(dir);
    const scanned = await scanSongFiles({ audioDirs: [dir], lyricsDirs: [dir] });
    assert.deepEqual(
      scanned.map((item) => item.songId),
      [
        buildScopedAudioSongId(h, 'dual-source'),
        buildScopedAudioSongId(h, 'ncm-only'),
        buildScopedAudioSongId(h, 'yt-only')
      ]
    );
    assert.equal(scanned[0].sourceId, MULTI_EXTERNAL_SOURCE_ID);
    assert.equal(
      scanned[0].mediaPath,
      formatExternalMediaRef({ netease: ['2139365702', '123456'], youtube: ['9bZkp7q19f0'] })
    );
    assert.equal(scanned[1].sourceId, NETEASE_EXTERNAL_SOURCE_ID);
    assert.equal(scanned[1].mediaPath, 'netease:2139365702');
    assert.equal(scanned[2].sourceId, YOUTUBE_EXTERNAL_SOURCE_ID);
    assert.equal(scanned[2].mediaPath, formatYoutubeMediaRef('dQw4w9WgXcQ'));

    const indexer = new SqliteIndexer({
      dbPath,
      audioDirs: [dir],
      analyzer: new StubNlpAnalyzer()
    });

    const first = await indexer.index();
    assert.equal(first.scannedSongs, 3);
    assert.equal(first.indexedSongs, 3);
    assert.equal(countAllRows(dbPath, 'song_lyrics'), 3);

    const state = readSongState(dbPath, buildScopedAudioSongId(h, 'dual-source'));
    assert.ok(state);
    assert.equal(state.source_id, MULTI_EXTERNAL_SOURCE_ID);
    assert.equal(state.file_size_bytes, 0);

    // 再次增量索引必须跳过未变更的外链曲目
    const second = await indexer.index();
    assert.equal(second.indexedSongs, 0);
    assert.equal(second.skippedSongs, 3);

    // backfillDurations 必须跳过全部 external:* 外链音源曲目
    const backfill = await indexer.backfillDurations();
    assert.deepEqual(backfill, { filled: 0, failed: 0, total: 0 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('外链音源曲目：本地音频绝对优先，增删本地音频与修改 .suta 音源均原地切换不产生重复条目', async () => {
  const dir = await makeTempDir();
  const dbPath = path.join(dir, 'index.sqlite');
  const audioPath = path.join(dir, 'track.mp3');
  const sutaPath = path.join(dir, 'track.suta');
  try {
    await writeFile(audioPath, Buffer.from('local-mp3-bytes'));
    await writeFile(
      sutaPath,
      serializeSutaBundle({
        audioSources: { youtube: ['dQw4w9WgXcQ'] },
        lrc: ['[00:02.00]光の中へ'],
        grammar: { schemaVersion: 4 }
      }),
      'utf8'
    );

    const indexer = new SqliteIndexer({
      dbPath,
      audioDirs: [dir],
      analyzer: new StubNlpAnalyzer()
    });

    // 1. 本地音频与 .suta 外链并存 → 本地音频优先
    const trackSongId = buildScopedAudioSongId(hashLibraryRoot(dir), 'track');
    await indexer.index();
    let state = readSongState(dbPath, trackSongId);
    assert.ok(state);
    assert.equal(state.source_id, null);
    assert.equal(state.media_path, audioPath);

    // 2. 删除本地音频 → 增量索引切为外链音源
    await unlink(audioPath);
    const afterRemoveAudio = await indexer.index();
    assert.equal(afterRemoveAudio.indexedSongs, 1);
    assert.equal(countAllRows(dbPath, 'song_state'), 1);
    state = readSongState(dbPath, trackSongId);
    assert.ok(state);
    assert.equal(state.source_id, YOUTUBE_EXTERNAL_SOURCE_ID);
    assert.equal(state.media_path, 'youtube:dQw4w9WgXcQ');

    // 3. 更新 .suta 为双平台音源 → 增量索引原地更新 source_id 与 media_path
    await writeFile(
      sutaPath,
      serializeSutaBundle({
        audioSources: {
          netease: ['https://music.163.com/song?id=2139365702'],
          youtube: ['https://youtu.be/9bZkp7q19f0']
        },
        lrc: ['[00:02.00]光の中へ'],
        grammar: { schemaVersion: 4 }
      }),
      'utf8'
    );
    const afterChangeSources = await indexer.index();
    assert.equal(afterChangeSources.indexedSongs, 1);
    assert.equal(countAllRows(dbPath, 'song_state'), 1);
    state = readSongState(dbPath, trackSongId);
    assert.equal(state?.source_id, MULTI_EXTERNAL_SOURCE_ID);
    assert.equal(state?.media_path, 'netease:2139365702;youtube:9bZkp7q19f0');

    // 4. 补回本地音频 → 自动切回本地歌曲
    await writeFile(audioPath, Buffer.from('new-local-mp3-bytes'));
    const afterRestoreAudio = await indexer.index();
    assert.equal(afterRestoreAudio.indexedSongs, 1);
    assert.equal(countAllRows(dbPath, 'song_state'), 1);
    state = readSongState(dbPath, trackSongId);
    assert.equal(state?.source_id, null);
    assert.equal(state?.media_path, audioPath);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('外链音源曲目：歌词根分开配置时只扫描 lyricsDirs，且不可用根目录触发删除豁免', async () => {
  const dir = await makeTempDir();
  const audioDir = path.join(dir, 'audio');
  const lyricsDir = path.join(dir, 'lyrics');
  const dbPath = path.join(dir, 'index.sqlite');
  try {
    await mkdir(audioDir, { recursive: true });
    await mkdir(lyricsDir, { recursive: true });
    await writeFile(
      path.join(audioDir, 'in-audio-dir.suta'),
      serializeSutaBundle({
        audioSources: { youtube: ['dQw4w9WgXcQ'] },
        lrc: ['[00:01.00]無視'],
        grammar: { schemaVersion: 4 }
      }),
      'utf8'
    );
    await writeFile(
      path.join(lyricsDir, 'in-lyrics-dir.suta'),
      serializeSutaBundle({
        audioSources: { netease: ['2139365702'] },
        lrc: ['[00:01.00]有効'],
        grammar: { schemaVersion: 4 }
      }),
      'utf8'
    );

    const outcome = await scanLibrary({ audioDirs: [audioDir], lyricsDirs: [lyricsDir] });
    assert.equal(outcome.songs.length, 1);
    assert.equal(outcome.songs[0].songId, buildScopedAudioSongId(hashLibraryRoot(lyricsDir), 'in-lyrics-dir'));

    const indexer = new SqliteIndexer({
      dbPath,
      audioDirs: [audioDir],
      lyricsDirs: [lyricsDir],
      analyzer: new StubNlpAnalyzer()
    });
    await indexer.index();
    assert.equal(countAllRows(dbPath, 'song_state'), 1);

    await rm(lyricsDir, { recursive: true, force: true });
    const offlineSummary = await indexer.index();
    assert.ok(offlineSummary.unavailableDirs.includes(path.resolve(lyricsDir)));
    assert.equal(offlineSummary.removedSongs, 0);
    assert.equal(countAllRows(dbPath, 'song_state'), 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('空 audioDirs 配合只含外链 .suta 的 lyricsDirs 正常入库（ADR-0085）', async () => {
  const dir = await makeTempDir();
  const dbPath = path.join(dir, 'index.sqlite');
  const lyricsDir = path.join(dir, 'lyrics');
  try {
    await mkdir(lyricsDir, { recursive: true });
    await writeFile(
      path.join(lyricsDir, 'yt-only.suta'),
      serializeSutaBundle({
        audioSources: { youtube: ['https://youtu.be/dQw4w9WgXcQ'] },
        lrc: ['[00:01.00]光の中へ'],
        grammar: { schemaVersion: 4 }
      }),
      'utf8'
    );
    const indexer = new SqliteIndexer({
      dbPath,
      audioDirs: [],
      lyricsDirs: [lyricsDir],
      analyzer: new StubNlpAnalyzer()
    });
    const summary = await indexer.index();
    assert.equal(summary.indexedSongs, 1);
    const songId = buildScopedAudioSongId(hashLibraryRoot(lyricsDir), 'yt-only');
    const state = readSongState(dbPath, songId);
    assert.ok(state);
    assert.equal(state.song_id, songId);
    assert.equal(state.source_id, YOUTUBE_EXTERNAL_SOURCE_ID);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
