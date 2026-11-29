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
import { parseLrcMetadataContent, readLyricsMetadataFile } from '../src/main/services/fileResolver.ts';
import { closeIndexReadDbs } from '../src/main/services/indexDb.ts';

test('只把合法的 yt / youtube 标签解析为规范外链', () => {
  const { tags } = parseLrcMetadataContent(
    [
      '[ti:测试]',
      '[yt:https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5]',
      '[youtube:dQw4w9WgXcQ]',
      '[url:https://example.com/not-auto-link]',
      '[00:01.00]一行目'
    ].join('\n')
  );

  assert.equal(tags.find((tag) => tag.key === 'yt')?.href, 'https://youtu.be/dQw4w9WgXcQ');
  assert.equal(tags.find((tag) => tag.key === 'youtube')?.href, 'https://youtu.be/dQw4w9WgXcQ');
  assert.equal(tags.find((tag) => tag.key === 'url')?.href, undefined);

  const invalid = parseLrcMetadataContent('[yt:not-valid]\n[00:01.00]一行目');
  assert.equal(invalid.tags[0]?.href, undefined);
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
    assert.equal(metadata.tags.find((tag) => tag.key === 'yt')?.href, 'https://youtu.be/dQw4w9WgXcQ');
  } finally {
    closeIndexReadDbs();
    await rm(dir, { recursive: true, force: true });
  }
});
