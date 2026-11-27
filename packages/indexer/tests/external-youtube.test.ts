import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

import { YOUTUBE_EXTERNAL_SOURCE_ID, formatYoutubeMediaRef } from '@okashi/core';
import { StubNlpAnalyzer } from '@okashi/nlp';
import { SqliteIndexer, scanSongFiles } from '../src/index.js';
import { scanLibrary } from '../src/scanner.js';

async function makeTempDir(): Promise<string> {
  return mkdtemp(path.join(tmpdir(), 'okashi-yt-indexer-'));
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

test('外链音源曲目：纯 [yt:...] LRC 独立入库、非外链或非法声明跳过、增量幂等且跳过 backfillDurations', async () => {
  const dir = await makeTempDir();
  const dbPath = path.join(dir, 'index.sqlite');
  try {
    await writeFile(
      path.join(dir, 'yt-only.lrc'),
      '[ti:YT Song]\n[yt:https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5]\n[00:01.00]君が笑う\n',
      'utf8'
    );
    await writeFile(path.join(dir, 'invalid-yt.lrc'), '[yt:not-a-valid-url]\n[00:01.00]無効\n', 'utf8');
    await writeFile(path.join(dir, 'plain-orphan.lrc'), '[00:01.00]孤立歌詞\n', 'utf8');

    const scanned = await scanSongFiles({ audioDirs: [dir], lyricsDirs: [dir] });
    assert.equal(scanned.length, 1);
    assert.equal(scanned[0].songId, 'yt-only');
    assert.equal(scanned[0].sourceId, YOUTUBE_EXTERNAL_SOURCE_ID);
    assert.equal(scanned[0].mediaPath, formatYoutubeMediaRef('dQw4w9WgXcQ'));

    const indexer = new SqliteIndexer({
      dbPath,
      audioDirs: [dir],
      analyzer: new StubNlpAnalyzer()
    });

    const first = await indexer.index();
    assert.equal(first.scannedSongs, 1);
    assert.equal(first.indexedSongs, 1);
    assert.equal(countAllRows(dbPath, 'song_lyrics'), 1);

    const state = readSongState(dbPath, 'yt-only');
    assert.ok(state);
    assert.equal(state.source_id, YOUTUBE_EXTERNAL_SOURCE_ID);
    assert.equal(state.media_path, 'youtube:dQw4w9WgXcQ');
    assert.equal(state.file_size_bytes, 0);

    // 再次增量索引必须跳过未变更的外链曲目
    const second = await indexer.index();
    assert.equal(second.indexedSongs, 0);
    assert.equal(second.skippedSongs, 1);

    // backfillDurations 必须跳过外链音源曲目（total=0，无 parseFile 报错）
    const backfill = await indexer.backfillDurations();
    assert.deepEqual(backfill, { filled: 0, failed: 0, total: 0 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('外链音源曲目：本地音频绝对优先，增删本地音频与修改 Video ID 均原地切换不产生重复条目', async () => {
  const dir = await makeTempDir();
  const dbPath = path.join(dir, 'index.sqlite');
  const audioPath = path.join(dir, 'track.mp3');
  const lrcPath = path.join(dir, 'track.lrc');
  try {
    await writeFile(audioPath, Buffer.from('local-mp3-bytes'));
    await writeFile(lrcPath, '[yt:dQw4w9WgXcQ]\n[00:02.00]光の中へ\n', 'utf8');

    const indexer = new SqliteIndexer({
      dbPath,
      audioDirs: [dir],
      analyzer: new StubNlpAnalyzer()
    });

    // 1. 本地音频与 [yt:] 并存 → 本地音频优先
    await indexer.index();
    let state = readSongState(dbPath, 'track');
    assert.ok(state);
    assert.equal(state.source_id, null);
    assert.equal(state.media_path, audioPath);

    // 2. 删除本地音频 → 增量索引切为外链音源
    await unlink(audioPath);
    const afterRemoveAudio = await indexer.index();
    assert.equal(afterRemoveAudio.indexedSongs, 1);
    assert.equal(countAllRows(dbPath, 'song_state'), 1);
    state = readSongState(dbPath, 'track');
    assert.ok(state);
    assert.equal(state.source_id, YOUTUBE_EXTERNAL_SOURCE_ID);
    assert.equal(state.media_path, 'youtube:dQw4w9WgXcQ');

    // 3. 修改 LRC 中的 Video ID → 增量索引原地更新 media_path
    await writeFile(lrcPath, '[youtube:https://youtu.be/9bZkp7q19f0]\n[00:02.00]光の中へ\n', 'utf8');
    const afterChangeYt = await indexer.index();
    assert.equal(afterChangeYt.indexedSongs, 1);
    assert.equal(countAllRows(dbPath, 'song_state'), 1);
    state = readSongState(dbPath, 'track');
    assert.equal(state?.media_path, 'youtube:9bZkp7q19f0');

    // 4. 补回本地音频 → 自动切回本地歌曲
    await writeFile(audioPath, Buffer.from('new-local-mp3-bytes'));
    const afterRestoreAudio = await indexer.index();
    assert.equal(afterRestoreAudio.indexedSongs, 1);
    assert.equal(countAllRows(dbPath, 'song_state'), 1);
    state = readSongState(dbPath, 'track');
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
    // 放在 audioDir 的孤立 .lrc 不应入库；放在 lyricsDir 的才入库
    await writeFile(path.join(audioDir, 'in-audio-dir.lrc'), '[yt:dQw4w9WgXcQ]\n[00:01.00]無視\n', 'utf8');
    await writeFile(path.join(lyricsDir, 'in-lyrics-dir.lrc'), '[yt:dQw4w9WgXcQ]\n[00:01.00]有効\n', 'utf8');

    const outcome = await scanLibrary({ audioDirs: [audioDir], lyricsDirs: [lyricsDir] });
    assert.equal(outcome.songs.length, 1);
    assert.equal(outcome.songs[0].songId, 'in-lyrics-dir');

    const indexer = new SqliteIndexer({
      dbPath,
      audioDirs: [audioDir],
      lyricsDirs: [lyricsDir],
      analyzer: new StubNlpAnalyzer()
    });
    await indexer.index();
    assert.equal(countAllRows(dbPath, 'song_state'), 1);

    // 模拟 lyricsDir 临时不可访问（例如移动硬盘断开）→ 删除豁免保护外链记录不被删除
    await rm(lyricsDir, { recursive: true, force: true });
    const offlineSummary = await indexer.index();
    assert.ok(offlineSummary.unavailableDirs.includes(path.resolve(lyricsDir)));
    assert.equal(offlineSummary.removedSongs, 0);
    assert.equal(countAllRows(dbPath, 'song_state'), 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
