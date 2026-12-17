/**
 * POST /api/anki/cards 的可选段落快照形状/大小校验与透传。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleAnkiCardsRequest } from '../src/main/handlers/ankiHandlers.ts';

function makeRequest(body, { method = 'POST', url = '/api/anki/cards' } = {}) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    method,
    url,
    headers: {},
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(raw, 'utf-8');
    }
  };
}

function makeResponse() {
  const res = {
    statusCode: null,
    bodyText: null,
    writeHead(code) {
      res.statusCode = code;
    },
    end(data) {
      res.bodyText = data ?? null;
    }
  };
  return res;
}

function validPayload(overrides = {}) {
  return {
    baseForm: 'door',
    reading: '',
    songId: 'song-1',
    selectedLines: [
      {
        time: 10,
        rawText: 'I kept the door',
        translationText: '我留着门',
        tokens: [
          { surface: 'door', base: 'door', pos: 'NOUN' },
          { surface: 'kept', base: 'keep', pos: 'VERB' }
        ]
      },
      { time: 12, rawText: 'open for your echo' }
    ],
    paragraphDraft: {
      blockId: 'b_open',
      text: 'I kept the door open for your echo',
      translation: '我留着门，等你的回声'
    },
    deckName: 'Japanese',
    noteType: 'Generic',
    ankiConnectUrl: 'http://localhost:8765',
    audioFilePath: '',
    audioStartSec: 10,
    audioEndSec: 14,
    songVolumeGain: 0.5,
    ...overrides
  };
}

function makeContext(onSubmit = () => {}) {
  return {
    getDbPath: () => 'F:/tmp/okashi.sqlite',
    resolveAudioPath: async () => 'F:/music/song-1.flac',
    submitAnkiCard: async (payload) => {
      onSubmit(payload);
      return { status: 'added', message: 'created', noteId: 7 };
    }
  };
}

test('合法段落快照 → 200，按原样透传段落文案与完整源行', async () => {
  let received = null;
  const res = makeResponse();
  const handled = await handleAnkiCardsRequest(
    makeRequest(validPayload()),
    res,
    makeContext((payload) => {
      received = payload;
    })
  );

  assert.equal(handled, true);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(received.paragraphDraft, validPayload().paragraphDraft);
  assert.deepEqual(received.selectedLines, validPayload().selectedLines);
  assert.equal(received.audioFilePath, 'F:/music/song-1.flac');
});

test('旧逐句请求不带段落快照仍成功，兼容未升级调用方', async () => {
  let received = null;
  const res = makeResponse();
  const { paragraphDraft: _omitted, ...legacy } = validPayload();
  await handleAnkiCardsRequest(
    makeRequest(legacy),
    res,
    makeContext((payload) => {
      received = payload;
    })
  );

  assert.equal(res.statusCode, 200);
  assert.equal('paragraphDraft' in received, false);
});

test('非法段落快照形状或超限 → 400，不进入 service', async () => {
  const cases = [
    ['非对象', null],
    ['数组', []],
    ['缺 blockId', { text: 'final', translation: '译文' }],
    ['空白 blockId', { blockId: '  ', text: 'final', translation: '译文' }],
    ['blockId 过长', { blockId: 'b'.repeat(129), text: 'final', translation: '译文' }],
    ['缺原文', { blockId: 'b_open', translation: '译文' }],
    ['空白原文', { blockId: 'b_open', text: '  ', translation: '译文' }],
    ['原文过长', { blockId: 'b_open', text: 'a'.repeat(4001), translation: '译文' }],
    ['译文非字符串', { blockId: 'b_open', text: 'final', translation: 1 }],
    ['译文过长', { blockId: 'b_open', text: 'final', translation: '译'.repeat(4001) }]
  ];

  for (const [label, paragraphDraft] of cases) {
    let called = 0;
    const res = makeResponse();
    await handleAnkiCardsRequest(
      makeRequest(validPayload({ paragraphDraft })),
      res,
      makeContext(() => {
        called += 1;
      })
    );
    assert.equal(res.statusCode, 400, label);
    assert.equal(called, 0, label);
  }
});

test('段落快照允许清空译文，仍要求原文非空', async () => {
  const res = makeResponse();
  await handleAnkiCardsRequest(
    makeRequest(validPayload({ paragraphDraft: { blockId: 'b_open', text: 'final', translation: '' } })),
    res,
    makeContext()
  );
  assert.equal(res.statusCode, 200);
});
