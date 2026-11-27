/**
 * 本地 LRC 时间轴文件层的临时夹具回归（ADR-0069）。
 * 不触真实曲库根；DB 只建最小 song_state 表。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

import {
  clearLyricsTimelineUndoForTests,
  editLyricsFile,
  undoLyricsFile
} from '../src/main/services/lyricsTimelineFileEditor.ts';
import { readGrammarSidecar } from '../src/main/services/grammarSidecar.ts';
import { clearPathCaches } from '../src/main/services/fileResolver.ts';
import { closeIndexReadDbs } from '../src/main/services/indexDb.ts';
import { LyricsTimelineServiceError } from '../src/main/services/lyricsTimelineErrors.ts';
import { LrcTimelineEditError } from '@okashi/lyric-parser';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_ROOT = path.resolve(HERE, '../../../tests/fixtures/lyrics-grammar/ja-cross-line');

function fingerprint(buffer) {
  return `sha256:${createHash('sha256').update(buffer).digest('hex')}`;
}

async function createFixture() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'okashi-lyrics-timeline-'));
  const musicDir = path.join(dir, 'library');
  await mkdir(musicDir, { recursive: true });
  const lrc = await readFile(path.join(FIXTURE_ROOT, 'source.lrc'), 'utf8');
  const sidecar = await readFile(path.join(FIXTURE_ROOT, 'sidecar.json'), 'utf8');
  const textPath = path.join(musicDir, 'source.lrc');
  const sidecarPath = path.join(musicDir, 'source.json');
  await writeFile(textPath, lrc, 'utf8');
  await writeFile(sidecarPath, sidecar, 'utf8');

  const songId = 'Fixture - Japanese Promise';
  const dbPath = path.join(dir, 'index.sqlite');
  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE song_state (
      song_id TEXT PRIMARY KEY,
      text_path TEXT,
      media_kind TEXT NOT NULL DEFAULT 'audio'
    );
  `);
  db.prepare('INSERT INTO song_state (song_id, text_path, media_kind) VALUES (?, ?, ?)').run(songId, textPath, 'audio');
  db.close();

  return {
    dir,
    dbPath,
    songId,
    textPath,
    sidecarPath,
    originalLrc: lrc,
    originalSidecar: sidecar,
    cleanup: async () => {
      closeIndexReadDbs();
      clearPathCaches();
      await rm(dir, { recursive: true, force: true });
    }
  };
}

test('整体偏移只写回 LRC（sidecar 保持只读不变）；撤销恢复旧 LRC', async () => {
  clearLyricsTimelineUndoForTests();
  const fixture = await createFixture();
  try {
    const originalBuffer = Buffer.from(fixture.originalLrc, 'utf8');
    const result = await editLyricsFile(fixture.dbPath, {
      songId: fixture.songId,
      sourceFingerprint: fingerprint(originalBuffer),
      globalDeltaMs: 500
    });
    assert.equal(result.songId, fixture.songId);

    const shiftedLrc = await readFile(fixture.textPath, 'utf8');
    assert.notEqual(shiftedLrc, fixture.originalLrc);
    assert.match(shiftedLrc, /\[00:01\.50\]/);
    assert.equal(await readFile(fixture.sidecarPath, 'utf8'), fixture.originalSidecar);

    const reread = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: fixture.songId });
    assert.equal(reread.status, 'ready');
    if (reread.status === 'ready') {
      assert.equal(reread.alignment, 'full');
    }

    await undoLyricsFile(fixture.dbPath, fixture.songId);
    assert.equal(await readFile(fixture.textPath, 'utf8'), fixture.originalLrc);
    assert.equal(await readFile(fixture.sidecarPath, 'utf8'), fixture.originalSidecar);
  } finally {
    await fixture.cleanup();
  }
});

test('指纹冲突与负数时间拒绝写入，原文件保持不变', async () => {
  clearLyricsTimelineUndoForTests();
  const fixture = await createFixture();
  try {
    await assert.rejects(
      editLyricsFile(fixture.dbPath, {
        songId: fixture.songId,
        sourceFingerprint: `sha256:${'0'.repeat(64)}`,
        globalDeltaMs: 500
      }),
      (error) => error instanceof LyricsTimelineServiceError && error.code === 'conflict' && error.httpStatus === 409
    );
    assert.equal(await readFile(fixture.textPath, 'utf8'), fixture.originalLrc);

    const entry = {
      group: [{ lineIndex: 2, tokenIndex: 0 }],
      targetTimeMs: -1
    };
    await assert.rejects(
      editLyricsFile(fixture.dbPath, {
        songId: fixture.songId,
        sourceFingerprint: fingerprint(Buffer.from(fixture.originalLrc, 'utf8')),
        lineEdits: [entry]
      }),
      (error) => error instanceof LrcTimelineEditError && error.code === 'negative-time'
    );
    assert.equal(await readFile(fixture.textPath, 'utf8'), fixture.originalLrc);
    assert.equal(await readFile(fixture.sidecarPath, 'utf8'), fixture.originalSidecar);
  } finally {
    await fixture.cleanup();
  }
});

test('行时间倒序：sidecar 只读不变，读取端按新 LRC 注入 min/max 起止时间', async () => {
  clearLyricsTimelineUndoForTests();
  const fixture = await createFixture();
  try {
    await editLyricsFile(fixture.dbPath, {
      songId: fixture.songId,
      sourceFingerprint: fingerprint(Buffer.from(fixture.originalLrc, 'utf8')),
      lineEdits: [
        {
          group: [{ lineIndex: 3, tokenIndex: 0 }],
          targetTimeMs: 6000
        }
      ]
    });
    assert.equal(await readFile(fixture.sidecarPath, 'utf8'), fixture.originalSidecar);

    const reread = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: fixture.songId });
    assert.equal(reread.status, 'ready');
    if (reread.status === 'ready') {
      assert.equal(reread.alignment, 'full');
      const block = reread.analysis.blocks.find((entry) => entry.blockId === 'b_sentence');
      assert.deepEqual([block.startTimeMs, block.endTimeMs], [1000, 7000]);
    }
  } finally {
    await fixture.cleanup();
  }
});

test('视频条目与在线歌词不进入 LRC 编辑', async () => {
  clearLyricsTimelineUndoForTests();
  const fixture = await createFixture();
  try {
    const db = new Database(fixture.dbPath);
    db.prepare("UPDATE song_state SET media_kind = 'video' WHERE song_id = ?").run(fixture.songId);
    db.close();
    clearPathCaches();

    await assert.rejects(
      editLyricsFile(fixture.dbPath, {
        songId: fixture.songId,
        sourceFingerprint: fingerprint(Buffer.from(fixture.originalLrc, 'utf8')),
        globalDeltaMs: 500
      }),
      (error) => error instanceof LyricsTimelineServiceError && error.code === 'not-editable'
    );

    await assert.rejects(
      editLyricsFile(fixture.dbPath, {
        songId: 'remote:netease:1',
        sourceFingerprint: fingerprint(Buffer.from(fixture.originalLrc, 'utf8')),
        globalDeltaMs: 500
      }),
      (error) => error instanceof LyricsTimelineServiceError && error.code === 'not-editable'
    );
  } finally {
    await fixture.cleanup();
  }
});
