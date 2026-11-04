/**
 * 原文搜索分流（ADR-0054）：mode=raw 不依赖分析器；词汇模式仍要求分析器。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { executeSearch } from '../src/main/services/searchEngine.ts';
import { handleSearchRequest } from '../src/main/handlers/queryHandlers.ts';

function makeService() {
  return {
    async searchRaw(query) {
      return [
        {
          songId: 'song-1',
          time: 1,
          rawText: `原文 ${query}`,
          mediaKind: 'audio',
          tokens: [],
          matches: [{ start: 3, end: 3 + query.length }]
        }
      ];
    }
  };
}

test('executeSearch raw：analyzer=null 仍可搜索，返回 mode=raw + matches + 空 tokens', async () => {
  const response = await executeSearch('你好', null, makeService(), { mode: 'raw' });
  assert.equal(response.query.mode, 'raw');
  assert.equal(response.query.originalWord, '你好');
  assert.equal(response.query.candidates.length, 0);
  assert.equal(response.results[0].hits[0].tokens.length, 0);
  assert.deepEqual(response.results[0].hits[0].matches, [{ start: 3, end: 5 }]);
});

test('executeSearch vocabulary：analyzer=null 仍显式报错', async () => {
  await assert.rejects(() => executeSearch('食べる', null, makeService(), { mode: 'vocabulary' }), /搜索后端未就绪/);
});

test('handleSearchRequest 解析 mode=raw / 缺省 vocabulary', async () => {
  const calls = [];
  const handler = async (word, mode) => {
    calls.push({ word, mode });
    return {
      results: [],
      query: { mode, originalWord: word, word, normalizedByWanakana: false, candidates: [], tokens: [] }
    };
  };
  const makeRes = () => {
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
  };

  const rawRes = makeRes();
  assert.equal(
    await handleSearchRequest(
      { url: '/api/search?word=hello&mode=raw', headers: { host: 'localhost' }, method: 'GET' },
      rawRes,
      handler
    ),
    true
  );
  assert.deepEqual(calls.at(-1), { word: 'hello', mode: 'raw' });

  const defaultRes = makeRes();
  await handleSearchRequest(
    { url: '/api/search?word=ねこ', headers: { host: 'localhost' }, method: 'GET' },
    defaultRes,
    handler
  );
  assert.deepEqual(calls.at(-1), { word: 'ねこ', mode: 'vocabulary' });
});
