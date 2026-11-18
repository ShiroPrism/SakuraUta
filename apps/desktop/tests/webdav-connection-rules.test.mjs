import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  applyWebDavRootUpdates,
  normalizeWebDavConnectionRoots,
  parseWebDavRootUpdates
} from '../src/main/services/webDavConnectionRules.ts';
import { WebDavValidationError } from '../src/main/services/webDavValidationError.ts';

const connection = {
  id: 'connection-aaaa1111',
  label: 'NAS',
  baseUrl: 'http://nas.example.test/dav',
  username: 'alice',
  roots: [{ remotePath: '/动画', enabled: true, roles: ['video'] }]
};

test('根更新允许零根与零个启用根，且不改动未提交的连接', () => {
  const other = { ...connection, id: 'connection-bbbb2222', label: 'Other' };
  const updated = applyWebDavRootUpdates(
    [connection, other],
    [
      {
        id: connection.id,
        roots: [
          { remotePath: '/字幕', enabled: false, roles: ['subtitle'] },
          { remotePath: '/动画/', enabled: true, roles: ['video', 'subtitle'] }
        ]
      }
    ]
  );
  assert.deepEqual(updated[0].roots, [
    { remotePath: '/字幕', enabled: false, roles: ['subtitle'] },
    { remotePath: '/动画', enabled: true, roles: ['video', 'subtitle'] }
  ]);
  assert.deepEqual(updated[1], other);

  const cleared = applyWebDavRootUpdates([connection], [{ id: connection.id, roots: [] }]);
  assert.deepEqual(cleared[0].roots, []);
});

test('媒体库保存的 webdavConnections 只接受数组或省略', () => {
  assert.equal(parseWebDavRootUpdates(undefined), undefined);
  assert.deepEqual(parseWebDavRootUpdates([]), []);
  assert.throws(
    () => parseWebDavRootUpdates({ id: connection.id, roots: [] }),
    (error) => error instanceof WebDavValidationError && /must be an array/.test(error.message)
  );
});

test('未知连接 id 与重复 id 显式报错，不隐式创建连接', () => {
  assert.throws(
    () => applyWebDavRootUpdates([connection], [{ id: 'connection-missing', roots: [] }]),
    (error) => error instanceof WebDavValidationError && /不存在/.test(error.message)
  );
  assert.throws(
    () =>
      applyWebDavRootUpdates(
        [connection],
        [
          { id: connection.id, roots: [] },
          { id: connection.id, roots: [] }
        ]
      ),
    (error) => error instanceof WebDavValidationError && /重复/.test(error.message)
  );
  assert.throws(
    () => applyWebDavRootUpdates([connection], [{ id: connection.id, roots: [], password: 'secret' }]),
    (error) => error instanceof WebDavValidationError && /只接受/.test(error.message)
  );
});

test('根目录归一化合并同路径角色并拒绝空角色', () => {
  assert.deepEqual(
    normalizeWebDavConnectionRoots('NAS', [
      { remotePath: '/动画/', enabled: false, roles: ['video'] },
      { remotePath: '/动画', enabled: true, roles: ['subtitle'] }
    ]),
    [{ remotePath: '/动画', enabled: true, roles: ['video', 'subtitle'] }]
  );
  assert.throws(
    () => normalizeWebDavConnectionRoots('NAS', [{ remotePath: '/动画', enabled: true, roles: [] }]),
    WebDavValidationError
  );
  assert.throws(
    () => normalizeWebDavConnectionRoots('NAS', [{ remotePath: '/动画', roles: ['video'] }]),
    WebDavValidationError,
    'enabled 必须是显式布尔值'
  );
  assert.throws(
    () =>
      normalizeWebDavConnectionRoots('NAS', [
        { remotePath: '/动画', enabled: true, roles: ['video'], password: 'secret' }
      ]),
    WebDavValidationError,
    '根目录不得携带密码等额外字段'
  );
  assert.throws(
    () => normalizeWebDavConnectionRoots('NAS', [{ remotePath: '/动画/../secret', enabled: true, roles: ['video'] }]),
    WebDavValidationError
  );
});
