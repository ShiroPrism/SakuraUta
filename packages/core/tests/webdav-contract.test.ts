import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildWebDavVideoSongId,
  defaultWebDavConnectionLabel,
  findWebDavConnectionByEndpoint,
  hasEnabledWebDavRoots,
  isWebDavConnection,
  isWebDavVideoSongId,
  mediaKindOfSongId,
  normalizeWebDavBaseUrl,
  normalizeWebDavConnectionId,
  normalizeWebDavRemotePath,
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

test('远端视频 songId 含 connectionId，避免同路径跨连接静默碰撞', () => {
  const first = buildWebDavVideoSongId('source-aaaa1111', '/动画/Show/01.mkv');
  const second = buildWebDavVideoSongId('source-bbbb2222', '/动画/Show/01.mkv');
  assert.notEqual(first, second);
  assert.equal(first, 'video:webdav:source-aaaa1111:动画/Show/01.mkv');
  assert.deepEqual(parseWebDavVideoSongId(first), {
    connectionId: 'source-aaaa1111',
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

test('connection id 与持久化连接形状校验（零根合法）', () => {
  assert.equal(normalizeWebDavConnectionId('source-aaaa1111'), 'source-aaaa1111');
  assert.throws(() => normalizeWebDavConnectionId('short'));
  const connection = {
    id: 'source-aaaa1111',
    label: 'NAS',
    baseUrl: 'http://127.0.0.1:5244/dav',
    username: 'reader',
    roots: [{ remotePath: '/动画', enabled: true, roles: ['video', 'subtitle'] }]
  };
  assert.equal(isWebDavConnection(connection), true);
  assert.equal(isWebDavConnection({ ...connection, roots: [] }), true, '零根连接必须合法');
  assert.equal(
    isWebDavConnection({ ...connection, roots: [{ remotePath: '动画', enabled: true, roles: ['video'] }] }),
    false
  );
  assert.equal(isWebDavConnection({ ...connection, roots: [{ remotePath: '/动画', enabled: true }] }), false);
  assert.equal(
    isWebDavConnection({ ...connection, roots: [{ remotePath: '/动画', enabled: true, roles: ['audio'] }] }),
    false
  );
  assert.equal(isWebDavConnection({ ...connection, baseUrl: 1 }), false);
});

test('连接名称缺省取主机名，异常 URL 回退 WebDAV', () => {
  assert.equal(defaultWebDavConnectionLabel('http://127.0.0.1:5244/dav'), '127.0.0.1');
  assert.equal(defaultWebDavConnectionLabel('https://nas.example.test/dav'), 'nas.example.test');
  assert.equal(defaultWebDavConnectionLabel('not-a-url'), 'WebDAV');
});

test('按规范化 baseUrl + username 去重；同 URL 不同账号允许', () => {
  const connections = [
    {
      id: 'source-aaaa1111',
      baseUrl: normalizeWebDavBaseUrl('http://nas.test/dav/'),
      username: 'alice'
    },
    {
      id: 'source-bbbb2222',
      baseUrl: normalizeWebDavBaseUrl('http://nas.test/dav'),
      username: 'bob'
    },
    {
      id: 'source-cccc3333',
      baseUrl: 'http://nas.test/dav/',
      username: 'carol'
    }
  ];
  assert.equal(findWebDavConnectionByEndpoint(connections, 'http://nas.test/dav/', ' alice ')?.id, 'source-aaaa1111');
  assert.equal(findWebDavConnectionByEndpoint(connections, 'http://nas.test/dav', 'bob')?.id, 'source-bbbb2222');
  assert.equal(
    findWebDavConnectionByEndpoint(connections, 'http://nas.test/dav', 'carol')?.id,
    'source-cccc3333',
    '未归一化的已存 baseUrl 也应能参与去重'
  );
  assert.equal(findWebDavConnectionByEndpoint(connections, 'http://nas.test/dav', 'dave'), null);
  assert.equal(findWebDavConnectionByEndpoint(connections, 'not-a-url', 'alice'), null);
});

test('只有启用根才参与索引判断；零根连接不阻塞', () => {
  const root = { remotePath: '/动画', enabled: true, roles: ['video'] as const };
  assert.equal(hasEnabledWebDavRoots([{ roots: [] }]), false);
  assert.equal(hasEnabledWebDavRoots([{ roots: [{ ...root, enabled: false, roles: [...root.roles] }] }]), false);
  assert.equal(hasEnabledWebDavRoots([{ roots: [] }, { roots: [{ ...root, roles: [...root.roles] }] }]), true);
});
