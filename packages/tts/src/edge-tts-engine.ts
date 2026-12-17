/**
 * `TtsEngine` 接口的 edge-tts 实现：在线、免安装、免 key。
 *
 * 声线来自 `EdgeClient`（`msedge-tts` 的 voices 端点，按 locale 前缀过滤）；
 * 输出 MP3；失败显式上报，由上层展示可操作错误。
 */

import type { EdgeClient, EdgeVoice } from './edge-client.js';
import type { EngineStatus, SynthesizeRequest, SynthesizeResult, TtsEngine, Voice } from './types.js';

export class EdgeTtsEngine implements TtsEngine {
  readonly id = 'edge';
  readonly kind = 'online';

  private readonly client: EdgeClient;
  private readonly localePrefix: string;
  private readonly group: string | ((voice: EdgeVoice) => string);

  constructor(options: { client: EdgeClient; localePrefix: string; group: string | ((voice: EdgeVoice) => string) }) {
    this.client = options.client;
    this.localePrefix = options.localePrefix;
    this.group = options.group;
  }

  /** 在线引擎没有版本号；任何失败都归一为未连接。 */
  async status(): Promise<EngineStatus> {
    try {
      await this.client.listVoices(this.localePrefix);
      return { state: 'online' };
    } catch {
      return { state: 'offline' };
    }
  }

  async listVoices(): Promise<Voice[]> {
    const voices = await this.client.listVoices(this.localePrefix);
    return voices.map((voice) => ({
      id: voice.shortName,
      name: voice.displayName,
      engineId: 'edge' as const,
      group: typeof this.group === 'function' ? this.group(voice) : this.group
    }));
  }

  async synthesize(req: SynthesizeRequest): Promise<SynthesizeResult> {
    const data = await this.client.synthesize({
      text: req.text,
      voiceShortName: req.voiceId,
      speed: req.speed,
      ...(req.signal ? { signal: req.signal } : {})
    });
    return { data, mimeType: 'audio/mpeg' };
  }
}
