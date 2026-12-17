/**
 * Anki 弹窗预查：目标牌组同词笔记、空例句槽、策略分类、失败降级与 HTTP 形状。
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { handleAnkiWordLookupRequest } from '../src/main/handlers/ankiHandlers.ts';
import { lookupAnkiWord } from '../src/main/services/ankiService.ts';
import {
  canSubmitForWordLookupMode,
  requiresWordDefinitionForMode,
  resolveAnkiWordLookupMode,
  showsNewWordOptions
} from '../src/renderer/utils/ankiWordLookup.ts';

const FIELDS = ['Word', 'Sentence1', 'Sentence2', 'Translation1', 'Translation2'];

function profile(duplicate = {}) {
  return {
    schemaVersion: 1,
    kind: 'anki-note-type-profile',
    id: 'lookup-test',
    displayName: 'Lookup test',
    roles: {
      word: { field: 'Word' },
      sentence: { fields: ['Sentence1', 'Sentence2'] },
      sentenceTranslation: { fields: ['Translation1', 'Translation2'] }
    },
    duplicate: { policy: 'append', matchField: 'Word', scope: 'deck', ...duplicate }
  };
}

let urlSeq = 0;
function nextUrl() {
  urlSeq += 1;
  return `http://anki-lookup-${urlSeq}`;
}

function request(overrides = {}) {
  return {
    baseForm: '茄子',
    ankiConnectUrl: nextUrl(),
    deckName: 'Deck',
    noteType: 'Generic',
    profile: profile(),
    ...overrides
  };
}

function noteFields({ sentence1 = '', sentence2 = '', translation1 = '', translation2 = '' } = {}) {
  return {
    Word: { value: '茄子' },
    Sentence1: { value: sentence1 },
    Sentence2: { value: sentence2 },
    Translation1: { value: translation1 },
    Translation2: { value: translation2 }
  };
}

function stubAnkiConnect({ fieldNames = FIELDS, handlers = {} } = {}) {
  const calls = [];
  const responses = {
    deckNames: () => ['Deck'],
    modelNames: () => ['Generic'],
    modelFieldNames: () => fieldNames,
    findNotes: () => [],
    notesInfo: () => [],
    ...handlers
  };
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, action: body.action, params: body.params ?? {} });
    const stub = responses[body.action];
    if (!stub) {
      return { ok: true, json: async () => ({ result: null, error: `unexpected ${body.action}` }) };
    }
    try {
      const result = await stub(body.params ?? {});
      return { ok: true, json: async () => ({ result, error: null }) };
    } catch (error) {
      return {
        ok: true,
        json: async () => ({ result: null, error: error instanceof Error ? error.message : String(error) })
      };
    }
  };
  return calls;
}

afterEach(() => {
  delete globalThis.fetch;
});

test('预查：目标牌组无同词笔记时返回可新建', async () => {
  const calls = stubAnkiConnect();
  const result = await lookupAnkiWord(request());

  assert.equal(result.status, 'ok');
  assert.equal(result.modelName, 'Generic');
  assert.equal(result.duplicatePolicy, 'append');
  assert.equal(result.existing, null);
  assert.equal(
    calls.some((call) => call.action === 'findNotes'),
    true
  );
  assert.equal(calls.filter((call) => call.action === 'addNote' || call.action === 'updateNoteFields').length, 0);
});

test('预查：已有词条时返回首个空例句槽与剩余空槽数', async () => {
  stubAnkiConnect({
    handlers: {
      findNotes: () => [77],
      notesInfo: () => [{ noteId: 77, modelName: 'Generic', fields: noteFields({ sentence1: '既存例句' }) }]
    }
  });

  const result = await lookupAnkiWord(request());

  assert.equal(result.status, 'ok');
  assert.equal(result.duplicatePolicy, 'append');
  assert.deepEqual(result.existing, {
    noteId: 77,
    matchField: 'Word',
    emptySlotIndex: 1,
    emptySlotCount: 1,
    slotCount: 2
  });
});

test('预查：已有词条但例句槽已满时返回空槽为 null', async () => {
  stubAnkiConnect({
    handlers: {
      findNotes: () => [77],
      notesInfo: () => [
        {
          noteId: 77,
          modelName: 'Generic',
          fields: noteFields({ sentence1: '第一句', sentence2: '第二句' })
        }
      ]
    }
  });

  const result = await lookupAnkiWord(request());

  assert.equal(result.status, 'ok');
  assert.equal(result.existing.emptySlotIndex, null);
  assert.equal(result.existing.emptySlotCount, 0);
  assert.equal(result.existing.slotCount, 2);
});

test('预查：skip / allow 策略原样返回，allow 仍可得知已有词条', async () => {
  for (const policy of ['skip', 'allow']) {
    stubAnkiConnect({
      handlers: {
        findNotes: () => [88],
        notesInfo: () => [{ noteId: 88, modelName: 'Generic', fields: noteFields() }]
      }
    });
    const result = await lookupAnkiWord(request({ profile: profile({ policy }) }));
    assert.equal(result.status, 'ok');
    assert.equal(result.duplicatePolicy, policy);
    assert.equal(result.existing?.noteId, 88);
  }
});

test('预查：findNotes 失败返回结构化错误，不伪装为无重复', async () => {
  stubAnkiConnect({
    handlers: {
      findNotes: () => {
        throw new Error('lookup boom');
      }
    }
  });

  const result = await lookupAnkiWord(request());

  assert.equal(result.status, 'error');
  assert.equal(result.code, 'anki_duplicate_lookup_failed');
  assert.match(result.message, /lookup boom/);
  assert.equal(result.existing, null);
});

test('预查：AnkiConnect 不可用时返回错误状态', async () => {
  stubAnkiConnect({
    handlers: {
      deckNames: () => {
        throw new Error('offline');
      }
    }
  });

  const result = await lookupAnkiWord(request());
  assert.equal(result.status, 'error');
  assert.match(result.message, /无法连接到 Anki/);
});

test('界面状态机：只有明确同词笔记 + append 才隐藏新词选项', () => {
  const existing = { noteId: 1, matchField: 'Word', emptySlotIndex: 0, emptySlotCount: 1, slotCount: 2 };
  const fullExisting = { ...existing, emptySlotIndex: null, emptySlotCount: 0 };
  const base = { status: 'ok', existing };

  assert.equal(resolveAnkiWordLookupMode(null, true), 'checking');
  assert.equal(resolveAnkiWordLookupMode({ status: 'error', existing: null }, false), 'unknown');
  assert.equal(resolveAnkiWordLookupMode({ status: 'ok', existing: null }, false), 'new');
  assert.equal(resolveAnkiWordLookupMode({ ...base, duplicatePolicy: 'append' }, false), 'append');
  assert.equal(
    resolveAnkiWordLookupMode({ ...base, duplicatePolicy: 'append', existing: fullExisting }, false),
    'append-full'
  );
  assert.equal(resolveAnkiWordLookupMode({ ...base, duplicatePolicy: 'skip' }, false), 'skip');
  assert.equal(resolveAnkiWordLookupMode({ ...base, duplicatePolicy: 'allow' }, false), 'allow-existing');

  assert.equal(showsNewWordOptions('append'), false);
  assert.equal(showsNewWordOptions('append-full'), false);
  assert.equal(showsNewWordOptions('skip'), false);
  assert.equal(showsNewWordOptions('checking'), false);
  assert.equal(showsNewWordOptions('new'), true);
  assert.equal(showsNewWordOptions('allow-existing'), true);
  assert.equal(showsNewWordOptions('unknown'), true);

  assert.equal(canSubmitForWordLookupMode('checking'), false);
  assert.equal(canSubmitForWordLookupMode('append'), true);
  assert.equal(canSubmitForWordLookupMode('append-full'), false);
  assert.equal(canSubmitForWordLookupMode('skip'), false);
  assert.equal(canSubmitForWordLookupMode('unknown'), true);

  assert.equal(requiresWordDefinitionForMode('new'), true);
  assert.equal(requiresWordDefinitionForMode('allow-existing'), true);
  assert.equal(requiresWordDefinitionForMode('append'), false);
  assert.equal(requiresWordDefinitionForMode('unknown'), false);
});

function makeRequest({ method = 'POST', url = '/api/anki/word-lookup', body } = {}) {
  const payload = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body);
  return {
    method,
    url,
    async *[Symbol.asyncIterator]() {
      if (payload !== undefined) {
        yield Buffer.from(payload);
      }
    }
  };
}

function makeResponse() {
  const res = {
    statusCode: null,
    body: '',
    writeHead(statusCode) {
      res.statusCode = statusCode;
    },
    end(body = '') {
      res.body += String(body);
    },
    json() {
      return JSON.parse(res.body);
    }
  };
  return res;
}

test('handler：校验请求体并透传预查结果', async () => {
  const res = makeResponse();
  let received = null;
  const body = {
    baseForm: '茄子',
    ankiConnectUrl: 'http://localhost:8765',
    deckName: 'Deck',
    noteType: 'Generic',
    profile: profile()
  };
  const handled = await handleAnkiWordLookupRequest(makeRequest({ body }), res, {
    lookupAnkiWord: async (request) => {
      received = request;
      return { status: 'ok', modelName: 'Generic', duplicatePolicy: 'append', existing: null };
    }
  });

  assert.equal(handled, true);
  assert.equal(res.statusCode, 200);
  assert.equal(received.baseForm, '茄子');
  assert.equal(received.profile.id, 'lookup-test');
  assert.deepEqual(res.json(), {
    status: 'ok',
    modelName: 'Generic',
    duplicatePolicy: 'append',
    existing: null
  });
});

test('handler：非法请求体 → 400，异常 → 500，非目标路由不接管', async () => {
  const invalidBodies = [
    {},
    null,
    [],
    { baseForm: '  ', ankiConnectUrl: 'http://localhost:8765', deckName: 'Deck', noteType: 'Generic' },
    { baseForm: '茄子', ankiConnectUrl: 'http://localhost:8765', deckName: 42, noteType: 'Generic' },
    {
      baseForm: '茄子',
      ankiConnectUrl: 'http://localhost:8765',
      deckName: 'Deck',
      noteType: 'Generic',
      profile: { schemaVersion: 1 }
    }
  ];
  let calls = 0;
  for (const body of invalidBodies) {
    const res = makeResponse();
    const handled = await handleAnkiWordLookupRequest(makeRequest({ body }), res, {
      lookupAnkiWord: async () => {
        calls += 1;
        return { status: 'ok', existing: null };
      }
    });
    assert.equal(handled, true);
    assert.equal(res.statusCode, 400, JSON.stringify(body));
  }
  assert.equal(calls, 0);

  const failedRes = makeResponse();
  await handleAnkiWordLookupRequest(
    makeRequest({
      body: { baseForm: '茄子', ankiConnectUrl: 'http://localhost:8765', deckName: 'Deck', noteType: '' }
    }),
    failedRes,
    {
      lookupAnkiWord: async () => {
        throw new Error('handler boom');
      }
    }
  );
  assert.equal(failedRes.statusCode, 500);

  assert.equal(
    await handleAnkiWordLookupRequest(makeRequest({ method: 'GET' }), makeResponse(), {
      lookupAnkiWord: async () => ({ status: 'ok', existing: null })
    }),
    false
  );
});
