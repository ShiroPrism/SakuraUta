/**
 * NodeEdgeTtsClient 单测：注入 fake fetch 与 fake TTS，不打真网络。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  NodeEdgeTtsClient,
  cleanEdgeVoiceName,
  edgeLocaleFromVoice,
  toEdgeRate,
  toEdgeVoices,
  type EdgeTtsLike
} from '../src/edge-client.js';
import { TtsError } from '../src/errors.js';
import type { FetchLike } from '../src/index.js';

const RAW_VOICES = [
  {
    ShortName: 'ja-JP-NanamiNeural',
    FriendlyName: 'Microsoft Nanami Online (Natural) - Japanese (Japan)',
    Locale: 'ja-JP'
  },
  {
    ShortName: 'ja-JP-KeitaNeural',
    FriendlyName: 'Microsoft Keita Online (Natural) - Japanese (Japan)',
    Locale: 'ja-JP'
  },
  {
    ShortName: 'en-US-AriaNeural',
    FriendlyName: 'Microsoft Aria Online (Natural) - English (United States)',
    Locale: 'en-US'
  }
];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function fakeTts(overrides: Partial<EdgeTtsLike> = {}): EdgeTtsLike {
  return {
    streamAudio: async function* () {
      yield Buffer.from('mp3');
    },
    ...overrides
  };
}

const fetchVoices = (async () => jsonResponse(RAW_VOICES)) as FetchLike;

test('cleanEdgeVoiceName：从 FriendlyName 提取短名；解析失败回退 ShortName', () => {
  assert.equal(
    cleanEdgeVoiceName('Microsoft Nanami Online (Natural) - Japanese (Japan)', 'ja-JP-NanamiNeural'),
    'Nanami'
  );
  assert.equal(cleanEdgeVoiceName('weird', 'ja-JP-AoiNeural'), 'Aoi');
});

test('toEdgeVoices：只保留 ja-JP，保持端点顺序', () => {
  assert.deepEqual(toEdgeVoices(RAW_VOICES, 'ja-JP'), [
    { shortName: 'ja-JP-NanamiNeural', displayName: 'Nanami', locale: 'ja-JP' },
    { shortName: 'ja-JP-KeitaNeural', displayName: 'Keita', locale: 'ja-JP' }
  ]);
});

test('toEdgeVoices：en- 前缀返回全部英语 locale，并清理名称', () => {
  assert.deepEqual(toEdgeVoices(RAW_VOICES, 'en-'), [
    { shortName: 'en-US-AriaNeural', displayName: 'Aria', locale: 'en-US' }
  ]);
});

test('edgeLocaleFromVoice：从 ShortName 推导 BCP-47 locale', () => {
  assert.equal(edgeLocaleFromVoice('en-US-AriaNeural'), 'en-US');
  assert.equal(edgeLocaleFromVoice('en-GB-SoniaNeural'), 'en-GB');
  assert.equal(edgeLocaleFromVoice('ja-JP-NanamiNeural'), 'ja-JP');
  assert.equal(edgeLocaleFromVoice('weird'), 'ja-JP');
});

test('toEdgeRate：1.0 = default，其余映射为 ±百分比', () => {
  assert.equal(toEdgeRate(1), 'default');
  assert.equal(toEdgeRate(1.5), '+50%');
  assert.equal(toEdgeRate(0.5), '-50%');
  assert.equal(toEdgeRate(2), '+100%');
  assert.equal(toEdgeRate(1.25), '+25%');
});

test('listVoices：过滤 ja-JP 并缓存 60s', async () => {
  let fetched = 0;
  let now = 0;
  const client = new NodeEdgeTtsClient({
    createTts: () => fakeTts(),
    fetch: async () => {
      fetched += 1;
      return jsonResponse(RAW_VOICES);
    },
    now: () => now
  });

  assert.deepEqual(
    (await client.listVoices('ja-JP')).map((voice) => voice.shortName),
    ['ja-JP-NanamiNeural', 'ja-JP-KeitaNeural']
  );
  await client.listVoices('ja-JP');
  assert.equal(fetched, 1);

  now = 60_001;
  await client.listVoices('ja-JP');
  assert.equal(fetched, 2);
});

test('listVoices：不同 locale 的缓存互不污染', async () => {
  let fetched = 0;
  const client = new NodeEdgeTtsClient({
    createTts: () => fakeTts(),
    fetch: async () => {
      fetched += 1;
      return jsonResponse(RAW_VOICES);
    }
  });

  assert.deepEqual(
    (await client.listVoices('ja-JP')).map((voice) => voice.shortName),
    ['ja-JP-NanamiNeural', 'ja-JP-KeitaNeural']
  );
  assert.deepEqual(
    (await client.listVoices('en-')).map((voice) => voice.shortName),
    ['en-US-AriaNeural']
  );
  await client.listVoices('ja-JP');
  await client.listVoices('en-');
  assert.equal(fetched, 2);
});

test('synthesize：创建对应声线/语速的 TTS，收集 Buffer 分片', async () => {
  let created: { voiceShortName: string; speed: number } | null = null;
  const client = new NodeEdgeTtsClient({
    createTts: (options) => {
      created = options;
      return fakeTts({
        streamAudio: async function* () {
          yield Buffer.from('a');
          yield { part: 'subtitle', start: 0, end: 10 };
          yield Buffer.from('b');
        }
      });
    },
    fetch: fetchVoices
  });

  const data = await client.synthesize({ text: 'テスト', voiceShortName: 'ja-JP-NanamiNeural', speed: 1.5 });
  assert.deepEqual(created, { voiceShortName: 'ja-JP-NanamiNeural', speed: 1.5 });
  assert.equal(data.toString(), 'ab');
});

test('错误归一：403 → engine_error；网络 → engine_offline；空音频 → bad_response；HTTP 500 → engine_error', async () => {
  const forbidden = new NodeEdgeTtsClient({
    createTts: () =>
      fakeTts({
        streamAudio: async function* () {
          yield Buffer.alloc(0);
          throw new Error('403 Forbidden');
        }
      }),
    fetch: fetchVoices
  });
  await assert.rejects(
    () => forbidden.synthesize({ text: 'テスト', voiceShortName: 'ja-JP-NanamiNeural', speed: 1 }),
    (error) => error instanceof TtsError && error.kind === 'engine_error'
  );

  const network = new NodeEdgeTtsClient({
    createTts: () =>
      fakeTts({
        streamAudio: async function* () {
          yield Buffer.alloc(0);
          throw new Error('ECONNREFUSED');
        }
      }),
    fetch: fetchVoices
  });
  await assert.rejects(
    () => network.synthesize({ text: 'テスト', voiceShortName: 'ja-JP-NanamiNeural', speed: 1 }),
    (error) => error instanceof TtsError && error.kind === 'engine_offline'
  );

  const empty = new NodeEdgeTtsClient({
    createTts: () =>
      fakeTts({
        streamAudio: async function* () {}
      }),
    fetch: fetchVoices
  });
  await assert.rejects(
    () => empty.synthesize({ text: 'テスト', voiceShortName: 'ja-JP-NanamiNeural', speed: 1 }),
    (error) => error instanceof TtsError && error.kind === 'bad_response'
  );

  const voiceHttpError = new NodeEdgeTtsClient({
    createTts: () => fakeTts(),
    fetch: (async () => new Response('nope', { status: 500 })) as FetchLike
  });
  await assert.rejects(
    () => voiceHttpError.listVoices('ja-JP'),
    (error) => error instanceof TtsError && error.kind === 'engine_error'
  );
});
