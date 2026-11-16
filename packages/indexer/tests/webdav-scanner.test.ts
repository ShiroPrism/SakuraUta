import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { scanWebDavVideoSources } from '../src/webdav/index.js';
import { startFixtureWebDavServer } from './fixtures/webdav-server.js';

const USER = 'fixture-user';
const PASS = '{{SECRET_cg2nbj9j}}';

test('WebDAV 扫描：多根目录、Unicode、配对字幕与本地缓存', async () => {
  const fixture = await startFixtureWebDavServer({ username: USER, password: PASS });
  const cacheDir = await mkdtemp(path.join(tmpdir(), 'okashi-webdav-cache-'));
  try {
    const source = {
      id: 'source-aaaa1111',
      label: 'Fixture',
      baseUrl: fixture.baseUrl,
      username: USER,
      password: PASS,
      roots: [
        { remotePath: '/动画', enabled: true },
        { remotePath: '/资料', enabled: true }
      ]
    };
    const first = await scanWebDavVideoSources({ sources: [source], cacheDir });
    assert.deepEqual(first.unavailableSourceIds, []);
    assert.equal(first.songs.length, 3);
    assert.equal(first.subtitleFiles.length, 4);
    const episode = first.songs.find((song) => song.songId.endsWith('动画/Show/01'));
    assert.ok(episode);
    assert.equal(episode.songId, 'video:webdav:source-aaaa1111:动画/Show/01');
    assert.equal(episode.mediaPath, '/动画/Show/01.mkv');
    assert.equal(episode.remoteTextPath, '/动画/Show/01.ja.ass');
    assert.equal(episode.mediaEtag, '"ep-01-v1"');
    assert.equal(episode.fileSizeBytes, 8192);
    assert.match(await readFile(episode.textPath, 'utf8'), /こんにちは/);
    assert.ok(path.resolve(episode.textPath).startsWith(path.resolve(cacheDir, source.id)));

    fixture.requests.length = 0;
    const second = await scanWebDavVideoSources({ sources: [source], cacheDir });
    assert.equal(second.songs.length, 3);
    assert.equal(
      fixture.requests.filter((request) => request.method === 'GET' && request.pathname.endsWith('.ass')).length,
      0,
      '相同 ETag/Last-Modified/size 时字幕应从本地缓存读取'
    );
  } finally {
    await fixture.close();
    await rm(cacheDir, { recursive: true, force: true });
  }
});

test('WebDAV 扫描：根目录不可达时标记 source unavailable，不返回该来源条目', async () => {
  const fixture = await startFixtureWebDavServer({ username: USER, password: PASS });
  const cacheDir = await mkdtemp(path.join(tmpdir(), 'okashi-webdav-cache-'));
  try {
    const outcome = await scanWebDavVideoSources({
      sources: [
        {
          id: 'source-bbbb2222',
          label: 'Missing',
          baseUrl: fixture.baseUrl,
          username: USER,
          password: PASS,
          roots: [{ remotePath: '/不存在', enabled: true }]
        }
      ],
      cacheDir
    });
    assert.deepEqual(outcome.songs, []);
    assert.deepEqual(outcome.unavailableSourceIds, ['source-bbbb2222']);
  } finally {
    await fixture.close();
    await rm(cacheDir, { recursive: true, force: true });
  }
});
