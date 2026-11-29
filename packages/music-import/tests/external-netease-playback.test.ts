import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ImportError, TRIAL_CLIP_BYTES, resolveNeteaseExternalPlaybackUrl } from '../src/index.js';
import type { SessionSourceProvider } from '../src/types.js';
import { mockGdstudio, mockMeting } from './mock-meting.js';

test('resolveNeteaseExternalPlaybackUrl：已登录 VIP 优先走 netease-session 且不触及匿名或 gdstudio', async () => {
  let metingUrlCalls = 0;
  let gdstudioCalls = 0;
  let searchCalls = 0;
  const session: SessionSourceProvider = {
    async tryResolveFullSource() {
      return { ok: true, url: 'https://vip.music.example/full.flac' };
    }
  };
  const meting = mockMeting({
    url: async () => {
      metingUrlCalls += 1;
      return { url: 'https://anon.example/nope.mp3' };
    },
    search: async () => {
      searchCalls += 1;
      return [];
    }
  });
  const gdstudio = mockGdstudio(async () => {
    gdstudioCalls += 1;
    return { url: 'https://gd.example/nope.flac' };
  });

  const resolved = await resolveNeteaseExternalPlaybackUrl('2139365702', meting, gdstudio, session, {
    durationMs: 240_000
  });
  assert.deepEqual(resolved, {
    url: 'https://vip.music.example/full.flac',
    resolvedFrom: 'netease',
    channel: 'netease-session'
  });
  assert.equal(metingUrlCalls, 0);
  assert.equal(gdstudioCalls, 0);
  assert.equal(searchCalls, 0);
});

test('resolveNeteaseExternalPlaybackUrl：登录态未取到完整音源 & 匿名返回 30s 试听片段时拒绝片段并回退 gdstudio', async () => {
  let searchCalls = 0;
  const session: SessionSourceProvider = {
    async tryResolveFullSource() {
      return { ok: false, failure: 'no_entitlement', detail: '30 秒试听片段' };
    }
  };
  const meting = mockMeting({
    url: async () => ({
      url: 'https://jd-musicrep-ts.example/30s.mp3',
      size: TRIAL_CLIP_BYTES,
      freeTrialInfo: { start: 0, end: 30 }
    }),
    search: async () => {
      searchCalls += 1;
      return [];
    }
  });
  const gdstudio = mockGdstudio(async (id) => ({
    url: `https://gd.example/${id}.flac`
  }));

  const resolved = await resolveNeteaseExternalPlaybackUrl('2139365702', meting, gdstudio, session, {
    durationMs: 240_000
  });
  assert.deepEqual(resolved, {
    url: 'https://gd.example/2139365702.flac',
    resolvedFrom: 'netease',
    channel: 'gdstudio'
  });
  assert.equal(searchCalls, 0);
});

test('resolveNeteaseExternalPlaybackUrl：免费完整曲目走 platform 通道且不触发 gdstudio', async () => {
  let gdstudioCalls = 0;
  const meting = mockMeting({
    url: async () => ({
      url: 'https://jdymusic.example/full.mp3',
      size: 12_800_000,
      freeTrialInfo: null
    })
  });
  const gdstudio = mockGdstudio(async () => {
    gdstudioCalls += 1;
    return { url: 'https://gd.example/unused.flac' };
  });

  const resolved = await resolveNeteaseExternalPlaybackUrl('123456', meting, gdstudio, undefined, {
    durationMs: 240_000
  });
  assert.deepEqual(resolved, {
    url: 'https://jdymusic.example/full.mp3',
    resolvedFrom: 'netease',
    channel: 'platform'
  });
  assert.equal(gdstudioCalls, 0);
});

test('resolveNeteaseExternalPlaybackUrl：全通道失败抛 ImportError(no_source) 且不走酷我搜索换源', async () => {
  let searchCalls = 0;
  const meting = mockMeting({
    url: async () => ({ url: 'https://trial.example/30s.mp3', size: TRIAL_CLIP_BYTES }),
    search: async () => {
      searchCalls += 1;
      return [];
    }
  });
  const gdstudio = mockGdstudio(async () => ({ url: '', emptyRetries: 3 }));

  await assert.rejects(
    () => resolveNeteaseExternalPlaybackUrl('2139365702', meting, gdstudio, undefined, { durationMs: 240_000 }),
    (err: unknown) => {
      assert.ok(err instanceof ImportError);
      assert.equal(err.code, 'no_source');
      assert.match(err.message, /试听片段/);
      assert.match(err.message, /GD音乐台/);
      return true;
    }
  );
  assert.equal(searchCalls, 0);
});
