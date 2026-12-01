/**
 * `/api/word-stats` transport 校验与响应整形（环境无关）。
 *
 * 统计本身在长驻只读 worker 内执行；本测试钉住 POST-only、严格参数边界、
 * not_ready 状态码与响应形状（matchedWords / 无 count）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleWordStatsRequest } from '../src/main/handlers/queryHandlers.ts';

function makeRequest(method, body) {
  const encoded = body === undefined ? '' : JSON.stringify(body);
  return {
    method,
    url: '/api/word-stats',
    headers: { host: '127.0.0.1:3001', 'content-type': 'application/json' },
    async *[Symbol.asyncIterator]() {
      if (encoded) {
        yield Buffer.from(encoded);
      }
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
      tokenCount: 2
    }
  ],
  totalSongs: 1,
  totalCount: 2,
  totalWords: 1,
  matchedWords: 1,
  hasMore: false
};

const validBody = {
  lang: 'ja',
  scope: 'library',
  pos: 'content',
  sort: 'songCount'
};

test('非 word-stats 路径不接管', async () => {
  const res = makeResponse();
  const request = {
    ...makeRequest('POST', validBody),
    url: '/api/search?word=x'
  };
  assert.equal(await handleWordStatsRequest(request, res, async () => result), false);
  assert.equal(res.statusCode, null);
});

test('GET 与非 POST 方法一律 405', async () => {
  for (const method of ['GET', 'PUT', 'DELETE']) {
    const res = makeResponse();
    assert.equal(await handleWordStatsRequest(makeRequest(method, validBody), res, async () => result), true);
    assert.equal(res.statusCode, 405, method);
  }
});

test('非法 JSON / 缺失必填参数 / 非法枚举 → 400 且不查询', async () => {
  let calls = 0;
  const getStats = async () => {
    calls += 1;
    return result;
  };

  const invalidJson = {
    ...makeRequest('POST'),
    async *[Symbol.asyncIterator]() {
      yield Buffer.from('{');
    }
  };
  let res = makeResponse();
  await handleWordStatsRequest(invalidJson, res, getStats);
  assert.equal(res.statusCode, 400);

  for (const body of [
    {},
    { ...validBody, scope: 'nope' },
    { ...validBody, pos: 'nope' },
    { ...validBody, lang: 'nope' },
    { ...validBody, sort: 'nope' },
    { ...validBody, initial: 1 },
    { ...validBody, singleOnly: 'true' },
    { ...validBody, limit: 0 },
    { ...validBody, limit: 1001 },
    { ...validBody, limit: 1.5 },
    { ...validBody, offset: -1 },
    { ...validBody, offset: 1.5 }
  ]) {
    res = makeResponse();
    await handleWordStatsRequest(makeRequest('POST', body), res, getStats);
    assert.equal(res.statusCode, 400, JSON.stringify(body));
  }
  assert.equal(calls, 0);
});

test('首字按语言严格校验；singleOnly 只接受 boolean', async () => {
  for (const body of [
    { ...validBody, initial: 'が' },
    { ...validBody, initial: 'A' },
    { ...validBody, lang: 'en', initial: 'あ' },
    { ...validBody, lang: 'en', initial: 'other' }
  ]) {
    const res = makeResponse();
    await handleWordStatsRequest(makeRequest('POST', body), res, async () => result);
    assert.equal(res.statusCode, 400, JSON.stringify(body));
  }

  for (const body of [
    { ...validBody, initial: 'か' },
    { ...validBody, initial: 'other' },
    { ...validBody, lang: 'en', initial: 'a' },
    { ...validBody, lang: 'en', initial: 'Z' },
    { ...validBody, lang: 'zh', initial: 'k' },
    { ...validBody, lang: 'zh', initial: 'other' },
    { ...validBody, lang: 'ko', initial: 'ㅅ' },
    { ...validBody, lang: 'ko', initial: 'other' }
  ]) {
    const res = makeResponse();
    await handleWordStatsRequest(makeRequest('POST', body), res, async () => result);
    assert.equal(res.statusCode, 200, JSON.stringify(body));
  }
});

test('中文与韩语统计响应：韩语填充修订版罗马字、中文不复制拼音作罗马音', async () => {
  const res = makeResponse();
  await handleWordStatsRequest(makeRequest('POST', { ...validBody, lang: 'ko', initial: 'ㅅ' }), res, async () => ({
    entries: [
      { lang: 'ko', word: '사랑하다', reading: '', pos: 'VV', songCount: 1, tokenCount: 2 },
      { lang: 'zh', word: '快乐', reading: 'kuài lè', pos: 'a', songCount: 1, tokenCount: 1 }
    ],
    totalSongs: 1,
    totalCount: 3,
    totalWords: 2,
    matchedWords: 2,
    hasMore: false
  }));
  assert.equal(res.statusCode, 200);
  const payload = res.json();
  assert.equal(payload.entries[0].romaji, 'saranghada');
  assert.equal(payload.entries[1].romaji, '');
});

test('media 只接受单个合法 songId；songIds 只允许 playlist', async () => {
  for (const body of [
    { ...validBody, scope: 'media' },
    { ...validBody, scope: 'media', songId: 'x'.repeat(1025) },
    { ...validBody, scope: 'media', songId: 'bad\u0000id' },
    { ...validBody, scope: 'media', songId: 'song-a', songIds: [] },
    { ...validBody, scope: 'library', songIds: [] },
    { ...validBody, scope: 'playlist', songId: 'song-a', songIds: ['song-a'] },
    { ...validBody, scope: 'playlist', songIds: 'not-an-array' },
    { ...validBody, scope: 'playlist', songIds: [1, 2] }
  ]) {
    const res = makeResponse();
    await handleWordStatsRequest(makeRequest('POST', body), res, async () => result);
    assert.equal(res.statusCode, 400, JSON.stringify(body));
  }
});

test('media 合法请求传递 songId / initial / singleOnly / limit / offset', async () => {
  let captured = null;
  let capturedScope = null;
  const res = makeResponse();
  await handleWordStatsRequest(
    makeRequest('POST', {
      lang: 'ja',
      scope: 'media',
      pos: 'content',
      songId: 'remote:netease:42',
      initial: 'あ',
      singleOnly: true,
      limit: 500,
      offset: 500
    }),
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
  assert.equal(captured.initial, 'あ');
  assert.equal(captured.singleOnly, true);
  assert.equal(captured.limit, 500);
  assert.equal(captured.offset, 500);
  assert.equal(captured.sort, 'tokenCount');
});

test('缺省 lang/sort/limit/offset 与 playlist 超长 songIds', async () => {
  const songIds = Array.from({ length: 800 }, (_, index) => `25時、ナイトコードで。 - 曲${index}`);
  let captured = null;
  const res = makeResponse();
  await handleWordStatsRequest(
    makeRequest('POST', { scope: 'playlist', pos: 'content', songIds }),
    res,
    async (options) => {
      captured = options;
      return result;
    }
  );

  assert.equal(res.statusCode, 200);
  assert.equal(captured.lang, 'ja');
  assert.equal(captured.sort, 'songCount');
  assert.equal(captured.limit, 500);
  assert.equal(captured.offset, 0);
  assert.equal(captured.initial, undefined);
  assert.equal(captured.singleOnly, false);
  assert.equal(captured.songIds.length, songIds.length);
});

test('空播放队列直接 200 空结果，不调用统计', async () => {
  let calls = 0;
  const res = makeResponse();
  await handleWordStatsRequest(
    makeRequest('POST', { scope: 'playlist', pos: 'content', songIds: [] }),
    res,
    async () => {
      calls += 1;
      return result;
    }
  );

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), {
    entries: [],
    totalSongs: 0,
    totalCount: 0,
    totalWords: 0,
    matchedWords: 0,
    hasMore: false
  });
  assert.equal(calls, 0);
});

test('not_ready → 503 固定文案；其它错误 → 500', async () => {
  const notReady = makeResponse();
  await handleWordStatsRequest(makeRequest('POST', validBody), notReady, async () => {
    throw Object.assign(new Error('missing meta'), { code: 'not_ready' });
  });
  assert.equal(notReady.statusCode, 503);
  assert.deepEqual(notReady.json(), {
    error: '词频统计尚未准备好，请先重建索引',
    code: 'not_ready'
  });

  const failed = makeResponse();
  await handleWordStatsRequest(makeRequest('POST', validBody), failed, async () => {
    throw new Error('boom');
  });
  assert.equal(failed.statusCode, 500);
  assert.deepEqual(failed.json(), { error: 'Word stats failed' });
});

test('响应含 matchedWords 且 entry 不再含 count', async () => {
  const res = makeResponse();
  await handleWordStatsRequest(makeRequest('POST', validBody), res, async () => ({
    ...result,
    matchedWords: 7
  }));

  assert.equal(res.statusCode, 200);
  const payload = res.json();
  assert.equal(payload.matchedWords, 7);
  assert.equal(payload.entries[0].tokenCount, 2);
  assert.equal('count' in payload.entries[0], false);
  assert.equal(payload.entries[0].percentage, 1);
});
