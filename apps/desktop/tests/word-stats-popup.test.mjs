/**
 * 词频统计的词详情弹窗：快速换词与关闭后的迟到响应不得覆盖当前状态。
 *
 * 环境无关：stub 全局 fetch，用一个门闸控制第一次 /api/word-detail 的返回；
 * import 真实 composable，不启动 Electron、不连真实曲库。
 * 运行：pnpm check:renderer（由 tests/*.test.mjs 收集）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

let requestCount = 0;
let firstResponseGate;
let releaseFirstResponse;
let fetchMode = 'no-gate';

const jsonResponse = (data) =>
  new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });

const makeDetail = (term) => ({
  term,
  surface: term,
  base: term,
  previewGlosses: [`${term} gloss`],
  results: []
});

globalThis.window = { okashi: {} };
globalThis.fetch = async (input) => {
  const url = String(input);
  if (!url.includes('/api/word-detail')) {
    throw new Error(`unexpected fetch: ${url}`);
  }

  requestCount += 1;
  const term = new URL(url).searchParams.get('surface') ?? '';
  if (fetchMode === 'gated-first' && requestCount === 1) {
    firstResponseGate = new Promise((resolve) => {
      releaseFirstResponse = resolve;
    });
    await firstResponseGate;
  }
  return jsonResponse(makeDetail(term));
};

const { useWordStats } = await import('../src/renderer/composables/useWordStats.ts');

const makeEvent = (left = 10, bottom = 20) => ({
  currentTarget: {
    getBoundingClientRect: () => ({ left, bottom })
  }
});

const makeStat = (word) => ({
  lang: 'ja',
  word,
  reading: word === '君' ? 'きみ' : 'ゆめ',
  romaji: word === '君' ? 'kimi' : 'yume',
  pos: '名詞-一般',
  songCount: 1,
  tokenCount: 10,
  percentage: 1
});

const reset = () => {
  requestCount = 0;
  firstResponseGate = null;
  releaseFirstResponse = null;
  fetchMode = 'no-gate';
};

const waitFor = async (predicate, timeoutMs = 1000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return predicate();
};

test('快速切换两个词：先发后到的旧响应不得覆盖第二个词', async () => {
  reset();
  fetchMode = 'gated-first';
  const popup = useWordStats();

  const firstOpen = popup.openWordDetail(makeStat('君'), makeEvent(10, 20));
  assert.ok(await waitFor(() => requestCount === 1), '第一次请求已发出');

  const secondOpen = popup.openWordDetail(makeStat('夢'), makeEvent(30, 40));
  assert.ok(await waitFor(() => requestCount === 2), '第二次请求已发出');
  assert.equal(popup.isLoadingWordDetail.value, true, '第二个词在途时 loading 必须保持 true');
  await secondOpen;

  assert.equal(popup.detailToken.value?.surface, '夢');
  assert.equal(popup.wordDetail.value?.term, '夢', '第二个词先返回后应立即上屏');

  releaseFirstResponse();
  await firstOpen;

  assert.equal(popup.detailToken.value?.surface, '夢', '旧响应不得改写选中词');
  assert.equal(popup.wordDetail.value?.term, '夢', '旧响应不得覆盖第二个词的详情');
  assert.equal(popup.isLoadingWordDetail.value, false, '第二个请求结束后 loading 必须落回');
});

test('关闭后迟到响应：不得重新上屏，也不得把 loading 改成 true/false', async () => {
  reset();
  fetchMode = 'gated-first';
  const popup = useWordStats();

  const open = popup.openWordDetail(makeStat('君'), makeEvent());
  assert.ok(await waitFor(() => requestCount === 1));

  popup.closeWordDetail();
  assert.equal(popup.isWordDetailVisible.value, false);
  assert.equal(popup.detailToken.value, null);
  assert.equal(popup.wordDetail.value, null);
  assert.equal(popup.isLoadingWordDetail.value, false);

  releaseFirstResponse();
  await open;

  assert.equal(popup.isWordDetailVisible.value, false, '关闭后不得被迟到响应重新打开');
  assert.equal(popup.wordDetail.value, null, '关闭后不得写入迟到详情');
  assert.equal(popup.isLoadingWordDetail.value, false, '关闭后 loading 保持 false');
});
