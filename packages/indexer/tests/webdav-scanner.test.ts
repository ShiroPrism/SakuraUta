import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { scanWebDavVideoConnections } from '../src/webdav/index.js';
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
        { remotePath: '/动画', enabled: true, roles: ['video'] },
        { remotePath: '/资料', enabled: true, roles: ['video'] }
      ]
    };
    const first = await scanWebDavVideoConnections({ connections: [source], cacheDir });
    assert.deepEqual(first.unavailableConnectionIds, []);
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
    const second = await scanWebDavVideoConnections({ connections: [source], cacheDir });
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
    const outcome = await scanWebDavVideoConnections({
      connections: [
        {
          id: 'source-bbbb2222',
          label: 'Missing',
          baseUrl: fixture.baseUrl,
          username: USER,
          password: PASS,
          roots: [{ remotePath: '/不存在', enabled: true, roles: ['video'] }]
        }
      ],
      cacheDir
    });
    assert.deepEqual(outcome.songs, []);
    assert.deepEqual(outcome.unavailableConnectionIds, ['source-bbbb2222']);
  } finally {
    await fixture.close();
    await rm(cacheDir, { recursive: true, force: true });
  }
});

test('WebDAV 扫描：独立字幕根参与跨根配对', async () => {
  const fixture = await startFixtureWebDavServer({ username: USER, password: PASS });
  const cacheDir = await mkdtemp(path.join(tmpdir(), 'okashi-webdav-cache-'));
  try {
    fixture.setFile(
      '/字幕/Show/01.ja.ass',
      '[Script Info]\nScriptType: v4.00+\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,字幕根\n',
      { etag: '"sub-root-01"' }
    );
    const outcome = await scanWebDavVideoConnections({
      connections: [
        {
          id: 'source-cccc3333',
          label: 'Split',
          baseUrl: fixture.baseUrl,
          username: USER,
          password: PASS,
          roots: [
            { remotePath: '/动画', enabled: true, roles: ['video'] },
            { remotePath: '/字幕', enabled: true, roles: ['subtitle'] }
          ]
        }
      ],
      cacheDir
    });
    assert.equal(outcome.unavailableConnectionIds.length, 0);
    const episode = outcome.songs.find((song) => song.songId.endsWith('动画/Show/01'));
    assert.ok(episode);
    assert.equal(episode.remoteTextPath, '/字幕/Show/01.ja.ass');
    assert.match(await readFile(episode.textPath, 'utf8'), /字幕根/);
  } finally {
    await fixture.close();
    await rm(cacheDir, { recursive: true, force: true });
  }
});

test('WebDAV 扫描：多个来源的字幕根按来源顺序优先，不按路径字典序', async () => {
  const fixture = await startFixtureWebDavServer({ username: USER, password: PASS });
  const cacheDir = await mkdtemp(path.join(tmpdir(), 'okashi-webdav-cache-'));
  try {
    fixture.setFile('/动画/Show/02.mkv', Buffer.from('dummy-video-02'), {
      contentType: 'video/x-matroska',
      etag: '"ep-02"'
    });
    fixture.setFile(
      '/字幕A/Show/02.ja.ass',
      '[Script Info]\nScriptType: v4.00+\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,第一个来源\n',
      { etag: '"sub-a-02"' }
    );
    fixture.setFile(
      '/字幕Z/Show/02.ja.ass',
      '[Script Info]\nScriptType: v4.00+\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,第二个来源\n',
      { etag: '"sub-z-02"' }
    );
    const videoSource = {
      id: 'source-video-02',
      label: 'Video',
      baseUrl: fixture.baseUrl,
      username: USER,
      password: PASS,
      roots: [{ remotePath: '/动画', enabled: true, roles: ['video'] }]
    };
    const firstSubtitleSource = {
      id: 'source-sub-first',
      label: 'First subtitle',
      baseUrl: fixture.baseUrl,
      username: USER,
      password: PASS,
      roots: [{ remotePath: '/字幕A', enabled: true, roles: ['subtitle'] }]
    };
    const secondSubtitleSource = {
      id: 'source-sub-second',
      label: 'Second subtitle',
      baseUrl: fixture.baseUrl,
      username: USER,
      password: PASS,
      roots: [{ remotePath: '/字幕Z', enabled: true, roles: ['subtitle'] }]
    };
    const outcome = await scanWebDavVideoConnections({
      connections: [videoSource, firstSubtitleSource, secondSubtitleSource],
      cacheDir
    });
    const episode = outcome.songs.find((song) => song.songId.endsWith('动画/Show/02'));
    assert.ok(episode);
    assert.equal(episode.remoteTextPath, '/字幕A/Show/02.ja.ass');
    assert.equal(episode.textSourceId, firstSubtitleSource.id);
  } finally {
    await fixture.close();
    await rm(cacheDir, { recursive: true, force: true });
  }
});
