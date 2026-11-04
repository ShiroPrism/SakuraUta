/**
 * 分词词典列表 scope（ADR-0054）：官方设置页默认 official，调试页显式 all。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleTokenizerDictionariesListRequest } from '../src/main/handlers/tokenizerDictionaryHandlers.ts';
import { tokenizerDictionarySpecs } from '../src/main/services/dictionaryScope.ts';

function makeContext() {
  const calls = [];
  return {
    calls,
    async getStatus(options) {
      calls.push(options);
      return {
        bindingVersion: '6.2.0',
        desired: 'ipadic',
        effective: 'ipadic',
        rebuildRequired: false,
        rebuilding: false,
        items: []
      };
    },
    startDownload: () => ({ started: false }),
    select: async () => ({ ok: false, reason: 'unused' }),
    remove: async () => ({ removed: false, reason: 'unused' }),
    isDownloading: () => false,
    isRebuilding: () => false,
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

test('数据层 official 只返回四套日语；all 保留六套 catalog', () => {
  assert.deepEqual(
    tokenizerDictionarySpecs('official').map((spec) => spec.id),
    ['ipadic', 'ipadic-neologd', 'unidic', 'sudachidict']
  );
  const all = tokenizerDictionarySpecs('all').map((spec) => spec.id);
  assert.equal(all.length, 6);
  assert.ok(all.includes('ko-dic'));
  assert.ok(all.includes('cc-cedict'));
  assert.equal(tokenizerDictionarySpecs().length, 4, '缺省是 official');
});

test('默认 scope=official；?scope=all 才返回全部词典', async () => {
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
  assert.equal(context.calls.at(-1).scope, 'official');

  const allRes = makeRes();
  await handleTokenizerDictionariesListRequest(
    { url: '/api/tokenizer-dictionaries?scope=all', headers: { host: 'localhost' }, method: 'GET' },
    allRes,
    context
  );
  assert.equal(context.calls.at(-1).scope, 'all');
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
