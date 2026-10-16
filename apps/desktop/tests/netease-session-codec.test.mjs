/**
 * 会话持久化的纯函数用例（`neteaseSessionCodec.ts`，环境无关）：
 * 脱敏与落盘载荷的解析 / 校验 / 往返。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  parseSessionPayload,
  redactCookie,
  serializeSessionPayload
} from '../src/main/services/neteaseSessionCodec.ts';

test('redactCookie：保结构、去内容（值全部打码）', () => {
  const redacted = redactCookie('MUSIC_U=SECRET-TOKEN; __csrf=CSRF-VALUE; NMTID=NM');
  assert.equal(redacted, 'MUSIC_U=***; __csrf=***; NMTID=***');
  assert.ok(!redacted.includes('SECRET-TOKEN'));
  assert.ok(!redacted.includes('CSRF-VALUE'));
});

test('redactCookie：空串 / 无值片段不炸', () => {
  assert.equal(redactCookie(''), '');
  assert.equal(redactCookie('flag'), 'flag');
});

test('parseSessionPayload：合法载荷往返', () => {
  const payload = {
    v: 1,
    cookie: 'MUSIC_U=ABC; __csrf=DEF',
    profile: { uid: '42', nickname: '昵称', avatarUrl: 'https://img', vipType: 11 },
    savedAt: 123
  };
  const parsed = parseSessionPayload(serializeSessionPayload(payload));
  assert.deepEqual(parsed, payload);
});

test('parseSessionPayload：非法输入一律返回 null（按未登录处理）', () => {
  assert.equal(parseSessionPayload('not json'), null);
  assert.equal(parseSessionPayload('[]'), null);
  assert.equal(parseSessionPayload(JSON.stringify({ v: 2, cookie: 'x', profile: {} })), null);
  assert.equal(parseSessionPayload(JSON.stringify({ v: 1, cookie: '', profile: {} })), null);
  assert.equal(parseSessionPayload(JSON.stringify({ v: 1, cookie: 'x' })), null);
  assert.equal(
    parseSessionPayload(JSON.stringify({ v: 1, cookie: 'x', profile: { nickname: 'n' } })),
    null,
    '缺 uid 的 profile 非法'
  );
});

test('parseSessionPayload：vipType 缺省时不伪造字段', () => {
  const parsed = parseSessionPayload(
    JSON.stringify({ v: 1, cookie: 'x', profile: { uid: '1', nickname: 'n', avatarUrl: '' }, savedAt: 0 })
  );
  assert.ok(parsed);
  assert.equal('vipType' in parsed.profile, false);
});
