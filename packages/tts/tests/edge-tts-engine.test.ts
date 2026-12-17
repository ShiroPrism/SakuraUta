/**
 * EdgeTtsEngine 单测：注入 fake EdgeClient，不打网络。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import type { EdgeClient, EdgeVoice } from '../src/edge-client.js';
import { EdgeTtsEngine } from '../src/edge-tts-engine.js';

const VOICES: EdgeVoice[] = [
  { shortName: 'ja-JP-KeitaNeural', displayName: 'Keita', locale: 'ja-JP' },
  { shortName: 'ja-JP-NanamiNeural', displayName: 'Nanami', locale: 'ja-JP' }
];

function client(overrides: Partial<EdgeClient> = {}): EdgeClient {
  return {
    listVoices: async () => VOICES,
    synthesize: async () => Buffer.from('mp3'),
    ...overrides
  };
}

test('listVoices 映射为 edge 声音：id=ShortName、group=日语、不带 styleName', async () => {
  const engine = new EdgeTtsEngine({ client: client(), localePrefix: 'ja-JP', group: '日语' });
  const voices = await engine.listVoices();
  assert.deepEqual(
    voices.map((voice) => [voice.id, voice.name, voice.engineId, voice.group, voice.styleName]),
    [
      ['ja-JP-KeitaNeural', 'Keita', 'edge', '日语', undefined],
      ['ja-JP-NanamiNeural', 'Nanami', 'edge', '日语', undefined]
    ]
  );
});

test('listVoices：英语按 locale 分组，并只请求指定 locale 前缀', async () => {
  let requested = '';
  const engine = new EdgeTtsEngine({
    client: client({
      listVoices: async (localePrefix) => {
        requested = localePrefix;
        return [
          { shortName: 'en-US-AriaNeural', displayName: 'Aria', locale: 'en-US' },
          { shortName: 'en-GB-SoniaNeural', displayName: 'Sonia', locale: 'en-GB' }
        ];
      }
    }),
    localePrefix: 'en-',
    group: (voice) => voice.locale
  });
  const voices = await engine.listVoices();
  assert.equal(requested, 'en-');
  assert.deepEqual(
    voices.map((voice) => [voice.id, voice.group]),
    [
      ['en-US-AriaNeural', 'en-US'],
      ['en-GB-SoniaNeural', 'en-GB']
    ]
  );
});

test('status：声线可读 = online；异常 = offline', async () => {
  const online = new EdgeTtsEngine({ client: client(), localePrefix: 'ja-JP', group: '日语' });
  assert.deepEqual(await online.status(), { state: 'online' });

  const offline = new EdgeTtsEngine({
    client: client({
      listVoices: async () => {
        throw new Error('offline');
      }
    }),
    localePrefix: 'ja-JP',
    group: '日语'
  });
  assert.deepEqual(await offline.status(), { state: 'offline' });
});

test('synthesize 透传 text/voice/speed，返回 MP3 mime', async () => {
  let captured: { text: string; voiceShortName: string; speed: number } | null = null;
  const engine = new EdgeTtsEngine({
    client: client({
      synthesize: async (options) => {
        captured = options;
        return Buffer.from('mp3-bytes');
      }
    }),
    localePrefix: 'ja-JP',
    group: '日语'
  });
  const result = await engine.synthesize({ text: '食べる', voiceId: 'ja-JP-NanamiNeural', speed: 1.5 });
  assert.deepEqual(captured, { text: '食べる', voiceShortName: 'ja-JP-NanamiNeural', speed: 1.5 });
  assert.equal(result.mimeType, 'audio/mpeg');
  assert.equal(result.data.toString(), 'mp3-bytes');
});

test('synthesize 透传可选的 AbortSignal', async () => {
  const controller = new AbortController();
  let captured: AbortSignal | undefined;
  const engine = new EdgeTtsEngine({
    client: client({
      synthesize: async (options) => {
        captured = options.signal;
        return Buffer.from('mp3');
      }
    }),
    localePrefix: 'ja-JP',
    group: '日语'
  });

  await engine.synthesize({ text: '食べる', voiceId: 'ja-JP-NanamiNeural', speed: 1, signal: controller.signal });

  assert.equal(captured, controller.signal);
});
