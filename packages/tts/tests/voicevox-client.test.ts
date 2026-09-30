/**
 * VoicevoxEngineClient 单测：fake fetch，不打真网络。
 *
 * 覆盖：响应解析（version/speakers 的 snake_case）、speedScale 注入、
 * 错误归一化（不可达 → engine_offline、非 2xx → engine_error、
 * 坏 JSON/结构 → bad_response、超时 → engine_offline）。
 *
 * 文件末尾有一个可选的真引擎冒烟测试：设置 `TTS_LIVE_ENGINE_PATH`
 * （如 `D:\VOICEVOX\vv-engine\run.exe`）后以 `--enable_mock` 拉起引擎跑通
 * version/speakers/synthesize 全链路；默认 skip。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { TtsError, VoicevoxEngineClient, VoicevoxEngineManager } from '../src/index.js';
import type { FetchLike } from '../src/index.js';

const SPEAKERS_BODY = JSON.stringify([
  {
    name: '四国めたん',
    speaker_uuid: '7ffcb7ce-00ec-4bdc-82cd-45a8889e43ff',
    styles: [
      { name: 'ノーマル', id: 2 },
      { name: 'あまあま', id: 0 }
    ],
    version: '0.17.0'
  },
  {
    name: 'ずんだもん',
    speaker_uuid: '388f246b-8c41-4ac1-8e2d-5d79f3ff56d9',
    styles: [{ name: 'ノーマル', id: 3 }],
    version: '0.17.0'
  }
]);

function jsonResponse(body: string, status = 200): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'application/json' } });
}

function clientWith(
  fetchImpl: FetchLike,
  extra: { timeoutMs?: number; synthesisTimeoutMs?: number } = {}
): VoicevoxEngineClient {
  return new VoicevoxEngineClient({ fetch: fetchImpl, ...extra });
}

test('version：返回引擎版本字符串', async () => {
  const client = clientWith(async () => jsonResponse('"0.25.2"'));
  assert.equal(await client.version(), '0.25.2');
});

test('getCoreVersions：解析字符串数组（实测 0.25.2 返回 ["0.16.0"]）', async () => {
  const calls: string[] = [];
  const client = clientWith(async (input) => {
    calls.push(String(input));
    return jsonResponse('["0.16.0"]');
  });
  assert.deepEqual(await client.getCoreVersions(), ['0.16.0']);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].endsWith('/core_versions'));
});

test('getCoreVersions：非数组/含非字符串 → bad_response；HTTP 500 → engine_error', async () => {
  const bogus = clientWith(async () => jsonResponse('{"0.16.0": true}'));
  await assert.rejects(
    () => bogus.getCoreVersions(),
    (error: unknown) => error instanceof TtsError && error.kind === 'bad_response'
  );
  const mixed = clientWith(async () => jsonResponse('["0.16.0", 42]'));
  await assert.rejects(
    () => mixed.getCoreVersions(),
    (error: unknown) => error instanceof TtsError && error.kind === 'bad_response'
  );
  const failing = clientWith(async () => new Response('internal error', { status: 500 }));
  await assert.rejects(
    () => failing.getCoreVersions(),
    (error: unknown) => error instanceof TtsError && error.kind === 'engine_error'
  );
});

test('speakers：snake_case 解析为 camelCase，保留 style 清单', async () => {
  const client = clientWith(async () => jsonResponse(SPEAKERS_BODY));
  const speakers = await client.speakers();
  assert.equal(speakers.length, 2);
  assert.equal(speakers[0].name, '四国めたん');
  assert.equal(speakers[0].speakerUuid, '7ffcb7ce-00ec-4bdc-82cd-45a8889e43ff');
  assert.deepEqual(speakers[0].styles, [
    { id: 2, name: 'ノーマル' },
    { id: 0, name: 'あまあま' }
  ]);
  assert.equal(speakers[0].version, '0.17.0');
});

test('synthesize：audio_query 带 speaker/text 参数，speedScale 被注入后送 synthesis', async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const wav = Buffer.from('RIFF-fake-wav');
  const fetchImpl: FetchLike = async (input, init) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.includes('/audio_query')) {
      return jsonResponse(JSON.stringify({ speedScale: 1.0, pitchScale: 0.0, kana: 'タベル' }));
    }
    if (url.includes('/synthesis')) {
      return new Response(new Uint8Array(wav), { status: 200, headers: { 'Content-Type': 'audio/wav' } });
    }
    throw new Error(`unexpected url: ${url}`);
  };
  const client = clientWith(fetchImpl);
  const result = await client.synthesize('食べる', 3, 1.5);

  assert.deepEqual(result, wav);
  assert.equal(calls.length, 2);

  const queryUrl = new URL(calls[0].url);
  assert.equal(queryUrl.pathname, '/audio_query');
  assert.equal(queryUrl.searchParams.get('speaker'), '3');
  assert.equal(queryUrl.searchParams.get('text'), '食べる');
  assert.equal(calls[0].init?.method, 'POST');

  const synthesisUrl = new URL(calls[1].url);
  assert.equal(synthesisUrl.pathname, '/synthesis');
  assert.equal(synthesisUrl.searchParams.get('speaker'), '3');
  const sentQuery = JSON.parse(String(calls[1].init?.body));
  assert.equal(sentQuery.speedScale, 1.5, 'speedScale 必须被覆盖为请求值');
  assert.equal(sentQuery.kana, 'タベル', '其余 audio_query 字段原样透传');
});

test('网络不可达 → TtsError(engine_offline)', async () => {
  const client = clientWith(async () => {
    throw new TypeError('fetch failed');
  });
  await assert.rejects(
    () => client.version(),
    (error: unknown) => error instanceof TtsError && error.kind === 'engine_offline'
  );
});

test('HTTP 500 → TtsError(engine_error)，带状态码', async () => {
  const client = clientWith(async () => new Response('internal error', { status: 500 }));
  await assert.rejects(
    () => client.speakers(),
    (error: unknown) => error instanceof TtsError && error.kind === 'engine_error' && /HTTP 500/.test(error.message)
  );
});

test('audio_query 返回非法 JSON → TtsError(bad_response)', async () => {
  const client = clientWith(async () => jsonResponse('not json at all{'));
  await assert.rejects(
    () => client.synthesize('食べる', 3, 1.0),
    (error: unknown) => error instanceof TtsError && error.kind === 'bad_response'
  );
});

test('speakers 结构不符 → TtsError(bad_response)', async () => {
  const client = clientWith(async () => jsonResponse(JSON.stringify([{ name: '缺字段' }])));
  await assert.rejects(
    () => client.speakers(),
    (error: unknown) => error instanceof TtsError && error.kind === 'bad_response'
  );
});

test('synthesis 返回空音频 → TtsError(bad_response)', async () => {
  const fetchImpl: FetchLike = async (input) => {
    const url = String(input);
    if (url.includes('/audio_query')) {
      return jsonResponse(JSON.stringify({ speedScale: 1.0 }));
    }
    return new Response(new Uint8Array(0), { status: 200 });
  };
  const client = clientWith(fetchImpl);
  await assert.rejects(
    () => client.synthesize('食べる', 3, 1.0),
    (error: unknown) => error instanceof TtsError && error.kind === 'bad_response'
  );
});

test('超时（AbortSignal 触发）→ TtsError(engine_offline)', async () => {
  const fetchImpl: FetchLike = (_input, init) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () =>
        reject(new DOMException('The operation timed out.', 'TimeoutError'))
      );
    });
  const client = clientWith(fetchImpl, { timeoutMs: 20 });
  await assert.rejects(
    () => client.version(),
    (error: unknown) => error instanceof TtsError && error.kind === 'engine_offline'
  );
});

// ── 可选：真引擎冒烟（--enable_mock），默认 skip ──────────────────────────

const LIVE_ENGINE_PATH = process.env.TTS_LIVE_ENGINE_PATH;

test('真引擎冒烟：--enable_mock 拉起 → version/speakers/synthesize 全链路', { skip: !LIVE_ENGINE_PATH }, async () => {
  const client = new VoicevoxEngineClient();
  const manager = new VoicevoxEngineManager({ client, manualPath: LIVE_ENGINE_PATH });
  try {
    const started = await manager.ensureRunning({ mock: true });
    assert.ok(started.version, '引擎应上线并返回版本');
    const speakers = await client.speakers();
    assert.ok(speakers.length > 0, 'mock 模式也应返回声线清单');
    const styleId = speakers[0].styles[0].id;
    const wav = await client.synthesize('テスト', styleId, 1.0);
    assert.equal(wav.subarray(0, 4).toString('ascii'), 'RIFF', '合成结果应是 WAV');
  } finally {
    await manager.stopEngine().catch(() => undefined);
  }
});
