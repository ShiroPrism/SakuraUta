/**
 * 搜索分页契约（0.63.0）：executeSearch 透传 cursor/targetHits，响应带 page 元数据；
 * 整词早退仍刻意不带 primaryTerm；handler 负责 limit 钳制与 cursor 解析。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { executeSearch } from '../src/main/services/searchEngine.ts';
import { handleSearchRequest } from '../src/main/handlers/queryHandlers.ts';

const token = (surface, base, pos, reading) => ({
  surface,
  base,
  pos,
  ...(reading ? { reading } : {}),
  lang: 'ja'
});

function makeAnalyzer(routed, jaPath = null) {
  return {
    async analyze() {
      return routed;
    },
    async analyzeForSearch() {
      return { routed, jaPath };
    }
  };
}

function hit(songId, time, rawText) {
  return {
    songId,
    time,
    rawText,
    mediaKind: 'audio',
    tokens: [{ surface: rawText, base: rawText, pos: '名詞-普通名詞-一般', matched: true }]
  };
}

test('executeSearch raw：分页响应透传 cursor/targetHits，并带 page 元数据', async () => {
  const calls = [];
  const service = {
    async searchRawPage(query, options) {
      calls.push({ query, options });
      return {
        hits: [hit('song-a', 1, '君の名'), hit('song-a', 2, '君の声')],
        totalHits: 5,
        totalGroups: 2,
        nextCursor: '2',
        hasMore: true
      };
    }
  };

  const response = await executeSearch('君', null, service, {
    mode: 'raw',
    page: { cursor: '0', limit: 200 },
    revision: 7
  });

  assert.deepEqual(calls, [{ query: '君', options: { cursor: '0', targetHits: 200 } }]);
  assert.equal(response.query.mode, 'raw');
  assert.deepEqual(response.page, {
    totalHits: 5,
    totalGroups: 2,
    nextCursor: '2',
    hasMore: true,
    revision: 7
  });
  assert.equal(response.results[0].hits.length, 2);
});

test('executeSearch raw：没有分页方法时退回全量，page.hasMore=false', async () => {
  const service = {
    async searchRaw() {
      return [hit('song-a', 1, '君の名'), hit('song-b', 2, '君の声')];
    }
  };
  const response = await executeSearch('君', null, service, {
    mode: 'raw',
    page: { cursor: null, limit: 200 },
    revision: 3
  });
  assert.deepEqual(response.page, {
    totalHits: 2,
    totalGroups: 2,
    nextCursor: null,
    hasMore: false,
    revision: 3
  });
});

test('executeSearch vocabulary：最终路径把 cursor/targetHits/primaryTerm 交给 searchPage', async () => {
  const analyzer = makeAnalyzer([token('夢', '夢', '名詞-普通名詞-一般', 'ゆめ')]);
  const calls = [];
  const service = {
    async searchPage(terms, options) {
      calls.push({ terms: [...terms], options });
      return {
        hits: [hit('song-yume', 1, '夢')],
        totalHits: 1,
        totalGroups: 1,
        nextCursor: null,
        hasMore: false
      };
    }
  };

  const response = await executeSearch('夢', analyzer, service, {
    page: { cursor: '4', limit: 200 },
    revision: 11
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.cursor, '4');
  assert.equal(calls[0].options.targetHits, 200);
  assert.equal(calls[0].options.primaryTerm, '夢');
  assert.deepEqual(calls[0].options.primaryBaseForms, ['夢']);
  assert.equal(response.query.mode, 'vocabulary');
  assert.equal(response.page.totalHits, 1);
  assert.equal(response.page.revision, 11);
});

test('executeSearch 整词早退：分页时仍刻意不带 primaryTerm', async () => {
  const analyzer = makeAnalyzer([
    token('食べる', '食べる', '動詞-一般', 'たべる'),
    token('寝る', '寝る', '動詞-一般', 'ねる')
  ]);
  const calls = [];
  const service = {
    async searchPage(terms, options) {
      calls.push({ terms: [...terms], options });
      return {
        hits: [hit('song-verb', 1, '食べる寝る')],
        totalHits: 1,
        totalGroups: 1,
        nextCursor: null,
        hasMore: false
      };
    }
  };

  const response = await executeSearch('食べる寝る', analyzer, service, {
    page: { limit: 200 },
    revision: 1
  });

  assert.equal(calls.length, 1, '整词早退有命中后不得继续查窄候选 / 完整候选');
  assert.equal(calls[0].options.primaryTerm, undefined, '早退刻意不带 primaryTerm');
  assert.equal(response.page.totalHits, 1);
});

test('executeSearch 整词早退：当前页为空但 totalHits>0 时不得回退到窄候选 / 完整候选', async () => {
  const analyzer = makeAnalyzer([
    token('食べる', '食べる', '動詞-一般', 'たべる'),
    token('寝る', '寝る', '動詞-一般', 'ねる')
  ]);
  const calls = [];
  const service = {
    async searchPage(terms, options) {
      calls.push({ terms: [...terms], options });
      // 游标越界：该页没有命中，但整次查询确实有结果。
      return { hits: [], totalHits: 5, totalGroups: 3, nextCursor: null, hasMore: false };
    }
  };

  const response = await executeSearch('食べる寝る', analyzer, service, {
    page: { cursor: '9', limit: 200 },
    revision: 1
  });

  assert.equal(calls.length, 1, '早退判定必须用 totalHits，不能因当前页为空就回退');
  assert.equal(calls[0].options.cursor, '9');
  assert.deepEqual(response.results, []);
  assert.equal(response.page.totalHits, 5, '总数语义来自整次查询，不是当前页');
  assert.equal(response.page.hasMore, false);
});

test('executeSearch 窄候选：分页透传 cursor，空页同样按 totalHits 早退', async () => {
  const analyzer = makeAnalyzer([token('潜在的', '潜在的', '名詞-普通名詞-一般', 'せんざいてき')]);
  const calls = [];
  const service = {
    async searchPage(terms, options) {
      calls.push({ terms: [...terms], options });
      return { hits: [], totalHits: 3, totalGroups: 2, nextCursor: null, hasMore: false };
    }
  };

  const response = await executeSearch('潜在的', analyzer, service, {
    page: { cursor: '2', limit: 200 },
    revision: 1
  });

  assert.equal(calls.length, 1, '窄候选有结果（totalHits>0）后不得继续查完整候选');
  assert.equal(calls[0].options.cursor, '2');
  assert.equal(calls[0].options.primaryTerm, '潜在的');
  assert.equal(response.page.totalHits, 3);
});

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

async function callHandler(url) {
  const calls = [];
  const handler = async (word, mode, page) => {
    calls.push({ word, mode, page });
    return {
      results: [],
      query: { mode, originalWord: word, word, normalizedByWanakana: false, candidates: [], tokens: [] },
      page: { totalHits: 0, totalGroups: 0, nextCursor: null, hasMore: false, revision: 0 }
    };
  };
  const res = makeRes();
  const handled = await handleSearchRequest({ url, headers: { host: 'localhost' }, method: 'GET' }, res, handler);
  return { handled, calls, res };
}

test('handleSearchRequest：cursor/limit 解析与钳制', async () => {
  let result = await callHandler('/api/search?word=x');
  assert.equal(result.handled, true);
  assert.deepEqual(result.calls.at(-1).page, { cursor: undefined, limit: 200 });

  result = await callHandler('/api/search?word=x&cursor=8&limit=99999');
  assert.deepEqual(result.calls.at(-1).page, { cursor: '8', limit: 2000 });

  result = await callHandler('/api/search?word=x&limit=0');
  assert.deepEqual(result.calls.at(-1).page, { cursor: undefined, limit: 1 });

  result = await callHandler('/api/search?word=x&limit=abc&cursor=');
  assert.deepEqual(result.calls.at(-1).page, { cursor: undefined, limit: 200 });
});
