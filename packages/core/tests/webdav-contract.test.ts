import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildWebDavVideoSongId,
  isWebDavSource,
  isWebDavVideoSongId,
  mediaKindOfSongId,
  normalizeWebDavBaseUrl,
  normalizeWebDavRemotePath,
  normalizeWebDavSourceId,
  parseWebDavVideoSongId,
  stripMediaPrefix
} from '../src/index.js';

test('WebDAV base URL 只接受 http/https，拒绝 userinfo/query/fragment', () => {
  assert.equal(normalizeWebDavBaseUrl('http://127.0.0.1:5244/dav/'), 'http://127.0.0.1:5244/dav');
  assert.equal(normalizeWebDavBaseUrl('https://example.test/dav'), 'https://example.test/dav');
  for (const value of [
    'ftp://example.test/dav',
    'http://user:dogfood-secret@example.test/dav',
    'http://example.test/dav?token=x',
    'http://example.test/dav#fragment',
    'not-a-url'
  ]) {
    assert.throws(() => normalizeWebDavBaseUrl(value), `${value} should be rejected`);
  }
});

test('远端路径归一化并拒绝 traversal/query/backslash', () => {
  assert.equal(normalizeWebDavRemotePath('/夸克网盘/アニメ'), '/夸克网盘/アニメ');
  assert.equal(normalizeWebDavRemotePath('//动画///Show/'), '/动画/Show');
  assert.equal(normalizeWebDavRemotePath('/'), '/');
  for (const value of ['动画', '/动画/../secret', '/动画\\Show', '/动画?x=1', '/动画#x', '/动画/\u0000']) {
    assert.throws(() => normalizeWebDavRemotePath(value), `${JSON.stringify(value)} should be rejected`);
  }
});

test('远端视频 songId 含 source，避免同路径跨来源静默碰撞', () => {
  const first = buildWebDavVideoSongId('source-aaaa1111', '/动画/Show/01.mkv');
  const second = buildWebDavVideoSongId('source-bbbb2222', '/动画/Show/01.mkv');
  assert.notEqual(first, second);
  assert.equal(first, 'video:webdav:source-aaaa1111:动画/Show/01.mkv');
  assert.deepEqual(parseWebDavVideoSongId(first), {
    sourceId: 'source-aaaa1111',
    remotePath: '/动画/Show/01.mkv'
  });
  assert.equal(isWebDavVideoSongId(first), true);
  assert.equal(mediaKindOfSongId(first), 'video');
  assert.equal(stripMediaPrefix(first), '动画/Show/01.mkv');
});

test('本地 video songId 保持原样；非法 webdav 形态不误判', () => {
  assert.equal(stripMediaPrefix('video:Season 1/01'), 'Season 1/01');
  assert.equal(stripMediaPrefix('Artist - Title'), 'Artist - Title');
  for (const value of [
    'video:webdav:',
    'video:webdav:short:',
    'video:webdav:source-aaaa1111:/absolute',
    'video:webdav:source-aaaa1111:a/../b',
    'video:webdav:bad id!:a'
  ]) {
    assert.equal(parseWebDavVideoSongId(value), null, `${value} should be invalid`);
  }
});

test('source id 与持久化 source 形状校验', () => {
  assert.equal(normalizeWebDavSourceId('source-aaaa1111'), 'source-aaaa1111');
  assert.throws(() => normalizeWebDavSourceId('short'));
  const source = {
    id: 'source-aaaa1111',
    label: 'NAS',
    baseUrl: 'http://127.0.0.1:5244/dav',
    username: 'reader',
    roots: [{ remotePath: '/动画', enabled: true, roles: ['video', 'subtitle'] }]
  };
  assert.equal(isWebDavSource(source), true);
  assert.equal(isWebDavSource({ ...source, roots: [{ remotePath: '动画', enabled: true, roles: ['video'] }] }), false);
  assert.equal(isWebDavSource({ ...source, roots: [{ remotePath: '/动画', enabled: true }] }), false);
  assert.equal(isWebDavSource({ ...source, roots: [{ remotePath: '/动画', enabled: true, roles: ['audio'] }] }), false);
  assert.equal(isWebDavSource({ ...source, baseUrl: 1 }), false);
});
