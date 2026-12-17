/**
 * Anki profile HTTP 面（catalog / profiles / validate / cards 扩展字段）的形状测试。
 *
 * 环境无关：stub 掉 service，不触网、不触真实 Anki。钉住 transport 边界：
 * - profile 契约非法 / body 形状非法 → 400；
 * - 契约合法但与实时模型不适配 → 200 + `{ok:false}`（领域结果）；
 * - cards 把 profile / syncAfterAdd 原样转交 service。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  handleAnkiCardsRequest,
  handleAnkiCatalogRequest,
  handleAnkiProfilesRequest,
  handleAnkiValidateProfileRequest
} from '../src/main/handlers/ankiHandlers.ts';
import { getBuiltinProfiles } from '../src/main/services/ankiProfileService.ts';

function makeRequest({ method = 'POST', url = '/api/anki/cards', body }) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body ?? {});
  const chunks = [Buffer.from(raw, 'utf-8')];
  return {
    method,
    url,
    headers: {},
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) {
        yield chunk;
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

function genericProfile(overrides = {}) {
  return {
    schemaVersion: 1,
    kind: 'anki-note-type-profile',
    id: 'generic-single',
    displayName: 'Generic single-slot',
    roles: {
      word: { field: 'Word' },
      sentence: { field: 'Sentence' },
      sentenceTranslation: { field: 'Translation' },
      sentenceAudio: { field: 'SentenceAudio' }
    },
    highlight: { target: 'sentence', syntax: 'bold', wrap: 'b' },
    append: { slots: 1, preferEmpty: true },
    duplicate: { policy: 'skip' },
    tags: { fixed: ['okashi'] },
    ...overrides
  };
}

const VALID_PAYLOAD = {
  baseForm: '可愛い',
  reading: 'かわいい',
  songId: 'song-1',
  selectedLines: [{ time: 12.3, rawText: '可愛い', translationText: '可爱' }],
  deckName: 'Generic',
  noteType: '',
  ankiConnectUrl: 'http://localhost:8765',
  audioFilePath: '',
  audioStartSec: 12.3,
  audioEndSec: 14.3,
  songVolumeGain: 0.1
};

function cardsCtx(overrides = {}) {
  return {
    getDbPath: () => 'F:/tmp/okashi.sqlite',
    resolveAudioPath: async (songId) => `F:/music/${songId}.flac`,
    submitAnkiCard: async (payload) => ({
      status: 'added',
      message: `已创建新笔记（Word: ${payload.baseForm}）`,
      noteId: 42
    }),
    ...overrides
  };
}

test('GET /api/anki/profiles → 200 + 内置 profile 列表', async () => {
  const res = makeResponse();
  const handled = await handleAnkiProfilesRequest(makeRequest({ method: 'GET', url: '/api/anki/profiles' }), res, {
    getBuiltinProfiles
  });

  assert.equal(handled, true);
  assert.equal(res.statusCode, 200);
  const profiles = res.json();
  assert.equal(Array.isArray(profiles), true);
  assert.equal(profiles[0].id, 'eggrolls-jlpt10k-v3');
  assert.equal(profiles[0].kind, 'anki-note-type-profile');
});

test('非 GET /api/anki/profiles 不接管；profiles 抛错 → 500', async () => {
  assert.equal(
    await handleAnkiProfilesRequest(makeRequest({ method: 'POST' }), makeResponse(), { getBuiltinProfiles }),
    false
  );

  const res = makeResponse();
  await handleAnkiProfilesRequest(makeRequest({ method: 'GET', url: '/api/anki/profiles' }), res, {
    getBuiltinProfiles: () => {
      throw new Error('boom');
    }
  });
  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.json(), { error: 'boom' });
});

test('POST /api/anki/catalog：合法 url → 200 + {decks, models}；缺 url → 400', async () => {
  const res = makeResponse();
  let receivedUrl = null;
  const handled = await handleAnkiCatalogRequest(
    makeRequest({ url: '/api/anki/catalog', body: { url: 'http://anki' } }),
    res,
    {
      getAnkiCatalog: async (url) => {
        receivedUrl = url;
        return { decks: ['Default'], models: [{ name: 'Basic', fieldNames: ['Front', 'Back'] }] };
      }
    }
  );

  assert.equal(handled, true);
  assert.equal(receivedUrl, 'http://anki');
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { decks: ['Default'], models: [{ name: 'Basic', fieldNames: ['Front', 'Back'] }] });

  const bad = makeResponse();
  await handleAnkiCatalogRequest(makeRequest({ url: '/api/anki/catalog', body: {} }), bad, {
    getAnkiCatalog: async () => {
      throw new Error('should not be called');
    }
  });
  assert.equal(bad.statusCode, 400);
});

test('POST /api/anki/catalog：AnkiConnect 异常 → 500 + {error}', async () => {
  const res = makeResponse();
  await handleAnkiCatalogRequest(makeRequest({ url: '/api/anki/catalog', body: { url: 'http://anki' } }), res, {
    getAnkiCatalog: async () => {
      throw new Error('connect ECONNREFUSED');
    }
  });

  assert.equal(res.statusCode, 500);
  assert.match(res.json().error, /ECONNREFUSED/);
});

test('POST /api/anki/profile/validate：契约合法 → 200 + 校验结果（即使 ok:false）', async () => {
  const res = makeResponse();
  const validation = { ok: false, warnings: ['字段缺失'], unresolvedRoles: ['word'], resolvedFields: {} };
  let received = null;
  const handled = await handleAnkiValidateProfileRequest(
    makeRequest({
      url: '/api/anki/profile/validate',
      body: { url: 'http://anki', modelName: 'Generic', profile: genericProfile() }
    }),
    res,
    {
      validateProfileAgainstModel: async (url, profile, modelName) => {
        received = { url, profile, modelName };
        return validation;
      }
    }
  );

  assert.equal(handled, true);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), validation);
  assert.equal(received.modelName, 'Generic');
  assert.equal(received.profile.id, 'generic-single');
});

test('POST /api/anki/profile/validate：契约非法 / 缺参数 → 400', async () => {
  const invalidProfile = makeResponse();
  await handleAnkiValidateProfileRequest(
    makeRequest({
      url: '/api/anki/profile/validate',
      body: { url: 'http://anki', modelName: 'Generic', profile: genericProfile({ duplicate: { policy: 'merge' } }) }
    }),
    invalidProfile,
    {
      validateProfileAgainstModel: async () => {
        throw new Error('should not be called');
      }
    }
  );
  assert.equal(invalidProfile.statusCode, 400);
  assert.match(invalidProfile.json().error, /Invalid Anki profile/);

  for (const body of [{}, { url: 'http://anki' }, { modelName: 'Generic', profile: genericProfile() }]) {
    const res = makeResponse();
    await handleAnkiValidateProfileRequest(makeRequest({ url: '/api/anki/profile/validate', body }), res, {
      validateProfileAgainstModel: async () => {
        throw new Error('should not be called');
      }
    });
    assert.equal(res.statusCode, 400, JSON.stringify(body));
  }
});

test('POST /api/anki/cards：profile / templates / sourceTitle / syncAfterAdd 原样转交 service', async () => {
  const res = makeResponse();
  let received = null;
  const profile = genericProfile({ templates: { Word: '{word}（{reading}）' } });
  const handled = await handleAnkiCardsRequest(
    makeRequest({
      body: {
        ...VALID_PAYLOAD,
        noteType: 'Generic',
        profile,
        sourceTitle: 'COLORS',
        syncAfterAdd: true,
        wordDefinition: '可爱的词典释义'
      }
    }),
    res,
    cardsCtx({
      submitAnkiCard: async (payload) => {
        received = payload;
        return { status: 'added', message: 'ok', noteId: 1 };
      }
    })
  );

  assert.equal(handled, true);
  assert.equal(res.statusCode, 200);
  assert.equal(received.profile.id, 'generic-single');
  assert.equal(received.profile.templates.Word, '{word}（{reading}）');
  assert.equal(received.sourceTitle, 'COLORS');
  assert.equal(received.syncAfterAdd, true);
  assert.equal(received.wordDefinition, '可爱的词典释义');
  assert.equal(received.noteType, 'Generic');
});

test('POST /api/anki/cards：profile 契约非法 / sourceTitle 非字符串 / syncAfterAdd 非布尔 → 400', async () => {
  const invalidBodies = [
    { ...VALID_PAYLOAD, profile: { schemaVersion: 1 } },
    { ...VALID_PAYLOAD, profile: genericProfile({ roles: { word: { field: 'Word' } } }) },
    { ...VALID_PAYLOAD, profile: genericProfile({ templates: { Word: '{nope}' } }) },
    { ...VALID_PAYLOAD, sourceTitle: 42 },
    { ...VALID_PAYLOAD, syncAfterAdd: 'yes' },
    { ...VALID_PAYLOAD, wordDefinition: 42 },
    { ...VALID_PAYLOAD, wordDefinition: 'x'.repeat(4001) }
  ];

  for (const body of invalidBodies) {
    const res = makeResponse();
    let serviceCalls = 0;
    const handled = await handleAnkiCardsRequest(
      makeRequest({ body }),
      res,
      cardsCtx({
        submitAnkiCard: async () => {
          serviceCalls += 1;
          return { status: 'added', message: 'ok' };
        }
      })
    );
    assert.equal(handled, true);
    assert.equal(res.statusCode, 400, JSON.stringify(body));
    assert.equal(serviceCalls, 0);
  }
});

test('POST /api/anki/cards：不带 profile 的旧客户端请求仍然合法（自动发现路径）', async () => {
  const res = makeResponse();
  let received = null;
  await handleAnkiCardsRequest(
    makeRequest({ body: VALID_PAYLOAD }),
    res,
    cardsCtx({
      submitAnkiCard: async (payload) => {
        received = payload;
        return { status: 'added', message: 'ok', noteId: 1 };
      }
    })
  );

  assert.equal(res.statusCode, 200);
  assert.equal('profile' in received, false);
  assert.equal('syncAfterAdd' in received, false);
});

test('POST /api/anki/cards：skipped 是领域结果 → 200 原样透传', async () => {
  const res = makeResponse();
  const result = { status: 'skipped', message: '已存在同词笔记（Word: 可愛い）', noteId: 7 };
  await handleAnkiCardsRequest(
    makeRequest({ body: VALID_PAYLOAD }),
    res,
    cardsCtx({ submitAnkiCard: async () => result })
  );

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), result);
});
