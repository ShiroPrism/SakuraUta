/**
 * `TtsEngine` 接口的 VOICEVOX 实现：纯 HTTP 客户端，不管理引擎生命周期。
 *
 * 声线 = `/speakers` 的全部「角色 × 风格」；不再固定ノーマル。
 */

import { isTtsError } from './errors.js';
import type { EngineStatus, SynthesizeRequest, SynthesizeResult, TtsEngine, Voice } from './types.js';
import type { VoicevoxEngineClient } from './voicevox-client.js';

export class VoicevoxTtsEngine implements TtsEngine {
  readonly id = 'voicevox';
  readonly kind = 'local';

  private readonly client: VoicevoxEngineClient;

  constructor(options: { client: VoicevoxEngineClient }) {
    this.client = options.client;
  }

  async status(): Promise<EngineStatus> {
    try {
      return { state: 'online', version: await this.client.version() };
    } catch (error) {
      if (isTtsError(error) && error.kind === 'engine_offline') {
        return { state: 'offline' };
      }
      throw error;
    }
  }

  /** 全部角色 × 风格的展平清单；名字带风格，避免同名角色无法区分。 */
  async listVoices(): Promise<Voice[]> {
    const speakers = await this.client.speakers();
    return speakers.flatMap((speaker) =>
      speaker.styles.map((style) => ({
        id: String(style.id),
        name: `${speaker.name} · ${style.name}`,
        engineId: 'voicevox' as const,
        group: speaker.name,
        styleName: style.name
      }))
    );
  }

  async synthesize(req: SynthesizeRequest): Promise<SynthesizeResult> {
    const data = await this.client.synthesize(req.text, Number(req.voiceId), req.speed);
    return { data, mimeType: 'audio/wav' };
  }
}
