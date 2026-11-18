import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseWebDavCredentials, serializeWebDavCredentials } from '../src/main/services/webDavCredentialsCodec.ts';

test('WebDAV 凭据 codec 往返只保留字符串密码', () => {
  const serialized = serializeWebDavCredentials({
    'connection-aaaa1111': 'alpha',
    'connection-bbbb2222': '',
    ignored: undefined
  });
  assert.deepEqual(parseWebDavCredentials(serialized), {
    v: 1,
    passwords: {
      'connection-aaaa1111': 'alpha',
      'connection-bbbb2222': ''
    }
  });
});

test('WebDAV 凭据 codec 拒绝损坏与错误版本', () => {
  assert.equal(parseWebDavCredentials('not-json'), null);
  assert.equal(parseWebDavCredentials(JSON.stringify({ v: 2, passwords: {} })), null);
  assert.equal(parseWebDavCredentials(JSON.stringify({ v: 1 })), null);
  assert.deepEqual(parseWebDavCredentials(JSON.stringify({ v: 1, passwords: { x: 1, y: 'ok' } })), {
    v: 1,
    passwords: { y: 'ok' }
  });
});
