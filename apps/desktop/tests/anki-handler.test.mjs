/**
 * POST /api/anki/cards 的 handler 形状测试（环境无关：stub 掉 ankiService，不触网、不触真实 Anki）。
 *
 * 钉住 design.md §1 的错误模型：**领域结果一律 200 + AnkiSubmitResult**（成功 / append /
 * AnkiConnect 不可达 / 数据库未就绪都是 `status` 分支），只有 body 非法 → 400、未预期异常 → 500。
 * 端到端行为（真实 Anki + ffmpeg 切片）刻意不做自动化 —— 见 ADR-0039 与任务 design.md §8。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleAnkiCardsRequest } from '../src/main/handlers/ankiHandlers.ts';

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

const VALID_PAYLOAD = {
  baseForm: '可愛い',
  reading: 'かわいい',
  songId: 'song-1',
  selectedLines: [{ time: 12.3, rawText: '可愛い', translationText: '可爱' }],
  deckName: 'eggrolls-JLPT10k-v3',
  noteType: '',
  ankiConnectUrl: 'http://localhost:8765',
  mediaPath: '',
  audioFilePath: '',
  audioStartSec: 12.3,
  audioEndSec: 14.3
};

function makeCtx(overrides = {}) {
  return {
    getDbPath: () => 'F:/tmp/okashi.sqlite',
    resolveAudioPath: async (songId) => `F:/music/${songId}.flac`,
    submitAnkiCard: async (payload) => ({
      status: 'added',
      message: `已创建新笔记（VocabKanji: ${payload.baseForm}）`,
      noteId: 42
    }),
    ...overrides
  };
}

test('非 POST /api/anki/cards 的请求不接管（返回 false，链继续）', async () => {
  const res = makeResponse();
  assert.equal(await handleAnkiCardsRequest(makeRequest({ method: 'GET' }), res, makeCtx()), false);
  assert.equal(await handleAnkiCardsRequest(makeRequest({ url: '/api/search' }), res, makeCtx()), false);
  assert.equal(res.statusCode, null);
});

test('合法 body → 200 + AnkiSubmitResult，且服务端补全 audioFilePath（renderer 只传 songId）', async () => {
  const res = makeResponse();
  let received = null;
  const ctx = makeCtx({
    submitAnkiCard: async (payload) => {
      received = payload;
      return { status: 'added', message: '已创建新笔记（VocabKanji: 可愛い）', noteId: 42 };
    }
  });

  const handled = await handleAnkiCardsRequest(makeRequest({ body: VALID_PAYLOAD }), res, ctx);

  assert.equal(handled, true);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { status: 'added', message: '已创建新笔记（VocabKanji: 可愛い）', noteId: 42 });
  assert.equal(received.audioFilePath, 'F:/music/song-1.flac');
  assert.equal(received.baseForm, '可愛い');
});

test('调用方已给 audioFilePath 时不查库（与原 IPC handler 相同）', async () => {
  const res = makeResponse();
  let resolverCalls = 0;
  const ctx = makeCtx({
    resolveAudioPath: async () => {
      resolverCalls += 1;
      return null;
    }
  });

  await handleAnkiCardsRequest(makeRequest({ body: { ...VALID_PAYLOAD, audioFilePath: 'F:/music/x.flac' } }), res, ctx);

  assert.equal(res.statusCode, 200);
  assert.equal(resolverCalls, 0);
});

test('领域失败也是 200：AnkiConnect 不可达 / append / 槽满文案逐字透传', async () => {
  const domainResults = [
    { status: 'error', message: '无法连接到 Anki，请确保 Anki 正在运行且已安装 AnkiConnect 插件' },
    { status: 'appended', message: '已追加例句到已有笔记（VocabKanji: 可愛い）', noteId: 7 },
    { status: 'error', message: '该笔记的 4 个例句槽已满，无法继续追加' }
  ];
  for (const result of domainResults) {
    const res = makeResponse();
    const handled = await handleAnkiCardsRequest(
      makeRequest({ body: VALID_PAYLOAD }),
      res,
      makeCtx({ submitAnkiCard: async () => result })
    );
    assert.equal(handled, true);
    assert.equal(res.statusCode, 200, JSON.stringify(result));
    assert.deepEqual(res.json(), result);
  }
});

test('数据库未就绪 → 200 + status:error（领域结果，不是 5xx），且不触碰 service', async () => {
  const res = makeResponse();
  let serviceCalls = 0;
  const ctx = makeCtx({
    getDbPath: () => '',
    submitAnkiCard: async () => {
      serviceCalls += 1;
      return { status: 'added', message: 'x' };
    }
  });

  await handleAnkiCardsRequest(makeRequest({ body: VALID_PAYLOAD }), res, ctx);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { status: 'error', message: '数据库未就绪，请稍后再试' });
  assert.equal(serviceCalls, 0);
});

test('body 形状非法（缺字段 / 类型不对 / selectedLines 非数组）→ 400 + {error}', async () => {
  const invalidBodies = [
    {},
    { ...VALID_PAYLOAD, baseForm: 42 },
    { ...VALID_PAYLOAD, selectedLines: 'not-an-array' },
    { ...VALID_PAYLOAD, selectedLines: [{ time: '12.3', rawText: '可愛い' }] },
    { ...VALID_PAYLOAD, audioStartSec: '12.3' },
    { ...VALID_PAYLOAD, mediaPath: null }
  ];
  for (const body of invalidBodies) {
    const res = makeResponse();
    const handled = await handleAnkiCardsRequest(makeRequest({ body }), res, makeCtx());
    assert.equal(handled, true);
    assert.equal(res.statusCode, 400, JSON.stringify(body));
    assert.equal(typeof res.json().error, 'string');
  }
});

test('非法 JSON → 400 + {error}', async () => {
  const res = makeResponse();
  await handleAnkiCardsRequest(makeRequest({ body: '{oops' }), res, makeCtx());
  assert.equal(res.statusCode, 400);
  assert.equal(typeof res.json().error, 'string');
});

test('service 抛未预期异常 → 500 + {error: message}（renderer 经 ApiError.detail 取到同一文案）', async () => {
  const res = makeResponse();
  const ctx = makeCtx({
    submitAnkiCard: async () => {
      throw new Error('boom');
    }
  });

  await handleAnkiCardsRequest(makeRequest({ body: VALID_PAYLOAD }), res, ctx);

  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.json(), { error: 'boom' });
});
