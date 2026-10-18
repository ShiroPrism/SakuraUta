/**
 * 头像代理的路径契约：renderer 以 `?v=<uid>` 作为缓存键，handler 必须按 pathname 匹配，
 * 不能把查询串带进精确比较（否则头像永远落到 404）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(here, '..', 'src', 'main', 'handlers', 'neteaseAuthHandlers.ts'), 'utf8');

const avatarStart = source.indexOf('export async function handleNeteaseAuthAvatarRequest');
const avatarEnd = source.indexOf('export async function', avatarStart + 1);
const avatarHandler = avatarStart >= 0 ? source.slice(avatarStart, avatarEnd >= 0 ? avatarEnd : undefined) : '';

test('头像 handler 按 pathname 匹配，允许 renderer 的缓存键查询串', () => {
  assert.ok(avatarHandler, '找不到头像 handler');
  assert.match(avatarHandler, /new URL\(req\.url \?\? '', 'http:\/\/local'\)\.pathname/);
  assert.match(avatarHandler, /pathname !== '\/api\/netease-auth\/avatar'/);
  assert.equal(avatarHandler.includes("req.url !== '/api/netease-auth/avatar'"), false, '不允许再整条 URL 精确比较');
});

test('头像缓存键仍由 renderer 绑定 uid', () => {
  const accountSource = fs.readFileSync(
    path.join(here, '..', 'src', 'renderer', 'composables', 'useNeteaseAccount.ts'),
    'utf8'
  );
  assert.match(accountSource, /\/api\/netease-auth\/avatar\?v=\$\{encodeURIComponent\(uid\)\}/);
});
