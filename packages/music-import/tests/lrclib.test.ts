import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLrclibClient, parseRetryAfter } from '../src/providers/lrclib.js';
import { ImportError } from '../src/types.js';

function jsonResponse(body: unknown, init: { status?: number; retryAfter?: string } = {}): Response {
  const status = init.status ?? 200;
  const headers = new Headers();
  if (init.retryAfter) headers.set('retry-after', init.retryAfter);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers,
    json: async () => body
  } as unknown as Response;
}

test('命中：归一化标题/艺人精确相等且 syncedLyrics 非空', async () => {
  let capturedUrl = '';
  const fetchImpl = (async (url: string) => {
    capturedUrl = String(url);
    return jsonResponse([{ trackName: '夜に駆ける', artistName: 'YOASOBI', syncedLyrics: '[00:01.00]走れ' }]);
  }) as unknown as typeof fetch;

  const client = createLrclibClient({ fetch: fetchImpl, timeoutMs: 1000 });
  const lrc = await client.findLyrics({ title: '夜に駆ける', artists: ['YOASOBI'] });

  assert.equal(lrc, '[00:01.00]走れ');
  assert.ok(capturedUrl.includes('/api/search?'));
  assert.ok(capturedUrl.includes('track_name='));
});

test('过滤：不同曲目 / 只有 plainLyrics 的候选被跳过', async () => {
  const fetchImpl = (async () =>
    jsonResponse([
      { trackName: '别的歌', artistName: 'YOASOBI', syncedLyrics: '[00:01.00]x' },
      { trackName: '夜に駆ける', artistName: '别人', syncedLyrics: '[00:02.00]y' },
      { trackName: '夜に駆ける', artistName: 'YOASOBI', syncedLyrics: '' }
    ])) as unknown as typeof fetch;

  const client = createLrclibClient({ fetch: fetchImpl, timeoutMs: 1000 });
  const lrc = await client.findLyrics({ title: '夜に駆ける', artists: ['YOASOBI'] });
  assert.equal(lrc, null);
});

test('429 读 Retry-After 退避一次后重试成功', async () => {
  let calls = 0;
  const slept: number[] = [];
  const fetchImpl = (async () => {
    calls += 1;
    if (calls === 1) return jsonResponse([], { status: 429, retryAfter: '0' });
    return jsonResponse([{ trackName: '夜に駆ける', artistName: 'YOASOBI', syncedLyrics: '[00:01.00]走れ' }]);
  }) as unknown as typeof fetch;

  const client = createLrclibClient({
    fetch: fetchImpl,
    timeoutMs: 1000,
    sleep: async (ms) => {
      slept.push(ms);
    }
  });
  const lrc = await client.findLyrics({ title: '夜に駆ける', artists: ['YOASOBI'] });

  assert.equal(lrc, '[00:01.00]走れ');
  assert.equal(calls, 2);
  assert.deepEqual(slept, [0]);
});

test('429 重试仍为 429 → 抛 network', async () => {
  const fetchImpl = (async () => jsonResponse([], { status: 429, retryAfter: '0' })) as unknown as typeof fetch;
  const client = createLrclibClient({ fetch: fetchImpl, timeoutMs: 1000, sleep: async () => {} });

  await assert.rejects(
    () => client.findLyrics({ title: 'x', artists: ['y'] }),
    (error: unknown) => error instanceof ImportError && error.code === 'network'
  );
});

test('超时 → 抛 network', async () => {
  const fetchImpl = ((_url: string, init: { signal?: AbortSignal }) =>
    new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    })) as unknown as typeof fetch;

  const client = createLrclibClient({ fetch: fetchImpl, timeoutMs: 20 });
  await assert.rejects(
    () => client.findLyrics({ title: 'x', artists: ['y'] }),
    (error: unknown) => error instanceof ImportError && error.message.includes('超时')
  );
});

test('parseRetryAfter：秒数 / 缺失回落', () => {
  assert.equal(parseRetryAfter('5'), 5000);
  assert.equal(parseRetryAfter(null), 1000);
});
