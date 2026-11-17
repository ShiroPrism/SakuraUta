/**
 * `/api/word-stats` transport 校验与响应整形（环境无关）。
 *
 * 统计本身在 reader worker 内执行；本测试只钉住 handler 的输入边界：
 * media 只接受单个合法 songId、sort 按范围回落、失败显式 500。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleWordStatsRequest } from '../src/main/handlers/queryHandlers.ts';

function makeRequest(url) {
  return { method: 'GET', url, headers: { host: '127.0.0.1:3001' } };
}

function makePostRequest(body) {
  const encoded = JSON.stringify(body);
  return {
    method: 'POST',
    url: '/api/word-stats',
    headers: { host: '127.0.0.1:3001', 'content-type': 'application/json' },
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(encoded);
    }
  };
}

function makeResponse() {
  const res = {
    statusCode: null,
    bodyText: null,
    json() {
      return JSON.parse(res.bodyText);
    },
    writeHead(code) {
      res.statusCode = code;
    },
    end(data) {
      res.bodyText = data ?? null;
    }
  };
  return res;
}

const result = {
  entries: [
    {
      lang: 'ja',
      word: '愛',
      reading: 'あい',
      pos: '名詞-一般',
      songCount: 1,
      tokenCount: 2,
      count: 2
    }
  ],
  totalSongs: 1,
  totalCount: 2,
  totalWords: 1
};

test('非 word-stats 路径不接管', async () => {
  const res = makeResponse();
  assert.equal(await handleWordStatsRequest(makeRequest('/api/search?word=x'), res, async () => result), false);
  assert.equal(res.statusCode, null);
});

test('media 缺 songId / 超长 / 控制字符 / 携带 songIds → 400 且不查询', async () => {
  let calls = 0;
  const getStats = async () => {
    calls += 1;
    return result;
  };

  for (const url of [
    '/api/word-stats?scope=media',
    `/api/word-stats?scope=media&songId=${'x'.repeat(1025)}`,
    '/api/word-stats?scope=media&songId=bad%00id',
    '/api/word-stats?scope=media&songId=song-a&songId=song-b',
    '/api/word-stats?scope=media&songId=song-a&songIds=song-b'
  ]) {
    const res = makeResponse();
    assert.equal(await handleWordStatsRequest(makeRequest(url), res, getStats), true);
    assert.equal(res.statusCode, 400, url);
  }
  assert.equal(calls, 0);
});

test('media 合法 songId → 传给统计层；缺省排序按次数', async () => {
  let captured = null;
  let capturedScope = null;
  const res = makeResponse();
  await handleWordStatsRequest(
    makeRequest('/api/word-stats?scope=media&songId=remote%3Anetease%3A42'),
    res,
    async (options, scope) => {
      captured = options;
      capturedScope = scope;
      return result;
    }
  );
  assert.equal(res.statusCode, 200);
  assert.equal(capturedScope, 'media');
  assert.deepEqual(captured.songIds, ['remote:netease:42']);
  assert.equal(captured.sort, 'tokenCount');
  assert.equal(res.json().entries[0].tokenCount, 2);
  assert.equal(res.json().entries[0].songCount, 1);
  assert.equal(res.json().totalSongs, 1);
});

test('曲库 / 队列缺省排序按歌曲数，非法 sort 按范围回落', async () => {
  for (const [url, expected] of [
    ['/api/word-stats?scope=library', 'songCount'],
    ['/api/word-stats?scope=playlist&songIds=song-a', 'songCount'],
    ['/api/word-stats?scope=library&sort=tokenCount', 'tokenCount'],
    ['/api/word-stats?scope=library&sort=nope', 'songCount'],
    ['/api/word-stats?scope=media&songId=song-a&sort=nope', 'tokenCount']
  ]) {
    let capturedSort = null;
    const res = makeResponse();
    await handleWordStatsRequest(makeRequest(url), res, async (options) => {
      capturedSort = options.sort;
      return result;
    });
    assert.equal(res.statusCode, 200, url);
    assert.equal(capturedSort, expected, url);
  }
});

test('lang=en 传给统计层；缺省 / 非法 lang 回落 ja', async () => {
  for (const [url, expected] of [
    ['/api/word-stats?scope=library&lang=en', 'en'],
    ['/api/word-stats?scope=library&lang=ja', 'ja'],
    ['/api/word-stats?scope=library&lang=nope', 'ja'],
    ['/api/word-stats?scope=library', 'ja']
  ]) {
    let capturedLang = null;
    const res = makeResponse();
    await handleWordStatsRequest(makeRequest(url), res, async (options) => {
      capturedLang = options.lang;
      return result;
    });
    assert.equal(res.statusCode, 200, url);
    assert.equal(capturedLang, expected, url);
  }
});

test('playlist 空队列直接 200 空结果，不调用统计；统计失败 500 + {error}', async () => {
  let calls = 0;
  const empty = makeResponse();
  await handleWordStatsRequest(makeRequest('/api/word-stats?scope=playlist'), empty, async () => {
    calls += 1;
    return result;
  });
  assert.equal(empty.statusCode, 200);
  assert.deepEqual(empty.json(), { entries: [], totalSongs: 0, totalCount: 0, totalWords: 0, hasMore: false });
  assert.equal(calls, 0);

  const failed = makeResponse();
  await handleWordStatsRequest(makeRequest('/api/word-stats?scope=library'), failed, async () => {
    throw new Error('boom');
  });
  assert.equal(failed.statusCode, 500);
  assert.deepEqual(failed.json(), { error: 'Word stats failed' });
});

test('library 忽略 songIds，非 media 不接受 songId', async () => {
  let captured = null;
  const libraryRes = makeResponse();
  await handleWordStatsRequest(
    makeRequest('/api/word-stats?scope=library&songIds=song-a'),
    libraryRes,
    async (options) => {
      captured = options;
      return result;
    }
  );
  assert.equal(libraryRes.statusCode, 200);
  assert.equal(captured.songIds, undefined, 'library 范围不得让 songIds 改变统计面');

  for (const url of [
    '/api/word-stats?scope=library&songId=song-a',
    '/api/word-stats?scope=playlist&songIds=song-a&songId=song-a'
  ]) {
    const res = makeResponse();
    await handleWordStatsRequest(makeRequest(url), res, async () => result);
    assert.equal(res.statusCode, 400, url);
  }
});

test('POST /api/word-stats 接受超长 playlist songIds（不再进入 URL）', async () => {
  const songIds = Array.from({ length: 800 }, (_, index) => `25時、ナイトコードで。 - 曲${index}`);
  let captured = null;
  const res = makeResponse();
  await handleWordStatsRequest(
    makePostRequest({ scope: 'playlist', pos: 'content', sort: 'songCount', songIds, limit: 200 }),
    res,
    async (options) => {
      captured = options;
      return result;
    }
  );
  assert.equal(res.statusCode, 200);
  assert.equal(captured.songIds.length, songIds.length);
  assert.equal(captured.sort, 'songCount');
  assert.equal(captured.limit, 200);
});

test('POST /api/word-stats 校验 songIds 形状与非法 JSON', async () => {
  for (const body of [
    { scope: 'playlist', songIds: 'not-an-array' },
    { scope: 'playlist', songIds: [1, 2] }
  ]) {
    const res = makeResponse();
    await handleWordStatsRequest(makePostRequest(body), res, async () => result);
    assert.equal(res.statusCode, 400);
  }

  const invalid = {
    method: 'POST',
    url: '/api/word-stats',
    headers: { host: '127.0.0.1:3001' },
    async *[Symbol.asyncIterator]() {
      yield Buffer.from('{');
    }
  };
  const res = makeResponse();
  await handleWordStatsRequest(invalid, res, async () => result);
  assert.equal(res.statusCode, 400);
});
