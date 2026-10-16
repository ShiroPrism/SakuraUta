/**
 * 登录态取源段（`session-source.ts`）与取源链顺序的用例（离线，零网络）。
 *
 * 顺序是决策（ADR-0045 / design.md D3）：**登录态段插在全部既有段之前**；
 * 未登录（无 cookie）时该段整体跳过 ⇒ 行为与今天逐字一致。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { resolveTrackSource } from '../src/import-runner.js';
import { NeteaseSessionError } from '../src/providers/netease-session.js';
import { createMetingSessionSource } from '../src/session-source.js';
import { ImportError } from '../src/types.js';
import { mockGdstudio, mockMeting, track } from './mock-meting.js';

test('无会话（cookie=null）→ 该段整体跳过（返回 null，零网络）', async () => {
  let called = false;
  const source = createMetingSessionSource({
    client: mockMeting({
      url: async () => {
        called = true;
        return { url: 'https://x' };
      }
    }),
    getCookie: () => null
  });
  assert.equal(await source.tryResolveFullSource(track()), null);
  assert.equal(called, false);
});

test('非 netease 曲目 → 不进入该段', async () => {
  const source = createMetingSessionSource({
    client: mockMeting(),
    getCookie: () => 'MUSIC_U=X'
  });
  assert.equal(await source.tryResolveFullSource(track({ platform: 'kuwo' })), null);
});

test('完整音源 → ok:true（带 url）', async () => {
  const source = createMetingSessionSource({
    client: mockMeting({ url: async () => ({ url: 'https://cdn/full.flac', size: 12_000_000, freeTrialInfo: null }) }),
    getCookie: () => 'MUSIC_U=X'
  });
  const attempt = await source.tryResolveFullSource(track({ durationMs: 300_000 }));
  assert.deepEqual(attempt, { ok: true, url: 'https://cdn/full.flac' });
});

test('试听片段（freeTrialInfo）→ no_entitlement（不得当成功）', async () => {
  const source = createMetingSessionSource({
    client: mockMeting({
      url: async () => ({ url: 'https://cdn/trial.mp3', size: 481_115, freeTrialInfo: { start: 0, end: 30 } })
    }),
    getCookie: () => 'MUSIC_U=X'
  });
  const attempt = await source.tryResolveFullSource(track({ durationMs: 260_000 }));
  assert.equal(attempt?.ok, false);
  assert.equal(attempt?.failure, 'no_entitlement');
  assert.match(attempt?.detail ?? '', /仅试听片段/);
});

test('直链为空 + sourceCode=404 → no_copyright；无 404 → no_entitlement', async () => {
  const notFound = createMetingSessionSource({
    client: mockMeting({ url: async () => ({ url: '', sourceCode: 404 }) }),
    getCookie: () => 'MUSIC_U=X'
  });
  assert.equal((await notFound.tryResolveFullSource(track()))?.failure, 'no_copyright');

  const noPerm = createMetingSessionSource({
    client: mockMeting({ url: async () => ({ url: '' }) }),
    getCookie: () => 'MUSIC_U=X'
  });
  assert.equal((await noPerm.tryResolveFullSource(track()))?.failure, 'no_entitlement');
});

test('会话失效（中途 301）→ session_invalid + 触发上报回调', async () => {
  const invalidations: string[] = [];
  const source = createMetingSessionSource({
    client: mockMeting({
      url: async () => {
        throw new NeteaseSessionError('session_invalid', 'url 请求被拒（需要登录）');
      }
    }),
    getCookie: () => 'MUSIC_U=STALE',
    onSessionInvalid: (detail) => invalidations.push(detail)
  });
  const attempt = await source.tryResolveFullSource(track());
  assert.equal(attempt?.failure, 'session_invalid');
  assert.equal(invalidations.length, 1);
  assert.match(invalidations[0], /登录已失效/);
  assert.ok(!JSON.stringify(attempt).includes('STALE'), '段内说明不得包含 cookie 值');
});

test('信号缺失（无 size）→ unverified（按未取到处理）', async () => {
  const source = createMetingSessionSource({
    client: mockMeting({ url: async () => ({ url: 'https://cdn/x.mp3' }) }),
    getCookie: () => 'MUSIC_U=X'
  });
  const attempt = await source.tryResolveFullSource(track());
  assert.equal(attempt?.failure, 'unverified');
  assert.equal(attempt?.ok, false);
});

// ── 链顺序 ───────────────────────────────────────────────────────────────────

test('链顺序：登录态成功即返回，不走原平台直试', async () => {
  let platformCalls = 0;
  const client = mockMeting({
    url: async () => {
      platformCalls += 1;
      return { url: 'https://platform/direct' };
    }
  });
  const session = {
    tryResolveFullSource: async () => ({ ok: true, url: 'https://session/full' })
  };

  const result = await resolveTrackSource(track({ durationMs: 200_000 }), client, { meting: client, session });
  assert.equal(result.channel, 'netease-session');
  assert.equal(result.url, 'https://session/full');
  assert.equal(platformCalls, 0, '登录态成功后不得再打平台直试');
});

test('链顺序：登录态无权益 → 回退 gdstudio（既有链不动）', async () => {
  const client = mockMeting();
  const gdstudio = mockGdstudio(async () => ({ url: 'https://gd/full.flac' }));
  const session = {
    tryResolveFullSource: async () => ({
      ok: false,
      failure: 'no_entitlement' as const,
      detail: '账号登录态：仅试听片段'
    })
  };

  const result = await resolveTrackSource(track({ playable: false, durationMs: 200_000 }), client, {
    meting: client,
    gdstudio,
    session
  });
  assert.equal(result.channel, 'gdstudio');
});

test('链顺序：登录态失效（session_invalid）不改变既有段的行为', async () => {
  const client = mockMeting();
  const gdstudio = mockGdstudio(async () => ({ url: 'https://gd/full.flac' }));
  const session = {
    tryResolveFullSource: async () => ({
      ok: false,
      failure: 'session_invalid' as const,
      detail: '账号登录态：登录已失效'
    })
  };
  const result = await resolveTrackSource(track({ playable: false }), client, { meting: client, gdstudio, session });
  assert.equal(result.channel, 'gdstudio');
});

test('失败归类：登录态「无权益」= 根因 → platform_marked 优先于换源失败', async () => {
  const client = mockMeting({
    search: async () => [],
    url: async () => ({ url: '' })
  });
  const session = {
    tryResolveFullSource: async () => ({
      ok: false,
      failure: 'no_entitlement' as const,
      detail: '账号登录态：仅试听片段'
    })
  };

  await assert.rejects(
    () => resolveTrackSource(track({ playable: false }), client, { meting: client, session }),
    (error: unknown) => {
      assert.ok(error instanceof ImportError);
      assert.equal(error.failure?.reason, 'platform_marked');
      assert.match(error.failure?.detail ?? '', /账号登录态/);
      return true;
    }
  );
});

test('失败归类：登录态网络失败不冒充根因（playable 曲按既有段归类）', async () => {
  const client = mockMeting({ search: async () => [], url: async () => ({ url: '' }) });
  const session = {
    tryResolveFullSource: async () => ({ ok: false, failure: 'network' as const, detail: '账号登录态：请求失败' })
  };

  await assert.rejects(
    () => resolveTrackSource(track({ playable: true }), client, { meting: client, session }),
    (error: unknown) => {
      assert.ok(error instanceof ImportError);
      // 既有段：平台直试 no_url + 换源未命中 no_match ⇒ 按既有优先级取 no_match；
      // 关键是**没有**被登录态段的失败冒充成 platform_marked（根因口径不被污染）。
      assert.equal(error.failure?.reason, 'no_match');
      assert.match(error.failure?.detail ?? '', /账号登录态/);
      return true;
    }
  );
});

test('未登录（provider 返回 null）→ 与无 session deps 时行为一致', async () => {
  const client = mockMeting({ url: async () => ({ url: 'https://platform/direct' }) });
  const session = { tryResolveFullSource: async () => null };

  const withNone = await resolveTrackSource(track(), client);
  const withNull = await resolveTrackSource(track(), client, { meting: client, session });
  assert.deepEqual(withNull, withNone);
});
