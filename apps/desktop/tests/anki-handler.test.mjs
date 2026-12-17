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
  audioFilePath: '',
  audioStartSec: 12.3,
  audioEndSec: 14.3,
  songVolumeGain: 0.1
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
  assert.equal(received.songVolumeGain, 0.1);
  assert.equal(received.baseForm, '可愛い');
  assert.equal('lang' in received, false);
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
    { ...VALID_PAYLOAD, songVolumeGain: '0.1' },
    { ...VALID_PAYLOAD, songVolumeGain: 1.2 },
    { ...VALID_PAYLOAD, wordDefinition: 42 },
    { ...VALID_PAYLOAD, wordDefinition: 'x'.repeat(4001) }
  ];
  for (const body of invalidBodies) {
    const res = makeResponse();
    const handled = await handleAnkiCardsRequest(makeRequest({ body }), res, makeCtx());
    assert.equal(handled, true);
    assert.equal(res.statusCode, 400, JSON.stringify(body));
    assert.equal(typeof res.json().error, 'string');
  }
});

test('分词 tokens 与词性 pos 透传给 service（SentFuriganaN 的注音 / 高亮依赖它们）', async () => {
  const res = makeResponse();
  let received = null;
  const ctx = makeCtx({
    submitAnkiCard: async (payload) => {
      received = payload;
      return { status: 'added', message: 'ok', noteId: 7 };
    }
  });

  const tokens = [
    { surface: '麻婆', base: '麻婆', reading: 'マーボー' },
    { surface: '茄子', base: '茄子', reading: 'ナス', pos: '名詞' }
  ];
  const body = {
    ...VALID_PAYLOAD,
    pos: '名詞',
    selectedLines: [{ time: 12.3, rawText: '麻婆茄子', translationText: '麻婆茄子', tokens }]
  };

  const handled = await handleAnkiCardsRequest(makeRequest({ body }), res, ctx);

  assert.equal(handled, true);
  assert.equal(res.statusCode, 200);
  assert.equal(received.pos, '名詞');
  assert.deepEqual(received.selectedLines[0].tokens, tokens);
});

test('单词释义透传给 service；空白字符串也可到达 service 供其拒绝', async () => {
  const res = makeResponse();
  let received = null;
  const handled = await handleAnkiCardsRequest(
    makeRequest({ body: { ...VALID_PAYLOAD, wordDefinition: '可爱的词典释义' } }),
    res,
    makeCtx({
      submitAnkiCard: async (payload) => {
        received = payload;
        return { status: 'added', message: 'ok', noteId: 8 };
      }
    })
  );

  assert.equal(handled, true);
  assert.equal(res.statusCode, 200);
  assert.equal(received.wordDefinition, '可爱的词典释义');

  const blankRes = makeResponse();
  let receivedBlank = null;
  await handleAnkiCardsRequest(
    makeRequest({ body: { ...VALID_PAYLOAD, wordDefinition: '   ' } }),
    blankRes,
    makeCtx({
      submitAnkiCard: async (payload) => {
        receivedBlank = payload;
        return { status: 'error', code: 'anki_word_definition_unavailable', message: 'missing' };
      }
    })
  );
  assert.equal(blankRes.statusCode, 200);
  assert.equal(receivedBlank.wordDefinition, '   ');
});

test('tokens 形状非法（缺 surface / base，类型不对，非数组）→ 400', async () => {
  const invalidLines = [
    [{ time: 1, rawText: 'x', tokens: 'not-an-array' }],
    [{ time: 1, rawText: 'x', tokens: [{ base: '茄子' }] }],
    [{ time: 1, rawText: 'x', tokens: [{ surface: '茄子' }] }],
    [{ time: 1, rawText: 'x', tokens: [{ surface: '茄子', base: '茄子', reading: 42 }] }],
    [{ time: 1, rawText: 'x', tokens: [{ surface: '茄子', base: '茄子', pos: null }] }]
  ];

  for (const selectedLines of invalidLines) {
    const res = makeResponse();
    const handled = await handleAnkiCardsRequest(
      makeRequest({ body: { ...VALID_PAYLOAD, selectedLines } }),
      res,
      makeCtx()
    );
    assert.equal(handled, true);
    assert.equal(res.statusCode, 400, JSON.stringify(selectedLines));
  }
});

test('pos 类型不对 → 400；缺省则不出现在 payload 里', async () => {
  const badPos = makeResponse();
  await handleAnkiCardsRequest(makeRequest({ body: { ...VALID_PAYLOAD, pos: 42 } }), badPos, makeCtx());
  assert.equal(badPos.statusCode, 400);

  const res = makeResponse();
  let received = null;
  await handleAnkiCardsRequest(
    makeRequest({ body: VALID_PAYLOAD }),
    res,
    makeCtx({
      submitAnkiCard: async (payload) => {
        received = payload;
        return { status: 'added', message: 'ok', noteId: 1 };
      }
    })
  );
  assert.equal('pos' in received, false);
});

test('warnings 随 AnkiSubmitResult 原样回传（出卡成功但有软失败）', async () => {
  const res = makeResponse();
  const result = {
    status: 'added',
    message: '已创建新笔记（VocabKanji: 可愛い，笔记类型: 5mdld.5）',
    noteId: 42,
    warnings: ['未在例句中找到目标词，已出卡但未高亮', '新词未带释义（VocabDefSC 为空）']
  };

  await handleAnkiCardsRequest(
    makeRequest({ body: VALID_PAYLOAD }),
    res,
    makeCtx({ submitAnkiCard: async () => result })
  );

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), result);
});

test('旧客户端残留的 mediaPath 字段被忽略（媒体改由 AnkiConnect storeMediaFile 登记）', async () => {
  // 旧 renderer 真的会带一个字符串路径（旧表单里的 collection.media 目录）；null 是脏数据形态。
  // 两种都必须既不导致 400、也不出现在转交给 service 的 payload 里 —— 只要有人把 mediaPath
  // 重新加回 stringFields 校验或返回对象，这两个断言就会红。
  const legacyValues = ['C:/Users/me/AppData/Roaming/Anki2/User 1/collection.media', null];
  for (const legacyMediaPath of legacyValues) {
    const res = makeResponse();
    let received = null;
    const ctx = makeCtx({
      submitAnkiCard: async (payload) => {
        received = payload;
        return { status: 'added', message: 'ok', noteId: 1 };
      }
    });

    const handled = await handleAnkiCardsRequest(
      makeRequest({ body: { ...VALID_PAYLOAD, mediaPath: legacyMediaPath } }),
      res,
      ctx
    );

    assert.equal(handled, true);
    assert.equal(res.statusCode, 200, JSON.stringify(legacyMediaPath));
    assert.equal('mediaPath' in received, false);
    // 去掉一个字段不影响其余字段的补全与透传。
    assert.equal(received.songId, VALID_PAYLOAD.songId);
    assert.equal(received.audioFilePath, 'F:/music/song-1.flac');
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

test('外链音源：命中播放缓存时传入缓存路径；未命中时跳过原曲切片并附带提示', async () => {
  const cachedRes = makeResponse();
  let receivedCached = null;
  let cachedContext = null;
  await handleAnkiCardsRequest(
    makeRequest({ body: { ...VALID_PAYLOAD, songId: 'Artist - YT Cached' } }),
    cachedRes,
    makeCtx({
      resolveAudioSource: async () => ({
        kind: 'external',
        sources: { netease: ['2139365702'], youtube: ['dQw4w9WgXcQ'] },
        textPath: 'F:/fake/a.suta'
      }),
      resolveCachedExternalAudioPath: () => 'C:/cache/remote-audio/cached.bin',
      submitAnkiCard: async (payload, context) => {
        receivedCached = payload;
        cachedContext = context;
        return { status: 'added', message: 'ok', noteId: 9 };
      }
    })
  );
  assert.equal(cachedRes.statusCode, 200);
  assert.equal(receivedCached.audioFilePath, 'C:/cache/remote-audio/cached.bin');
  assert.equal(cachedContext?.skipSentenceAudio, undefined);
  assert.deepEqual(cachedRes.json(), { status: 'added', message: 'ok', noteId: 9 });

  const uncachedRes = makeResponse();
  let receivedUncached = null;
  let uncachedContext = null;
  await handleAnkiCardsRequest(
    makeRequest({ body: { ...VALID_PAYLOAD, songId: 'Artist - YT Uncached' } }),
    uncachedRes,
    makeCtx({
      resolveAudioSource: async () => ({
        kind: 'external',
        sources: { netease: [], youtube: ['dQw4w9WgXcQ'] },
        textPath: 'F:/fake/b.suta'
      }),
      resolveCachedExternalAudioPath: () => null,
      submitAnkiCard: async (payload, context) => {
        receivedUncached = payload;
        uncachedContext = context;
        return { status: 'added', message: 'ok', noteId: 10 };
      }
    })
  );
  assert.equal(uncachedRes.statusCode, 200);
  assert.equal(receivedUncached.audioFilePath, '');
  assert.equal(uncachedContext?.skipSentenceAudio, true);
  assert.deepEqual(uncachedRes.json(), {
    status: 'added',
    message: 'ok',
    noteId: 10,
    warnings: ['该外链曲目尚未缓存，已跳过原曲音频切片']
  });
});
