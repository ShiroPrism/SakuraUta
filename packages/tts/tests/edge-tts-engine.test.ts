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
  const engine = new EdgeTtsEngine({ client: client() });
  const voices = await engine.listVoices();
  assert.deepEqual(
    voices.map((voice) => [voice.id, voice.name, voice.engineId, voice.group, voice.styleName]),
    [
      ['ja-JP-KeitaNeural', 'Keita', 'edge', '日语', undefined],
      ['ja-JP-NanamiNeural', 'Nanami', 'edge', '日语', undefined]
    ]
  );
});

test('status：声线可读 = online；异常 = offline', async () => {
  const online = new EdgeTtsEngine({ client: client() });
  assert.deepEqual(await online.status(), { state: 'online' });

  const offline = new EdgeTtsEngine({
    client: client({
      listVoices: async () => {
        throw new Error('offline');
      }
    })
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
    })
  });
  const result = await engine.synthesize({ text: '食べる', voiceId: 'ja-JP-NanamiNeural', speed: 1.5 });
  assert.deepEqual(captured, { text: '食べる', voiceShortName: 'ja-JP-NanamiNeural', speed: 1.5 });
  assert.equal(result.mimeType, 'audio/mpeg');
  assert.equal(result.data.toString(), 'mp3-bytes');
});
