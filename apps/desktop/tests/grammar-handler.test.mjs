import { test } from 'node:test';
import assert from 'node:assert/strict';

import { handleLyricGrammarRequest } from '../src/main/handlers/grammarHandlers.ts';

function makeRequest({ method = 'GET', url = '/api/lyric-grammar?songId=song-1' } = {}) {
  return { method, url, headers: {} };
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

test('五态全部 200 + 原样透传，handler 不重写业务结果', async () => {
  const statuses = [
    {
      status: 'ready',
      contentHash: 'sha256:' + '1'.repeat(64),
      alignment: 'full',
      matchedLineCount: 1,
      totalLineCount: 1,
      unmatchedLineCount: 0,
      analysis: {}
    },
    { status: 'missing', contentHash: 'sha256:' + '2'.repeat(64) },
    { status: 'unsupported', reason: 'video' },
    { status: 'invalid', code: 'schema-invalid', message: '语法分析文件不符合 Schema v4' },
    { status: 'unmatched', expected: 'sha256:' + '3'.repeat(64), actual: 'sha256:' + '4'.repeat(64) }
  ];
  for (const status of statuses) {
    const res = makeResponse();
    let receivedSongId = '';
    assert.equal(
      await handleLyricGrammarRequest(makeRequest(), res, async (songId) => {
        receivedSongId = songId;
        return status;
      }),
      true
    );
    assert.equal(res.statusCode, 200);
    assert.equal(receivedSongId, 'song-1');
    assert.deepEqual(res.json(), status);
  }
});

test('缺 songId → 400；非 GET → 405；非本端点 → false', async () => {
  const missing = makeResponse();
  await handleLyricGrammarRequest(makeRequest({ url: '/api/lyric-grammar' }), missing, async () => {
    throw new Error('must not call service');
  });
  assert.equal(missing.statusCode, 400);

  const wrongMethod = makeResponse();
  await handleLyricGrammarRequest(makeRequest({ method: 'POST' }), wrongMethod, async () => ({
    status: 'missing',
    contentHash: 'sha256:' + '0'.repeat(64)
  }));
  assert.equal(wrongMethod.statusCode, 405);

  const other = makeResponse();
  assert.equal(
    await handleLyricGrammarRequest(makeRequest({ url: '/api/song-lines?songId=x' }), other, async () => {
      throw new Error('must not call service');
    }),
    false
  );
  assert.equal(other.statusCode, null);

  const lookalike = makeResponse();
  assert.equal(
    await handleLyricGrammarRequest(makeRequest({ url: '/api/lyric-grammar-extra?songId=x' }), lookalike, async () => {
      throw new Error('must not call service');
    }),
    false
  );
});

test('service 未预期异常 → 500 + 固定文案（不泄漏内部错误）', async () => {
  const res = makeResponse();
  await handleLyricGrammarRequest(makeRequest(), res, async () => {
    throw new Error('F:/secret/internal-stack');
  });
  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.json(), { error: 'Lyric grammar failed' });
});
