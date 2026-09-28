/**
 * `TtsEngine` 接口的 VOICEVOX 实现：薄组合 EngineManager（安装探测/生命周期）
 * 与 EngineClient（HTTP）。角色级声线，style 固定 `ノーマル`（无则第一个）。
 */

import { isTtsError } from './errors.js';
import type { VoicevoxEngineManager } from './engine-manager.js';
import type { EngineStatus, SynthesizeRequest, TtsEngine, Voice } from './types.js';
import type { VoicevoxEngineClient } from './voicevox-client.js';

export class VoicevoxTtsEngine implements TtsEngine {
  readonly id = 'voicevox';

  private readonly manager: VoicevoxEngineManager;
  private readonly client: VoicevoxEngineClient;

  constructor(options: { manager: VoicevoxEngineManager; client: VoicevoxEngineClient }) {
    this.manager = options.manager;
    this.client = options.client;
  }

  async status(): Promise<EngineStatus> {
    if (!this.manager.resolveEnginePath()) {
      return { state: 'not_installed' };
    }
    try {
      const version = await this.client.version();
      return { state: 'online', version };
    } catch (error) {
      if (isTtsError(error) && error.kind === 'engine_offline') {
        return { state: 'offline' };
      }
      throw error;
    }
  }

  /** 角色级声线清单：style 取 `ノーマル`，无则第一个（design 决策 6）。 */
  async listVoices(): Promise<Voice[]> {
    const speakers = await this.client.speakers();
    return speakers.map((speaker) => {
      const style = speaker.styles.find((item) => item.name === 'ノーマル') ?? speaker.styles[0];
      return {
        id: String(style.id),
        name: speaker.name,
        styleId: style.id,
        styleName: style.name,
        speakerUuid: speaker.speakerUuid
      };
    });
  }

  synthesize(req: SynthesizeRequest): Promise<Buffer> {
    return this.client.synthesize(req.text, Number(req.voiceId), req.speed);
  }
}
