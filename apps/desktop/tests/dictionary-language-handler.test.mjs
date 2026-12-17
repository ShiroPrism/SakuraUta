/**
 * 词典语种隔离路由（ADR-0082）：
 * - `PATCH /api/dictionaries/:id/language` 校验 `ja | en | zh | ko | null`
 * - `GET /api/word-detail?lang=` 透传 token 原语种给 lookup
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  handleUpdateDictionaryLanguageRequest,
  handleWordDetailRequest
} from '../src/main/handlers/dictionaryHandlers.ts';

function makeRequest(method, url, body) {
  const encoded = body === undefined ? '' : JSON.stringify(body);
  return {
    method,
    url,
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

test('PATCH /api/dictionaries/:id/language：接受四语与 null，非法值返回 400', async () => {
  for (const invalid of ['fr', 123, undefined, 'JA']) {
    const res = makeResponse();
    let called = false;
    const handled = await handleUpdateDictionaryLanguageRequest(
      makeRequest('PATCH', '/api/dictionaries/dict-1/language', { sourceLanguage: invalid }),
      res,
      async () => {
        called = true;
        return true;
      }
    );
    assert.equal(handled, true);
    assert.equal(res.statusCode, 400);
    assert.equal(called, false);
  }

  for (const valid of ['ja', 'en', 'zh', 'ko', null]) {
    const res = makeResponse();
    let captured = null;
    const handled = await handleUpdateDictionaryLanguageRequest(
      makeRequest('PATCH', '/api/dictionaries/dict%201/language', { sourceLanguage: valid }),
      res,
      async (id, sourceLanguage) => {
        captured = { id, sourceLanguage };
        return true;
      }
    );
    assert.equal(handled, true);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(captured, { id: 'dict 1', sourceLanguage: valid });
  }
});

test('GET /api/word-detail：把 ?lang= 原样透传给 lookup', async () => {
  let captured = null;
  const res = makeResponse();
  const handled = await handleWordDetailRequest(
    makeRequest('GET', '/api/word-detail?surface=%EC%82%AC%EB%9E%91&base=%EC%82%AC%EB%9E%91&lang=ko&anki=1'),
    res,
    async (candidates, sourceLanguage) => {
      captured = { candidates, sourceLanguage };
      return [];
    }
  );
  assert.equal(handled, true);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(captured, { candidates: ['사랑'], sourceLanguage: 'ko' });
  assert.deepEqual(res.json().ankiDefinitions, []);
});
