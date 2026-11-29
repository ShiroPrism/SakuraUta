/**
 * 歌词元信息来源与 YouTube 标签链接（ADR-0033 修订 / ADR-0077）。
 *
 * 链接只由主进程解析一次：renderer 不自己识别 YouTube 域名，也不把任意标签值
 * 变成可点击外链。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { SUTA_BUNDLE_FORMAT_VERSION, SUTA_BUNDLE_SCHEMA, serializeSutaBundle } from '@okashi/core';
import { parseLrcMetadataContent, readLyricsMetadataFile } from '../src/main/services/fileResolver.ts';
import { closeIndexReadDbs } from '../src/main/services/indexDb.ts';

test('普通 LRC 的 yt / youtube / url 标签均不再解析为可点击外链（ADR-0080 收口至 .suta）', () => {
  const { tags } = parseLrcMetadataContent(
    [
      '[ti:测试]',
      '[yt:https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5]',
      '[youtube:dQw4w9WgXcQ]',
      '[url:https://example.com/not-auto-link]',
      '[00:01.00]一行目'
    ].join('\n')
  );

  assert.equal(tags.find((tag) => tag.key === 'yt')?.href, undefined);
  assert.equal(tags.find((tag) => tag.key === 'youtube')?.href, undefined);
  assert.equal(tags.find((tag) => tag.key === 'url')?.href, undefined);
});

test('本地歌词文件返回 local-file 来源，供文件管理器定位', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-lyrics-source-'));
  const dbPath = path.join(dir, 'fixture.sqlite');
  const lrcPath = path.join(dir, 'source.lrc');
  const db = new Database(dbPath);
  try {
    db.exec(`
      CREATE TABLE song_state (
        song_id TEXT NOT NULL,
        text_path TEXT NOT NULL,
        media_kind TEXT NOT NULL
      );
    `);
    db.prepare('INSERT INTO song_state (song_id, text_path, media_kind) VALUES (?, ?, ?)').run(
      'song/local',
      lrcPath,
      'audio'
    );
  } finally {
    db.close();
  }

  try {
    await writeFile(lrcPath, ['[ti:本地]', '[yt:https://youtu.be/dQw4w9WgXcQ]', '[00:01.00]一行目'].join('\n'), 'utf8');
    const metadata = await readLyricsMetadataFile(dbPath, 'song/local');
    assert.ok(metadata);
    assert.equal(metadata.sourceKind, 'local-file');
    assert.equal(metadata.sourcePath, lrcPath);
    assert.equal(metadata.tags.find((tag) => tag.key === 'yt')?.href, undefined);
  } finally {
    closeIndexReadDbs();
    await rm(dir, { recursive: true, force: true });
  }
});

test('.suta 学习包返回内嵌 LRC 元信息与可编辑指纹', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-suta-metadata-'));
  const dbPath = path.join(dir, 'fixture.sqlite');
  const sutaPath = path.join(dir, 'bundle.suta');
  const db = new Database(dbPath);
  try {
    db.exec(`
      CREATE TABLE song_state (
        song_id TEXT NOT NULL,
        text_path TEXT NOT NULL,
        media_kind TEXT NOT NULL
      );
    `);
    db.prepare('INSERT INTO song_state (song_id, text_path, media_kind) VALUES (?, ?, ?)').run(
      'song/suta',
      sutaPath,
      'audio'
    );
  } finally {
    db.close();
  }

  try {
    await writeFile(
      sutaPath,
      serializeSutaBundle({
        schema: SUTA_BUNDLE_SCHEMA,
        formatVersion: SUTA_BUNDLE_FORMAT_VERSION,
        audioSources: {
          netease: ['https://music.163.com/#/song?id=2139365702'],
          youtube: [
            'https://youtu.be/dQw4w9WgXcQ',
            'https://www.youtube.com/watch?v=Y_I_NOHVwzI&si=abc',
            'https://example.com/not-youtube'
          ]
        },
        // 严格单一真相：内嵌 lrc 中残留的 [yt:] 不得被读出为元信息标签
        lrc: ['[ti:学习包]', '[yt:https://youtu.be/badbadbad00]', '[00:01.00]一行目', '[00:01.00]第一行'],
        grammar: {}
      }),
      'utf8'
    );
    const metadata = await readLyricsMetadataFile(dbPath, 'song/suta');
    assert.ok(metadata);
    assert.equal(metadata.sourceKind, 'local-file');
    assert.equal(metadata.sourcePath, sutaPath);
    assert.equal(metadata.editable, true);
    assert.match(metadata.sourceFingerprint ?? '', /^sha256:[0-9a-f]{64}$/);
    const ncmTags = metadata.tags.filter((tag) => tag.key === 'netease');
    assert.deepEqual(
      ncmTags.map((tag) => tag.href),
      ['https://music.163.com/song?id=2139365702']
    );
    const ytTags = metadata.tags.filter((tag) => tag.key === 'yt');
    assert.deepEqual(
      ytTags.map((tag) => tag.href),
      ['https://youtu.be/dQw4w9WgXcQ', 'https://youtu.be/Y_I_NOHVwzI']
    );
    assert.equal(metadata.entries[0]?.rawText, '一行目');
    assert.equal(metadata.entries[0]?.translationText, '第一行');
  } finally {
    closeIndexReadDbs();
    await rm(dir, { recursive: true, force: true });
  }
});
