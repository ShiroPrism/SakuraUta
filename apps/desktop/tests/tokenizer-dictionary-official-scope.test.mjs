/**
 * 分词词典列表 handler（ADR-0057）：scope 已移除，数据层返回全部 7 套。
 * 传输层只透传 rebuilding；列表内容由 `dictionaryAssets.getDictionaryStatus` 决定。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleTokenizerDictionariesListRequest } from '../src/main/handlers/tokenizerDictionaryHandlers.ts';

function makeContext() {
  const calls = [];
  return {
    calls,
    async getStatus(options) {
      calls.push(options);
      return {
        bindingVersion: '6.2.0',
        rebuilding: false,
        ja: { desired: 'ipadic', effective: 'ipadic', rebuildRequired: false },
        zh: { desired: 'cc-cedict', effective: 'cc-cedict', rebuildRequired: false },
        items: []
      };
    },
    startDownload: () => ({ started: false }),
    select: async () => ({ ok: false, reason: 'unused' }),
    remove: async () => ({ removed: false, reason: 'unused' }),
    isDownloading: () => false,
    isRebuilding: () => false,
    isIndexTaskRunning: () => false,
    isIndexing: () => false
  };
}

function makeRes() {
  const res = {
    status: 0,
    body: '',
    writeHead(status) {
      res.status = status;
    },
    end(body) {
      res.body = body;
    }
  };
  return res;
}

test('列表接口只透传 rebuilding，不再解析 scope', async () => {
  const context = makeContext();
  const res = makeRes();
  assert.equal(
    await handleTokenizerDictionariesListRequest(
      { url: '/api/tokenizer-dictionaries', headers: { host: 'localhost' }, method: 'GET' },
      res,
      context
    ),
    true
  );
  assert.deepEqual(context.calls.at(-1), { rebuilding: false });

  const allRes = makeRes();
  await handleTokenizerDictionariesListRequest(
    { url: '/api/tokenizer-dictionaries?scope=all', headers: { host: 'localhost' }, method: 'GET' },
    allRes,
    context
  );
  assert.deepEqual(context.calls.at(-1), { rebuilding: false }, '旧的 ?scope=all 不应再影响数据层');
  assert.equal(JSON.parse(allRes.body).items.length, 0);
});

test('非 GET / 其他路径不接管', async () => {
  const context = makeContext();
  assert.equal(
    await handleTokenizerDictionariesListRequest(
      { url: '/api/tokenizer-dictionaries', headers: { host: 'localhost' }, method: 'POST' },
      makeRes(),
      context
    ),
    false
  );
  assert.equal(
    await handleTokenizerDictionariesListRequest(
      { url: '/api/other', headers: { host: 'localhost' }, method: 'GET' },
      makeRes(),
      context
    ),
    false
  );
});
