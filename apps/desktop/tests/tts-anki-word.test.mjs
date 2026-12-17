/**
 * Anki 单词音频 TTS：Edge 有限重试、VOICEVOX 离线领域错误与 /api/tts/speak 兼容性回归。
 * 环境无关：注入假的 Edge 引擎 / 缓存 / 设置，VOICEVOX 与普通路径只 stub 全局 fetch。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { TtsCache, TtsError, edgeCacheKey } from '@okashi/tts';
import { handleTtsSpeakRequest } from '../src/main/handlers/ttsHandlers.ts';
import { AnkiVoicevoxOfflineError, speakAnkiWord } from '../src/main/services/ttsService.ts';

function makeRequest(body, { method = 'POST', url = '/api/tts/speak' } = {}) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    method,
    url,
    headers: { host: '127.0.0.1:3001' },
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(raw, 'utf8');
    }
  };
}

function makeResponse() {
  const res = {
    statusCode: null,
    headers: {},
    body: null,
    writeHead(code, headers) {
      res.statusCode = code;
      if (headers) {
        res.headers = headers;
      }
    },
    end(data) {
      res.body = data ?? null;
    },
    json() {
      const text = Buffer.isBuffer(res.body) ? res.body.toString('utf8') : String(res.body);
      return JSON.parse(text);
    }
  };
  return res;
}

function makeContext(overrides = {}) {
  const calls = { speak: [], speakAnkiWord: [] };
  const ctx = {
    getEngines: async () => {
      throw new Error('unexpected getEngines');
    },
    getStatus: async () => {
      throw new Error('unexpected getStatus');
    },
    listVoices: async () => {
      throw new Error('unexpected listVoices');
    },
    speak: async (language, text) => {
      calls.speak.push({ language, text });
      return { data: Buffer.from('normal-audio'), mimeType: 'audio/mpeg' };
    },
    speakAnkiWord: async (language, text) => {
      calls.speakAnkiWord.push({ language, text });
      return { data: Buffer.from('anki-audio'), mimeType: 'audio/mpeg' };
    },
    clearCache: async () => 0,
    ...overrides
  };
  return { ctx, calls };
}

function makeLanguageSlot(overrides = {}) {
  return { engineId: 'edge', speed: 1, voiceByEngine: {}, ...overrides };
}

function makeSettings({ ja = {}, en = {}, zh = {}, ko = {}, port = 59123 } = {}) {
  return {
    languages: {
      ja: makeLanguageSlot(ja),
      en: makeLanguageSlot(en),
      zh: makeLanguageSlot(zh),
      ko: makeLanguageSlot(ko)
    },
    voicevox: { port }
  };
}

function makeEdgeEngine(onSynthesize) {
  const voices = [
    { id: 'ja-JP-NanamiNeural', name: 'Nanami', engineId: 'edge', group: '日语' },
    { id: 'ja-JP-KeitaNeural', name: 'Keita', engineId: 'edge', group: '日语' }
  ];
  const calls = { listVoices: 0, synthesize: [] };
  const engine = {
    id: 'edge',
    kind: 'online',
    status: async () => ({ state: 'online' }),
    listVoices: async () => {
      calls.listVoices += 1;
      return voices;
    },
    synthesize: async (request) => {
      calls.synthesize.push(request);
      if (onSynthesize) {
        return onSynthesize(request, calls.synthesize.length);
      }
      return { data: Buffer.from('mp3-default'), mimeType: 'audio/mpeg' };
    }
  };
  return { engine, calls };
}

async function withTempCache(run) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sakurauta-anki-tts-'));
  try {
    return await run(new TtsCache({ dir }), dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// ── /api/tts/speak 兼容性与 Anki 预览分支 ─────────────────────────────

test('POST /api/tts/speak 未带 purpose 时保持普通朗读路径与响应形状', async () => {
  const { ctx, calls } = makeContext();
  const res = makeResponse();

  const handled = await handleTtsSpeakRequest(makeRequest({ lang: 'en', text: 'hello', kind: 'word' }), res, ctx);

  assert.equal(handled, true);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls.speak, [{ language: 'en', text: 'hello' }]);
  assert.equal(calls.speakAnkiWord.length, 0);
  assert.equal(res.headers['Content-Type'], 'audio/mpeg');
  assert.deepEqual(res.body, Buffer.from('normal-audio'));
});

test('普通朗读的引擎离线仍返回既有 503 + code:engine_offline', async () => {
  const { ctx } = makeContext({
    speak: async () => {
      throw new TtsError('engine_offline', 'VOICEVOX 不可达');
    },
    speakAnkiWord: async () => {
      throw new Error('must not call speakAnkiWord');
    }
  });
  const res = makeResponse();

  await handleTtsSpeakRequest(makeRequest({ lang: 'ja', text: 'テスト', kind: 'word' }), res, ctx);

  assert.equal(res.statusCode, 503);
  assert.deepEqual(res.json(), { error: 'VOICEVOX 不可达', code: 'engine_offline' });
});

test("purpose:'anki-word' 走 Anki 路径；VOICEVOX 离线返回 503 + code:anki_word_voicevox_offline", async () => {
  const { ctx, calls } = makeContext();
  const okRes = makeResponse();
  await handleTtsSpeakRequest(
    makeRequest({ lang: 'ja', text: 'テスト', kind: 'word', purpose: 'anki-word' }),
    okRes,
    ctx
  );
  assert.equal(okRes.statusCode, 200);
  assert.deepEqual(calls.speakAnkiWord, [{ language: 'ja', text: 'テスト' }]);
  assert.equal(calls.speak.length, 0);
  assert.deepEqual(okRes.body, Buffer.from('anki-audio'));

  const offlineMessage = 'VOICEVOX 引擎未启动或无法连接（127.0.0.1:50021）。请先启动 VOICEVOX 官方客户端后重试。';
  const offline = makeContext({
    speakAnkiWord: async () => {
      throw new AnkiVoicevoxOfflineError(offlineMessage, { port: 50021 });
    }
  });
  const offlineRes = makeResponse();
  await handleTtsSpeakRequest(
    makeRequest({ lang: 'ja', text: 'テスト', kind: 'word', purpose: 'anki-word' }),
    offlineRes,
    offline.ctx
  );

  assert.equal(offlineRes.statusCode, 503);
  assert.deepEqual(offlineRes.json(), {
    error: offlineMessage,
    code: 'anki_word_voicevox_offline'
  });
  assert.equal(offline.calls.speak.length, 0);
});

test('非法 purpose → 400，且不进入任何朗读路径', async () => {
  for (const purpose of ['other', '', 1, null, false]) {
    const { ctx, calls } = makeContext();
    const res = makeResponse();
    await handleTtsSpeakRequest(makeRequest({ lang: 'ja', text: 'テスト', kind: 'word', purpose }), res, ctx);
    assert.equal(res.statusCode, 400, JSON.stringify(purpose));
    assert.equal(calls.speak.length, 0);
    assert.equal(calls.speakAnkiWord.length, 0);
  }
});

// ── speakAnkiWord：Edge 重试、缓存与声线 ─────────────────────────────

test('Edge 暂时性错误按递增退避重试，成功时沿用配置声线/语速并写入共享缓存键', async () => {
  await withTempCache(async (cache) => {
    const delays = [];
    const { engine, calls } = makeEdgeEngine((_request, attempt) => {
      if (attempt < 3) {
        throw new TtsError('engine_offline', 'edge-tts 合成失败：网络不可达、超时或连接被中断。', {
          retryable: true
        });
      }
      return { data: Buffer.from('mp3-success'), mimeType: 'audio/mpeg' };
    });
    const settings = makeSettings({
      ja: { engineId: 'edge', speed: 1.25, voiceByEngine: { edge: 'ja-JP-KeitaNeural' } }
    });

    const result = await speakAnkiWord('ja', 'テスト', {
      readTtsSettings: async () => settings,
      getCache: async () => cache,
      getEdgeEngine: (language) => {
        assert.equal(language, 'ja');
        return engine;
      },
      sleep: async (ms) => {
        delays.push(ms);
      }
    });

    assert.equal(result.mimeType, 'audio/mpeg');
    assert.deepEqual(result.data, Buffer.from('mp3-success'));
    assert.equal(calls.synthesize.length, 3);
    assert.deepEqual(delays, [750, 1500]);
    assert.equal(calls.synthesize[0].text, 'テスト');
    assert.equal(calls.synthesize[0].voiceId, 'ja-JP-KeitaNeural');
    assert.equal(calls.synthesize[0].speed, 1.25);
    assert.ok(calls.synthesize[0].signal instanceof AbortSignal);

    // 写入与普通 speak 相同的 edgeCacheKey 缓存文件。
    const key = edgeCacheKey({ voiceId: 'ja-JP-KeitaNeural', speed: 1.25, text: 'テスト' });
    assert.deepEqual(await cache.get(key), Buffer.from('mp3-success'));
  });
});

test('Edge 永久性错误不重试，也不切换引擎或写缓存', async () => {
  await withTempCache(async (cache) => {
    const delays = [];
    const { engine, calls } = makeEdgeEngine(() => {
      throw new TtsError('engine_error', 'edge-tts 合成失败：端点拒绝（403）', { retryable: false });
    });
    const settings = makeSettings({ ja: { engineId: 'edge' } });

    await assert.rejects(
      () =>
        speakAnkiWord('ja', 'テスト', {
          readTtsSettings: async () => settings,
          getCache: async () => cache,
          getEdgeEngine: () => engine,
          sleep: async (ms) => {
            delays.push(ms);
          }
        }),
      (error) =>
        error instanceof TtsError &&
        error.kind === 'engine_error' &&
        error.retryable === false &&
        /403/.test(error.message)
    );

    assert.equal(calls.synthesize.length, 1);
    assert.equal(calls.listVoices, 1);
    assert.deepEqual(delays, []);
    const key = edgeCacheKey({ voiceId: 'ja-JP-NanamiNeural', speed: 1, text: 'テスト' });
    assert.equal(await cache.get(key), null);
  });
});

test('Edge 暂时性错误最多 1 初始 + 3 次递增重试；耗尽后保留 TtsError 并说明重试次数', async () => {
  await withTempCache(async (cache) => {
    const delays = [];
    const { engine, calls } = makeEdgeEngine(() => {
      throw new TtsError('engine_error', 'edge-tts 合成失败：请求过于频繁（429），请稍后重试。', {
        retryable: true
      });
    });
    const settings = makeSettings({ ja: { engineId: 'edge' } });

    await assert.rejects(
      () =>
        speakAnkiWord('ja', 'テスト', {
          readTtsSettings: async () => settings,
          getCache: async () => cache,
          getEdgeEngine: () => engine,
          sleep: async (ms) => {
            delays.push(ms);
          }
        }),
      (error) => {
        assert.ok(error instanceof TtsError);
        assert.equal(error.kind, 'engine_error');
        assert.equal(error.retryable, true);
        assert.match(error.message, /已重试 3 次仍失败/);
        assert.match(error.message, /429/);
        return true;
      }
    );

    assert.equal(calls.synthesize.length, 4);
    assert.deepEqual(delays, [750, 1500, 3000]);
  });
});

test('Anki 单词音频有整体时限：挂起的合成在到点时被取消，不等待 60s 超时', async () => {
  await withTempCache(async (cache) => {
    let aborted = false;
    const { engine, calls } = makeEdgeEngine((request) => {
      request.signal?.addEventListener(
        'abort',
        () => {
          aborted = true;
        },
        { once: true }
      );
      return new Promise(() => {});
    });
    const settings = makeSettings({ ja: { engineId: 'edge' } });

    await assert.rejects(
      () =>
        speakAnkiWord('ja', 'テスト', {
          readTtsSettings: async () => settings,
          getCache: async () => cache,
          getEdgeEngine: () => engine,
          deadlineMs: 40
        }),
      (error) => error instanceof TtsError && error.kind === 'engine_error' && /超时/.test(error.message)
    );

    assert.equal(calls.synthesize.length, 1);
    assert.equal(aborted, true);
  });
});

test('Anki 单词音频到点后不再发起后续重试', async () => {
  await withTempCache(async (cache) => {
    const delays = [];
    let releaseSleep;
    const sleepGate = new Promise((resolve) => {
      releaseSleep = resolve;
    });
    const { engine, calls } = makeEdgeEngine(() => {
      throw new TtsError('engine_error', '暂时性错误', { retryable: true });
    });
    const settings = makeSettings({ ja: { engineId: 'edge' } });

    await assert.rejects(
      () =>
        speakAnkiWord('ja', 'テスト', {
          readTtsSettings: async () => settings,
          getCache: async () => cache,
          getEdgeEngine: () => engine,
          deadlineMs: 40,
          sleep: async (ms) => {
            delays.push(ms);
            await sleepGate;
          }
        }),
      (error) => error instanceof TtsError && /超时/.test(error.message)
    );

    assert.equal(calls.synthesize.length, 1);
    assert.deepEqual(delays, [750]);
    releaseSleep();
    await Promise.resolve();
  });
});

test('同配置同文本的在途请求共享一次合成；不同配置不合并', async () => {
  await withTempCache(async (cache) => {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const { engine, calls } = makeEdgeEngine(async () => {
      await gate;
      return { data: Buffer.from('shared-mp3'), mimeType: 'audio/mpeg' };
    });
    const settings = makeSettings({ ja: { engineId: 'edge', speed: 1 } });
    const overrides = {
      readTtsSettings: async () => settings,
      getCache: async () => cache,
      getEdgeEngine: () => engine,
      sleep: async () => {}
    };

    const first = speakAnkiWord('ja', 'テスト', overrides);
    const second = speakAnkiWord('ja', 'テスト', overrides);
    await new Promise((resolve) => setImmediate(resolve));
    release();
    const [firstResult, secondResult] = await Promise.all([first, second]);

    assert.deepEqual(firstResult.data, Buffer.from('shared-mp3'));
    assert.deepEqual(secondResult.data, Buffer.from('shared-mp3'));
    assert.equal(calls.synthesize.length, 1);
    assert.equal(calls.listVoices, 1);

    let releaseDifferent;
    const differentGate = new Promise((resolve) => {
      releaseDifferent = resolve;
    });
    const { engine: differentEngine, calls: differentCalls } = makeEdgeEngine(async () => {
      await differentGate;
      return { data: Buffer.from('different-speed'), mimeType: 'audio/mpeg' };
    });
    const slowSettings = makeSettings({ ja: { engineId: 'edge', speed: 1.25 } });
    const fasterSettings = makeSettings({ ja: { engineId: 'edge', speed: 1.5 } });
    const differentOverrides = {
      ...overrides,
      getEdgeEngine: () => differentEngine,
      sleep: async () => {}
    };

    const slow = speakAnkiWord('ja', 'テスト', {
      ...differentOverrides,
      readTtsSettings: async () => slowSettings
    });
    const faster = speakAnkiWord('ja', 'テスト', {
      ...differentOverrides,
      readTtsSettings: async () => fasterSettings
    });
    await new Promise((resolve) => setImmediate(resolve));
    releaseDifferent();
    const [slowResult, fasterResult] = await Promise.all([slow, faster]);

    assert.equal(slowResult.mimeType, 'audio/mpeg');
    assert.equal(fasterResult.mimeType, 'audio/mpeg');
    assert.equal(differentCalls.synthesize.length, 2);
  });
});

test('speakAnkiWord 命中与 speak 相同的 edgeCacheKey 时直接返回缓存，不调用合成', async () => {
  await withTempCache(async (cache) => {
    const key = edgeCacheKey({ voiceId: 'ja-JP-NanamiNeural', speed: 1, text: 'テスト' });
    await cache.set(key, Buffer.from('cached-mp3'));
    const { engine, calls } = makeEdgeEngine();
    const settings = makeSettings({ ja: { engineId: 'edge' } });

    const result = await speakAnkiWord('ja', 'テスト', {
      readTtsSettings: async () => settings,
      getCache: async () => cache,
      getEdgeEngine: () => engine,
      sleep: async () => {
        throw new Error('cache hit must not sleep');
      }
    });

    assert.deepEqual(result.data, Buffer.from('cached-mp3'));
    assert.equal(calls.synthesize.length, 0);
  });
});

// ── speakAnkiWord：VOICEVOX 离线 ─────────────────────────────────────

test('VOICEVOX 已配置但未启动：立即抛 AnkiVoicevoxOfflineError，不重试、不自动启动', async () => {
  const originalFetch = globalThis.fetch;
  const fetchCalls = [];
  globalThis.fetch = async (input) => {
    fetchCalls.push(String(input));
    throw new TypeError('fetch failed');
  };
  try {
    const delays = [];
    const settings = makeSettings({
      ja: { engineId: 'voicevox', speed: 1, voiceByEngine: { voicevox: '1' } },
      port: 59123
    });

    await assert.rejects(
      () =>
        speakAnkiWord('ja', 'テスト', {
          readTtsSettings: async () => settings,
          sleep: async (ms) => {
            delays.push(ms);
          }
        }),
      (error) => {
        assert.ok(error instanceof AnkiVoicevoxOfflineError);
        assert.equal(error.code, 'anki_word_voicevox_offline');
        assert.equal(error.port, 59123);
        assert.match(error.message, /VOICEVOX/);
        assert.match(error.message, /启动/);
        return true;
      }
    );

    // 只做了一次离线探测，没有自动启动引擎或重试。
    assert.equal(fetchCalls.length, 1);
    assert.ok(fetchCalls[0].startsWith('http://127.0.0.1:59123/'));
    assert.deepEqual(delays, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('VOICEVOX 非离线失败保持 TtsError，不包装成 Anki 离线专用错误', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('boom', { status: 500 });
  try {
    const settings = makeSettings({
      ja: { engineId: 'voicevox', speed: 1, voiceByEngine: { voicevox: '1' } },
      port: 59124
    });

    await assert.rejects(
      () =>
        speakAnkiWord('ja', 'テスト', {
          readTtsSettings: async () => settings,
          sleep: async () => {
            throw new Error('must not retry VOICEVOX');
          }
        }),
      (error) =>
        error instanceof TtsError && error.kind === 'engine_error' && !(error instanceof AnkiVoicevoxOfflineError)
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
