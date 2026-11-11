/**
 * `TtsEngine` 接口的 edge-tts 实现：在线、免安装、免 key。
 *
 * 声线来自 `EdgeClient`（`msedge-tts` 的 voices 端点，过滤 ja-JP）；
 * 输出 MP3；失败显式上报，由上层展示可操作错误。
 */

import type { EdgeClient } from './edge-client.js';
import type { EngineStatus, SynthesizeRequest, SynthesizeResult, TtsEngine, Voice } from './types.js';

const EDGE_GROUP = '日语';

export class EdgeTtsEngine implements TtsEngine {
  readonly id = 'edge';
  readonly kind = 'online';

  private readonly client: EdgeClient;

  constructor(options: { client: EdgeClient }) {
    this.client = options.client;
  }

  /** 在线引擎没有版本号；任何失败都归一为未连接。 */
  async status(): Promise<EngineStatus> {
    try {
      await this.client.listVoices();
      return { state: 'online' };
    } catch {
      return { state: 'offline' };
    }
  }

  async listVoices(): Promise<Voice[]> {
    const voices = await this.client.listVoices();
    return voices.map((voice) => ({
      id: voice.shortName,
      name: voice.displayName,
      engineId: 'edge' as const,
      group: EDGE_GROUP
    }));
  }

  async synthesize(req: SynthesizeRequest): Promise<SynthesizeResult> {
    const data = await this.client.synthesize({
      text: req.text,
      voiceShortName: req.voiceId,
      speed: req.speed
    });
    return { data, mimeType: 'audio/mpeg' };
  }
}
