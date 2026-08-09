import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { SqliteIndexer, scanSongFiles } from '../src/index.js';
import { StubJpNlpAnalyzer } from '@okashi/jp-nlp';

const LRC_TWO_LINES = `[00:01.00]最初の行
[00:02.50]二番目の行
`;

const LRC_THREE_LINES = `[00:01.00]最初の行
[00:02.50]二番目の行
[00:04.00]三番目の行
`;

async function makeLibrary(): Promise<{ dir: string; dbPath: string; lrcPath: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-indexer-test-'));
  await writeFile(path.join(dir, 'song1.mp3'), Buffer.from('dummy-audio-bytes'));
  const lrcPath = path.join(dir, 'song1.lrc');
  await writeFile(lrcPath, LRC_TWO_LINES, 'utf8');
  // 无配对音频的歌词文件：扫描层应忽略（当前语义，见 audit F 清单「无音频不入库」）。
  await writeFile(path.join(dir, 'orphan.lrc'), '[00:01.00]孤立\n', 'utf8');
  return { dir, dbPath: path.join(dir, 'test.sqlite'), lrcPath };
}

function makeIndexer(dir: string, dbPath: string): SqliteIndexer {
  return new SqliteIndexer({
    dbPath,
    libraryDir: dir,
    analyzer: new StubJpNlpAnalyzer()
  });
}

function readDuration(dbPath: string, songId: string): number | undefined {
  const db = new Database(dbPath);
  try {
    const row = db.prepare('SELECT duration_sec FROM song_state WHERE song_id = ?').get(songId) as
      { duration_sec: number | null } | undefined;
    return row ? Number(row.duration_sec ?? 0) : undefined;
  } finally {
    db.close();
  }
}

function countRows(dbPath: string, table: string): number {
  const db = new Database(dbPath);
  try {
    const row = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number };
    return Number(row.n);
  } finally {
    db.close();
  }
}

test('scanSongFiles 只收录音频+LRC 配对', async () => {
  const { dir } = await makeLibrary();
  try {
    const songs = await scanSongFiles({ audioDir: dir, lyricsDir: dir });
    assert.equal(songs.length, 1);
    assert.ok(songs[0].songId.includes('song1'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('index 建库：行级与 token 级数据入库，duration 初始为 0', async () => {
  const { dir, dbPath } = await makeLibrary();
  try {
    const summary = await makeIndexer(dir, dbPath).index();
    assert.equal(summary.scannedSongs, 1);
    assert.equal(summary.indexedSongs, 1);
    assert.equal(countRows(dbPath, 'song_lyrics'), 2);
    assert.ok(countRows(dbPath, 'lyric_tokens') >= 2);
    const songId = (await scanSongFiles({ audioDir: dir, lyricsDir: dir }))[0].songId;
    assert.equal(readDuration(dbPath, songId), 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('rebuild 保留已有歌曲时长（ADR-0011 Phase 1 回归）', async () => {
  const { dir, dbPath } = await makeLibrary();
  try {
    const indexer = makeIndexer(dir, dbPath);
    await indexer.index();
    const songId = (await scanSongFiles({ audioDir: dir, lyricsDir: dir }))[0].songId;

    // 模拟 backfill / PUT /api/song-duration 写入的时长缓存（ADR-0004）。
    const db = new Database(dbPath);
    db.prepare('UPDATE song_state SET duration_sec = ? WHERE song_id = ?').run(213.5, songId);
    db.close();

    await indexer.rebuild();

    assert.equal(readDuration(dbPath, songId), 213.5, 'rebuild 不得清零歌曲时长');
    assert.equal(countRows(dbPath, 'song_lyrics'), 2, '歌词行应完整重建');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('index 增量：仅 LRC 变更时保留时长；歌词内容更新生效', async () => {
  const { dir, dbPath, lrcPath } = await makeLibrary();
  try {
    const indexer = makeIndexer(dir, dbPath);
    await indexer.index();
    const songId = (await scanSongFiles({ audioDir: dir, lyricsDir: dir }))[0].songId;

    const db = new Database(dbPath);
    db.prepare('UPDATE song_state SET duration_sec = ? WHERE song_id = ?').run(180, songId);
    db.close();

    await writeFile(lrcPath, LRC_THREE_LINES, 'utf8');
    const summary = await indexer.index();

    assert.equal(summary.indexedSongs, 1, 'LRC mtime 变化应触发重索引');
    assert.equal(readDuration(dbPath, songId), 180, '音频未变时不得清零时长');
    assert.equal(countRows(dbPath, 'song_lyrics'), 3);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('index 增量：删除文件后记录随之移除', async () => {
  const { dir, dbPath } = await makeLibrary();
  try {
    const indexer = makeIndexer(dir, dbPath);
    await indexer.index();
    assert.equal(countRows(dbPath, 'song_state'), 1);

    await rm(path.join(dir, 'song1.mp3'));
    await rm(path.join(dir, 'song1.lrc'));
    const summary = await indexer.index();

    assert.equal(summary.removedSongs, 1);
    assert.equal(countRows(dbPath, 'song_state'), 0);
    assert.equal(countRows(dbPath, 'song_lyrics'), 0);
    assert.equal(countRows(dbPath, 'lyric_tokens'), 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('schema 黄金主：四表列清单是稳定契约', async () => {
  const { dir, dbPath } = await makeLibrary();
  try {
    await makeIndexer(dir, dbPath).index();
    const db = new Database(dbPath);
    try {
      const columnsOf = (table: string): string[] =>
        (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((row) => row.name);

      assert.deepEqual(columnsOf('song_state'), [
        'song_id',
        'lrc_path',
        'audio_path',
        'lrc_mtime_ms',
        'audio_mtime_ms',
        'file_size_bytes',
        'modified_at_ms',
        'duration_sec',
        'updated_at'
      ]);
      assert.deepEqual(columnsOf('song_lyrics'), ['id', 'song_id', 'timestamp', 'original_text']);
      assert.deepEqual(columnsOf('lyric_tokens'), [
        'lyric_id',
        'token_index',
        'surface',
        'reading',
        'base_form',
        'pos',
        'lang'
      ]);
      assert.deepEqual(columnsOf('line_token_cache'), ['text_key', 'tokens_json', 'updated_at']);
    } finally {
      db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
