/**
 * VoicevoxTtsEngine 单测：注入 fake client，不打真网络。
 *
 * 覆盖：全风格展平、名称含风格、在线/离线状态、style id 合成、WAV mime。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { TtsError } from '../src/errors.js';
import { VoicevoxTtsEngine } from '../src/voicevox-engine.js';
import type { VoicevoxEngineClient } from '../src/voicevox-client.js';

interface FakeClient {
  version(): Promise<string>;
  speakers(): Promise<Array<{ name: string; speakerUuid: string; styles: Array<{ id: number; name: string }> }>>;
  synthesize(text: string, speaker: number, speed: number): Promise<Buffer>;
}

function client(fake: FakeClient): VoicevoxEngineClient {
  return fake as unknown as VoicevoxEngineClient;
}

test('listVoices 展平全部角色 × 风格，名字带风格', async () => {
  const engine = new VoicevoxTtsEngine({
    client: client({
      version: async () => '0.25.2',
      speakers: async () => [
        {
          name: '四国めたん',
          speakerUuid: 'u1',
          styles: [
            { id: 2, name: 'ノーマル' },
            { id: 0, name: 'あまあま' }
          ]
        },
        { name: 'ずんだもん', speakerUuid: 'u2', styles: [{ id: 3, name: 'ノーマル' }] }
      ],
      synthesize: async () => Buffer.alloc(0)
    })
  });

  const voices = await engine.listVoices();
  assert.deepEqual(
    voices.map((voice) => [voice.id, voice.name, voice.group, voice.styleName]),
    [
      ['2', '四国めたん · ノーマル', '四国めたん', 'ノーマル'],
      ['0', '四国めたん · あまあま', '四国めたん', 'あまあま'],
      ['3', 'ずんだもん · ノーマル', 'ずんだもん', 'ノーマル']
    ]
  );
});

test('status：在线返回版本；engine_offline 归一为 offline；其他错误继续抛出', async () => {
  const online = new VoicevoxTtsEngine({
    client: client({ version: async () => '0.25.2', speakers: async () => [], synthesize: async () => Buffer.alloc(0) })
  });
  assert.deepEqual(await online.status(), { state: 'online', version: '0.25.2' });

  const offline = new VoicevoxTtsEngine({
    client: client({
      version: async () => {
        throw new TtsError('engine_offline', 'unreachable');
      },
      speakers: async () => [],
      synthesize: async () => Buffer.alloc(0)
    })
  });
  assert.deepEqual(await offline.status(), { state: 'offline' });

  const broken = new VoicevoxTtsEngine({
    client: client({
      version: async () => {
        throw new TtsError('bad_response', 'bad json');
      },
      speakers: async () => [],
      synthesize: async () => Buffer.alloc(0)
    })
  });
  await assert.rejects(
    () => broken.status(),
    (error) => error instanceof TtsError && error.kind === 'bad_response'
  );
});

test('synthesize 使用 style id 合成并返回 WAV mime', async () => {
  let captured: { text: string; speaker: number; speed: number } | null = null;
  const engine = new VoicevoxTtsEngine({
    client: client({
      version: async () => '0.25.2',
      speakers: async () => [],
      synthesize: async (text, speaker, speed) => {
        captured = { text, speaker, speed };
        return Buffer.from('RIFF');
      }
    })
  });

  const result = await engine.synthesize({ text: '食べる', voiceId: '0', speed: 1.2 });
  assert.deepEqual(captured, { text: '食べる', speaker: 0, speed: 1.2 });
  assert.equal(result.mimeType, 'audio/wav');
  assert.deepEqual(result.data, Buffer.from('RIFF'));
});
