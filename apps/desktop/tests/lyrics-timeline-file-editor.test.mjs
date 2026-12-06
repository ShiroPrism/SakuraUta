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

import { SUTA_BUNDLE_FORMAT_VERSION, SUTA_BUNDLE_SCHEMA, parseSutaContainer, serializeSutaBundle } from '@okashi/core';
import {
  clearLyricsTimelineUndoForTests,
  editLyricsFile,
  editSutaAudioSources,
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

function assertHalfCompactSuta(raw) {
  assert.equal(raw.includes('\r'), false, 'UTF-8 .suta 必须使用 LF 换行');
  assert.equal(raw.endsWith('\n'), true, '.suta 末尾必须保留 LF');
  const lrcBlock = raw.match(/^ {2}"lrc": \[\n([\s\S]*?)\n {2}\],$/m);
  assert.ok(lrcBlock, '.suta 必须保留逐行 lrc 数组');
  const lrcLines = lrcBlock[1].split('\n');
  assert.ok(lrcLines.length > 0);
  assert.ok(
    lrcLines.every((line) => line.startsWith('    "')),
    'lrc 每条必须独占一行并保留 4 空格缩进'
  );

  const audioSourcesLine = raw.split('\n').find((line) => line.startsWith('  "audioSources": '));
  assert.ok(audioSourcesLine, '.suta 必须保留 audioSources');
  assert.match(audioSourcesLine, /^ {2}"audioSources": \{.*\},$/u, 'audioSources 必须序列化为单行紧凑 JSON');

  const grammarLine = raw.split('\n').find((line) => line.startsWith('  "grammar": '));
  assert.ok(grammarLine, '.suta 必须包含 grammar');
  assert.match(grammarLine, /^ {2}"grammar": \{.*\}$/u, 'grammar 必须序列化为单行紧凑 JSON');
}

async function createFixture({ asSuta = false } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'okashi-lyrics-timeline-'));
  const musicDir = path.join(dir, 'library');
  await mkdir(musicDir, { recursive: true });
  const lrc = await readFile(path.join(FIXTURE_ROOT, 'source.lrc'), 'utf8');
  const sidecar = await readFile(path.join(FIXTURE_ROOT, 'sidecar.json'), 'utf8');
  const parsedSidecar = JSON.parse(sidecar);
  const textPath = path.join(musicDir, asSuta ? 'source.suta' : 'source.lrc');
  const originalAudioSources = asSuta
    ? {
        youtube: ['  https://youtu.be/Y_I_NOHVwzI  '],
        empty_platform: []
      }
    : undefined;
  const initialContent = asSuta
    ? serializeSutaBundle({
        schema: SUTA_BUNDLE_SCHEMA,
        formatVersion: SUTA_BUNDLE_FORMAT_VERSION,
        ...(originalAudioSources ? { audioSources: originalAudioSources } : {}),
        lrc: lrc.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n'),
        grammar: parsedSidecar
      })
    : lrc;
  await writeFile(textPath, initialContent, 'utf8');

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
    originalLrc: lrc,
    originalContent: initialContent,
    originalAudioSources,
    originalGrammar: parsedSidecar,
    cleanup: async () => {
      closeIndexReadDbs();
      clearPathCaches();
      await rm(dir, { recursive: true, force: true });
    }
  };
}

test('普通 LRC：整体偏移写回 LRC，撤销恢复旧 LRC', async () => {
  clearLyricsTimelineUndoForTests();
  const fixture = await createFixture({ asSuta: false });
  try {
    const originalBuffer = Buffer.from(fixture.originalContent, 'utf8');
    const result = await editLyricsFile(fixture.dbPath, {
      songId: fixture.songId,
      sourceFingerprint: fingerprint(originalBuffer),
      globalDeltaMs: 500
    });
    assert.equal(result.songId, fixture.songId);

    const shiftedLrc = await readFile(fixture.textPath, 'utf8');
    assert.notEqual(shiftedLrc, fixture.originalContent);
    assert.match(shiftedLrc, /\[00:01\.50\]/);

    await undoLyricsFile(fixture.dbPath, fixture.songId);
    assert.equal(await readFile(fixture.textPath, 'utf8'), fixture.originalContent);
  } finally {
    await fixture.cleanup();
  }
});

test('.suta 学习包：整体偏移只更新内嵌 lrc（grammar 不变），重锚 full 且撤销逐字节恢复', async () => {
  clearLyricsTimelineUndoForTests();
  const fixture = await createFixture({ asSuta: true });
  try {
    const originalBuffer = Buffer.from(fixture.originalContent, 'utf8');
    const result = await editLyricsFile(fixture.dbPath, {
      songId: fixture.songId,
      sourceFingerprint: fingerprint(originalBuffer),
      globalDeltaMs: 500
    });
    assert.equal(result.songId, fixture.songId);

    const updatedRaw = await readFile(fixture.textPath, 'utf8');
    assertHalfCompactSuta(updatedRaw);
    const updatedContainer = parseSutaContainer(updatedRaw);
    assert.equal(updatedContainer.ok, true);
    if (!updatedContainer.ok) return;
    assert.match(updatedContainer.lrcText, /\[00:01\.50\]/);
    assert.deepEqual(JSON.parse(updatedRaw).audioSources, fixture.originalAudioSources);
    assert.deepEqual(updatedContainer.rawAudioSources, fixture.originalAudioSources);
    assert.deepEqual(updatedContainer.audioSources, {
      youtube: ['https://youtu.be/Y_I_NOHVwzI']
    });
    assert.deepEqual(updatedContainer.rawGrammar, fixture.originalGrammar);

    const reread = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: fixture.songId });
    assert.equal(reread.status, 'ready');
    if (reread.status === 'ready') {
      assert.equal(reread.alignment, 'full');
    }

    await undoLyricsFile(fixture.dbPath, fixture.songId);
    assert.equal(await readFile(fixture.textPath, 'utf8'), fixture.originalContent);
  } finally {
    await fixture.cleanup();
  }
});

test('指纹冲突与负数时间拒绝写入，原文件保持不变', async () => {
  clearLyricsTimelineUndoForTests();
  const fixture = await createFixture({ asSuta: true });
  try {
    await assert.rejects(
      editLyricsFile(fixture.dbPath, {
        songId: fixture.songId,
        sourceFingerprint: `sha256:${'0'.repeat(64)}`,
        globalDeltaMs: 500
      }),
      (error) => error instanceof LyricsTimelineServiceError && error.code === 'conflict' && error.httpStatus === 409
    );
    assert.equal(await readFile(fixture.textPath, 'utf8'), fixture.originalContent);

    const entry = {
      group: [{ lineIndex: 2, tokenIndex: 0 }],
      targetTimeMs: -1
    };
    await assert.rejects(
      editLyricsFile(fixture.dbPath, {
        songId: fixture.songId,
        sourceFingerprint: fingerprint(Buffer.from(fixture.originalContent, 'utf8')),
        lineEdits: [entry]
      }),
      (error) => error instanceof LrcTimelineEditError && error.code === 'negative-time'
    );
    assert.equal(await readFile(fixture.textPath, 'utf8'), fixture.originalContent);
  } finally {
    await fixture.cleanup();
  }
});

test('.suta 行时间倒序：grammar 保持不变，读取端按新 LRC 注入 min/max 起止时间', async () => {
  clearLyricsTimelineUndoForTests();
  const fixture = await createFixture({ asSuta: true });
  try {
    await editLyricsFile(fixture.dbPath, {
      songId: fixture.songId,
      sourceFingerprint: fingerprint(Buffer.from(fixture.originalContent, 'utf8')),
      lineEdits: [
        {
          group: [{ lineIndex: 3, tokenIndex: 0 }],
          targetTimeMs: 6000
        }
      ]
    });
    const updatedRaw = await readFile(fixture.textPath, 'utf8');
    assertHalfCompactSuta(updatedRaw);
    const updatedContainer = parseSutaContainer(updatedRaw);
    assert.equal(updatedContainer.ok, true);
    if (!updatedContainer.ok) return;
    assert.deepEqual(JSON.parse(updatedRaw).audioSources, fixture.originalAudioSources);
    assert.deepEqual(updatedContainer.rawAudioSources, fixture.originalAudioSources);
    assert.deepEqual(updatedContainer.audioSources, {
      youtube: ['https://youtu.be/Y_I_NOHVwzI']
    });
    assert.deepEqual(updatedContainer.rawGrammar, fixture.originalGrammar);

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

test('.suta 外链编辑：只改写 audioSources（规范化/去重/保留其他键），lrc 与 grammar 不变', async () => {
  clearLyricsTimelineUndoForTests();
  const fixture = await createFixture({ asSuta: true });
  try {
    const db = new Database(fixture.dbPath);
    db.exec('ALTER TABLE song_state ADD COLUMN media_path TEXT; ALTER TABLE song_state ADD COLUMN source_id TEXT;');
    db.prepare('UPDATE song_state SET media_path = ? WHERE song_id = ?').run('C:/music/local.flac', fixture.songId);
    db.close();

    const before = parseSutaContainer(fixture.originalContent);
    const result = await editSutaAudioSources(fixture.dbPath, {
      songId: fixture.songId,
      sourceFingerprint: fingerprint(Buffer.from(fixture.originalContent, 'utf8')),
      netease: ['  https://music.163.com/#/song?id=12345 ', '12345'],
      youtube: []
    });
    assert.equal(result.songId, fixture.songId);

    const raw = await readFile(fixture.textPath, 'utf8');
    const after = parseSutaContainer(raw);
    assert.equal(after.ok, true);
    assert.deepEqual(after.rawAudioSources, {
      netease: ['https://music.163.com/song?id=12345'],
      empty_platform: []
    });
    assert.deepEqual(after.lrcLines, before.lrcLines);
    assert.deepEqual(after.rawGrammar, before.rawGrammar);

    await assert.rejects(
      editSutaAudioSources(fixture.dbPath, {
        songId: fixture.songId,
        sourceFingerprint: fingerprint(Buffer.from(raw, 'utf8')),
        netease: ['not a link'],
        youtube: []
      }),
      (error) => error instanceof LyricsTimelineServiceError && error.code === 'invalid-source'
    );
    await assert.rejects(
      editSutaAudioSources(fixture.dbPath, {
        songId: fixture.songId,
        sourceFingerprint: fingerprint(Buffer.from(fixture.originalContent, 'utf8')),
        netease: [],
        youtube: []
      }),
      (error) => error instanceof LyricsTimelineServiceError && error.code === 'conflict'
    );
  } finally {
    await fixture.cleanup();
  }
});
