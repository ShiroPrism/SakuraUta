import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

import { SqliteIndexer, deleteWebDavVideoSource } from '../src/index.js';
import { startFixtureWebDavServer } from './fixtures/webdav-server.js';

const USER = 'fixture-user';
const PASS = '{{SECRET_ko6tbfam}}';

async function makeWorkspace(): Promise<{ root: string; audioDir: string; dbPath: string; cacheDir: string }> {
  const root = await mkdtemp(path.join(tmpdir(), 'okashi-webdav-indexer-'));
  const audioDir = path.join(root, 'audio');
  await mkdir(audioDir);
  return { root, audioDir, dbPath: path.join(root, 'index.sqlite'), cacheDir: path.join(root, 'webdav-cache') };
}

test('远端视频进入索引：source 身份、字幕缓存、ETag 增量与离线不删除', async () => {
  const fixture = await startFixtureWebDavServer({ username: USER, password: PASS });
  const workspace = await makeWorkspace();
  try {
    const source = {
      id: 'source-aaaa1111',
      label: 'Fixture',
      baseUrl: fixture.baseUrl,
      username: USER,
      password: PASS,
      roots: [{ remotePath: '/动画', enabled: true }]
    };
    const indexer = new SqliteIndexer({
      dbPath: workspace.dbPath,
      audioDirs: [workspace.audioDir],
      lyricsDirs: [workspace.audioDir],
      webdavSources: [source],
      webdavCacheDir: workspace.cacheDir
    });
    const first = await indexer.index();
    assert.equal(first.scannedSongs, 2);
    assert.equal(first.indexedSongs, 2);

    const db = new Database(workspace.dbPath, { readonly: true });
    try {
      const rows = db
        .prepare(
          `SELECT song_id, source_id, media_path, remote_text_path, text_path, media_etag, text_etag, media_kind
           FROM song_state ORDER BY song_id`
        )
        .all() as Array<{
        song_id: string;
        source_id: string;
        media_path: string;
        remote_text_path: string;
        text_path: string;
        media_etag: string;
        text_etag: string;
        media_kind: string;
      }>;
      assert.equal(rows.length, 2);
      assert.equal(rows[0].source_id, source.id);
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
    assert.deepEqual(offline.unavailableSourceIds, [source.id]);
    const verify = new Database(workspace.dbPath, { readonly: true });
    try {
      assert.equal((verify.prepare('SELECT COUNT(*) AS n FROM song_state').get() as { n: number }).n, 2);
    } finally {
      verify.close();
    }

    const removed = await deleteWebDavVideoSource(workspace.dbPath, source.id);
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
