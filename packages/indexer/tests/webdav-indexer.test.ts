import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

import { SqliteIndexer, deleteWebDavConnection } from '../src/index.js';
import { startFixtureWebDavServer } from './fixtures/webdav-server.js';

const USER = 'fixture-user';
const PASS = '{{SECRET_ko6tbfam}}';

async function makeWorkspace(): Promise<{ root: string; audioDir: string; dbPath: string; cacheDir: string }> {
  const root = await mkdtemp(path.join(tmpdir(), 'okashi-webdav-indexer-'));
  const audioDir = path.join(root, 'audio');
  await mkdir(audioDir);
  return { root, audioDir, dbPath: path.join(root, 'index.sqlite'), cacheDir: path.join(root, 'webdav-cache') };
}

test('远端视频进入索引：connection 身份、字幕缓存、ETag 增量与离线不删除', async () => {
  const fixture = await startFixtureWebDavServer({ username: USER, password: PASS });
  const workspace = await makeWorkspace();
  try {
    const source = {
      id: 'source-aaaa1111',
      label: 'Fixture',
      baseUrl: fixture.baseUrl,
      username: USER,
      password: PASS,
      roots: [{ remotePath: '/动画', enabled: true, roles: ['video'] }]
    };
    const indexer = new SqliteIndexer({
      dbPath: workspace.dbPath,
      audioDirs: [workspace.audioDir],
      lyricsDirs: [workspace.audioDir],
      webdavConnections: [source],
      webdavCacheDir: workspace.cacheDir
    });
    const first = await indexer.index();
    assert.equal(first.scannedSongs, 2);
    assert.equal(first.indexedSongs, 2);

    const db = new Database(workspace.dbPath, { readonly: true });
    try {
      const rows = db
        .prepare(
          `SELECT song_id, source_id, text_source_id, media_path, remote_text_path, text_path, media_etag, text_etag, media_kind
           FROM song_state ORDER BY song_id`
        )
        .all() as Array<{
        song_id: string;
        source_id: string;
        text_source_id: string | null;
        media_path: string;
        remote_text_path: string;
        text_path: string;
        media_etag: string;
        text_etag: string;
        media_kind: string;
      }>;
      assert.equal(rows.length, 2);
      assert.equal(rows[0].source_id, source.id);
      assert.equal(rows[0].text_source_id, source.id);
      assert.equal(rows[0].media_path, '/动画/Show/01.mkv');
      assert.equal(rows[0].remote_text_path, '/动画/Show/01.ja.ass');
      assert.equal(rows[0].media_kind, 'video');
      assert.equal(rows[0].media_etag, '"ep-01-v1"');
      assert.equal(rows[0].text_etag, '"sub-01-ja-v1"');
      await access(rows[0].text_path);
      const lyricCount = db.prepare("SELECT COUNT(*) AS n FROM song_lyrics WHERE media_kind = 'video'").get() as {
        n: number;
      };
      assert.ok(lyricCount.n > 0);
    } finally {
      db.close();
    }

    fixture.setFile(
      '/动画/Show/01.ja.ass',
      '[Script Info]\nScriptType: v4.00+\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Arial,20,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,10,10,10,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,変更\n',
      {
        etag: '"sub-01-ja-v2"',
        lastModified: 'Wed, 16 Nov 2026 09:00:00 GMT'
      }
    );
    const second = await indexer.index();
    assert.equal(second.scannedSongs, 2);
    assert.equal(second.indexedSongs, 1);
    assert.equal(second.skippedSongs, 1);

    await fixture.close();
    const offline = await indexer.index();
    assert.equal(offline.removedSongs, 0);
    assert.deepEqual(offline.unavailableMediaSourceIds, [source.id]);
    const verify = new Database(workspace.dbPath, { readonly: true });
    try {
      assert.equal((verify.prepare('SELECT COUNT(*) AS n FROM song_state').get() as { n: number }).n, 2);
    } finally {
      verify.close();
    }

    const removed = await deleteWebDavConnection(workspace.dbPath, source.id);
    assert.equal(removed.songs, 2);
    const after = new Database(workspace.dbPath, { readonly: true });
    try {
      assert.equal((after.prepare('SELECT COUNT(*) AS n FROM song_state').get() as { n: number }).n, 0);
      assert.equal((after.prepare('SELECT COUNT(*) AS n FROM song_lyrics').get() as { n: number }).n, 0);
    } finally {
      after.close();
    }
  } finally {
    await fixture.close().catch(() => undefined);
    await rm(workspace.root, { recursive: true, force: true });
  }
});

test('跨来源组合：远端视频 + 本地字幕，source_id 有值、text_source_id 为空', async () => {
  const fixture = await startFixtureWebDavServer({ username: USER, password: PASS });
  const workspace = await makeWorkspace();
  const subtitleDir = path.join(workspace.root, 'local-subtitles');
  try {
    await mkdir(path.join(subtitleDir, 'Show'), { recursive: true });
    await writeFile(
      path.join(subtitleDir, 'Show', '01.ja.ass'),
      '[Script Info]\nScriptType: v4.00+\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,本地字幕\n',
      'utf8'
    );
    const source = {
      id: 'source-remote-video',
      label: 'Remote video',
      baseUrl: fixture.baseUrl,
      username: USER,
      password: PASS,
      roots: [{ remotePath: '/动画', enabled: true, roles: ['video'] }]
    };
    const indexer = new SqliteIndexer({
      dbPath: workspace.dbPath,
      audioDirs: [workspace.audioDir],
      lyricsDirs: [workspace.audioDir],
      subtitleDirs: [subtitleDir],
      webdavConnections: [source],
      webdavCacheDir: workspace.cacheDir
    });
    await indexer.index();
    const db = new Database(workspace.dbPath, { readonly: true });
    try {
      const row = db
        .prepare(
          `SELECT source_id, text_source_id, text_path FROM song_state
           WHERE song_id = 'video:webdav:source-remote-video:动画/Show/01'`
        )
        .get() as { source_id: string; text_source_id: string | null; text_path: string };
      assert.equal(row.source_id, source.id);
      assert.equal(row.text_source_id, null);
      assert.equal(row.text_path, path.join(subtitleDir, 'Show', '01.ja.ass'));
    } finally {
      db.close();
    }
  } finally {
    await fixture.close();
    await rm(workspace.root, { recursive: true, force: true });
  }
});

test('跨来源组合：本地视频 + 远端字幕，source_id 为空、text_source_id 有值', async () => {
  const fixture = await startFixtureWebDavServer({ username: USER, password: PASS });
  const workspace = await makeWorkspace();
  const videoDir = path.join(workspace.root, 'local-videos');
  try {
    await mkdir(path.join(videoDir, 'Show'), { recursive: true });
    await writeFile(path.join(videoDir, 'Show', '01.mkv'), Buffer.from('dummy-video'));
    fixture.setFile(
      '/字幕/Show/01.ja.ass',
      '[Script Info]\nScriptType: v4.00+\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,远端字幕\n',
      { etag: '"remote-sub-01"' }
    );
    const source = {
      id: 'source-remote-subtitle',
      label: 'Remote subtitle',
      baseUrl: fixture.baseUrl,
      username: USER,
      password: PASS,
      roots: [{ remotePath: '/字幕', enabled: true, roles: ['subtitle'] }]
    };
    const indexer = new SqliteIndexer({
      dbPath: workspace.dbPath,
      audioDirs: [workspace.audioDir],
      lyricsDirs: [workspace.audioDir],
      videoDirs: [videoDir],
      webdavConnections: [source],
      webdavCacheDir: workspace.cacheDir
    });
    await indexer.index();
    const db = new Database(workspace.dbPath, { readonly: true });
    try {
      const row = db
        .prepare(
          `SELECT source_id, text_source_id, media_path, remote_text_path
           FROM song_state WHERE song_id = 'video:Show/01'`
        )
        .get() as {
        source_id: string | null;
        text_source_id: string;
        media_path: string;
        remote_text_path: string;
      };
      assert.equal(row.source_id, null);
      assert.equal(row.text_source_id, source.id);
      assert.equal(row.media_path, path.join(videoDir, 'Show', '01.mkv'));
      assert.equal(row.remote_text_path, '/字幕/Show/01.ja.ass');
    } finally {
      db.close();
    }
  } finally {
    await fixture.close();
    await rm(workspace.root, { recursive: true, force: true });
  }
});

test('跨来源组合：视频与字幕来自不同 WebDAV 连接', async () => {
  const fixture = await startFixtureWebDavServer({ username: USER, password: PASS });
  const workspace = await makeWorkspace();
  try {
    fixture.setFile('/视频源/Show/09.mkv', Buffer.from('dummy-video'), { etag: '"ep-09"' });
    fixture.setFile(
      '/字幕源/Show/09.ja.ass',
      '[Script Info]\nScriptType: v4.00+\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,跨源字幕\n',
      { etag: '"sub-09"' }
    );
    const videoSource = {
      id: 'source-video-only',
      label: 'Video only',
      baseUrl: fixture.baseUrl,
      username: USER,
      password: PASS,
      roots: [{ remotePath: '/视频源', enabled: true, roles: ['video'] }]
    };
    const subtitleSource = {
      id: 'source-subtitle-only',
      label: 'Subtitle only',
      baseUrl: fixture.baseUrl,
      username: USER,
      password: PASS,
      roots: [{ remotePath: '/字幕源', enabled: true, roles: ['subtitle'] }]
    };
    const indexer = new SqliteIndexer({
      dbPath: workspace.dbPath,
      audioDirs: [workspace.audioDir],
      lyricsDirs: [workspace.audioDir],
      webdavConnections: [videoSource, subtitleSource],
      webdavCacheDir: workspace.cacheDir
    });
    await indexer.index();
    const db = new Database(workspace.dbPath, { readonly: true });
    try {
      const row = db
        .prepare(
          `SELECT source_id, text_source_id FROM song_state
           WHERE song_id = 'video:webdav:source-video-only:视频源/Show/09'`
        )
        .get() as { source_id: string; text_source_id: string };
      assert.equal(row.source_id, videoSource.id);
      assert.equal(row.text_source_id, subtitleSource.id);
    } finally {
      db.close();
    }
  } finally {
    await fixture.close();
    await rm(workspace.root, { recursive: true, force: true });
  }
});

test('显式移除纯字幕来源：本地视频条目随 text_source_id 一并删除', async () => {
  const fixture = await startFixtureWebDavServer({ username: USER, password: PASS });
  const workspace = await makeWorkspace();
  const videoDir = path.join(workspace.root, 'local-videos');
  try {
    await mkdir(path.join(videoDir, 'Show'), { recursive: true });
    await writeFile(path.join(videoDir, 'Show', '05.mkv'), Buffer.from('dummy-video'));
    fixture.setFile(
      '/字幕/Show/05.ja.ass',
      '[Script Info]\nScriptType: v4.00+\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,远端字幕\n',
      { etag: '"remote-sub-05"' }
    );
    const source = {
      id: 'source-subtitle-remove',
      label: 'Subtitle only',
      baseUrl: fixture.baseUrl,
      username: USER,
      password: PASS,
      roots: [{ remotePath: '/字幕', enabled: true, roles: ['subtitle'] }]
    };
    const indexer = new SqliteIndexer({
      dbPath: workspace.dbPath,
      audioDirs: [workspace.audioDir],
      lyricsDirs: [workspace.audioDir],
      videoDirs: [videoDir],
      webdavConnections: [source],
      webdavCacheDir: workspace.cacheDir
    });
    await indexer.index();

    const removed = await deleteWebDavConnection(workspace.dbPath, source.id);
    assert.equal(removed.songs, 1);
    const db = new Database(workspace.dbPath, { readonly: true });
    try {
      assert.equal((db.prepare('SELECT COUNT(*) AS n FROM song_state').get() as { n: number }).n, 0);
      assert.equal((db.prepare('SELECT COUNT(*) AS n FROM song_lyrics').get() as { n: number }).n, 0);
    } finally {
      db.close();
    }
  } finally {
    await fixture.close();
    await rm(workspace.root, { recursive: true, force: true });
  }
});

test('零根连接是惰性配置：不触发远端扫描，也不影响本地索引', async () => {
  const workspace = await makeWorkspace();
  try {
    const indexer = new SqliteIndexer({
      dbPath: workspace.dbPath,
      audioDirs: [workspace.audioDir],
      lyricsDirs: [workspace.audioDir],
      webdavConnections: [
        {
          id: 'connection-zero-root',
          label: 'Zero roots',
          baseUrl: 'http://127.0.0.1:1/dav',
          username: '',
          password: '',
          roots: []
        }
      ],
      webdavCacheDir: workspace.cacheDir
    });
    const summary = await indexer.index();
    assert.equal(summary.scannedSongs, 0);
    assert.equal(summary.removedSongs, 0);
    assert.deepEqual(summary.unavailableMediaSourceIds, []);
    assert.deepEqual(summary.unavailableTextSourceIds, []);
  } finally {
    await rm(workspace.root, { recursive: true, force: true });
  }
});
