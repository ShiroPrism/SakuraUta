/**
 * VOICEVOX 引擎 HTTP 客户端。
 *
 * 覆盖端点：
 *   - `GET  /version`（健康/版本探测，也是引擎上线轮询的判据）
 *   - `GET  /core_versions`（VOICEVOX CORE 版本清单，VVM 清单按它选 release tag）
 *   - `GET  /speakers`（声线清单，style id 即 `speaker` 参数；也是安装模型后
 *     重启引擎的健康检查判据 —— 实测版本错配的 .vvm 会让 /speakers 500
 *     而 /version 仍 200，见 ADR-0037 决策 5）
 *   - `POST /audio_query?speaker&text` → 注入 `speedScale`
 *   - `POST /synthesis?speaker` → WAV（PCM 16bit mono 24kHz）
 *
 * fetch 由构造函数注入（默认 Node 原生 fetch）；所有网络/超时/解析异常
 * 归一化为 `TtsError`，上层不直接面对 undici 的 TypeError/AbortError。
 *
 * 实测基线（引擎 0.25.2）：冷启动上线 ~1s；首次合成 ~4.8s（模型冷载），
 * 热态 ~1.7s —— 所以 synthesis 的默认超时显著长于查询端点。
 */

import { TtsError } from './errors.js';
import type { FetchLike, Speaker } from './types.js';

export const DEFAULT_ENGINE_BASE_URL = 'http://127.0.0.1:50021';

export interface VoicevoxEngineClientOptions {
  /** 引擎 HTTP 地址，默认 `http://127.0.0.1:50021`。 */
  baseUrl?: string;
  fetch?: FetchLike;
  /** 查询类端点（version/speakers/audio_query）超时，默认 5000ms。 */
  timeoutMs?: number;
  /** synthesis 超时，默认 30000ms（首次合成有 ~5s 模型冷载，整句可能更久）。 */
  synthesisTimeoutMs?: number;
}

/** VOICEVOX audio_query 响应里我们只关心「透传 + 改 speedScale」，其余字段原样保留。 */
type AudioQuery = Record<string, unknown> & { speedScale: number };

export class VoicevoxEngineClient {
  readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;
  private readonly synthesisTimeoutMs: number;

  constructor(options: VoicevoxEngineClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_ENGINE_BASE_URL).replace(/\/+$/, '');
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 5000;
    this.synthesisTimeoutMs = options.synthesisTimeoutMs ?? 30000;
  }

  /** 引擎版本；不可达/超时抛 `TtsError('engine_offline')`，是上线轮询的判据。 */
  async version(): Promise<string> {
    const response = await this.request('GET', '/version', this.timeoutMs);
    const text = await this.readBodyText(response, '/version');
    const version = text.trim().replace(/^"|"$/g, '');
    if (!version) {
      throw new TtsError('bad_response', 'GET /version 返回空版本号');
    }
    return version;
  }

  /**
   * 引擎支持的 VOICEVOX CORE 版本清单（`GET /core_versions` → 字符串数组，
   * 实测 0.25.2 返回 `["0.16.0"]`）。VVM 清单必须按它选 release tag ——
   * `voicevox_vvm` 仓库的 release tag 就是 CORE 版本号，`releases/latest`
   * 会给出高于本机 core 的模型（实测 n0.vvm 需要 core ≥0.16.2，装到
   * core 0.16.0 的引擎上 `/speakers` 直接 500）。
   */
  async getCoreVersions(): Promise<string[]> {
    const response = await this.request('GET', '/core_versions', this.timeoutMs);
    const body = await this.readBodyJson(response, '/core_versions');
    if (!Array.isArray(body) || body.some((entry) => typeof entry !== 'string')) {
      throw new TtsError('bad_response', 'GET /core_versions 返回的不是字符串数组');
    }
    return body as string[];
  }

  /** 声线清单（原始角色级）。 */
  async speakers(): Promise<Speaker[]> {
    const response = await this.request('GET', '/speakers', this.timeoutMs);
    const body = await this.readBodyJson(response, '/speakers');
    return parseSpeakers(body);
  }

  /**
   * 两步合成：audio_query（注入 speedScale）→ synthesis。
   * @returns WAV 字节。
   */
  async synthesize(text: string, speaker: number, speedScale: number): Promise<Buffer> {
    const queryUrl = `/audio_query?speaker=${encodeURIComponent(speaker)}&text=${encodeURIComponent(text)}`;
    const queryResponse = await this.request('POST', queryUrl, this.timeoutMs);
    const queryBody = await this.readBodyJson(queryResponse, '/audio_query');
    if (typeof queryBody !== 'object' || queryBody === null || Array.isArray(queryBody)) {
      throw new TtsError('bad_response', 'POST /audio_query 返回的不是 JSON 对象');
    }
    const query = queryBody as AudioQuery;
    query.speedScale = speedScale;

    const synthesisResponse = await this.request(
      'POST',
      `/synthesis?speaker=${encodeURIComponent(speaker)}`,
      this.synthesisTimeoutMs,
      {
        headers: { 'Content-Type': 'application/json', Accept: 'audio/wav' },
        body: JSON.stringify(query)
      }
    );
    let wav: ArrayBuffer;
    try {
      wav = await synthesisResponse.arrayBuffer();
    } catch (error) {
      throw new TtsError('bad_response', 'POST /synthesis 响应体读取失败', { cause: error });
    }
    if (wav.byteLength === 0) {
      throw new TtsError('bad_response', 'POST /synthesis 返回空音频');
    }
    return Buffer.from(wav);
  }

  /**
   * 统一请求入口：网络异常/超时 → engine_offline；非 2xx → engine_error。
   */
  private async request(
    method: 'GET' | 'POST',
    path: string,
    timeoutMs: number,
    init: RequestInit = {}
  ): Promise<Response> {
    const url = `${this.baseUrl}${path}`;
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        ...init,
        method,
        signal: AbortSignal.timeout(timeoutMs)
      });
    } catch (error) {
      throw new TtsError('engine_offline', `无法连接 VOICEVOX 引擎（${method} ${path}）`, { cause: error });
    }
    if (!response.ok) {
      throw new TtsError('engine_error', `VOICEVOX 引擎返回 HTTP ${response.status}（${method} ${path}）`);
    }
    return response;
  }

  private async readBodyText(response: Response, path: string): Promise<string> {
    try {
      return await response.text();
    } catch (error) {
      throw new TtsError('bad_response', `GET ${path} 响应体读取失败`, { cause: error });
    }
  }

  private async readBodyJson(response: Response, path: string): Promise<unknown> {
    const text = await this.readBodyText(response, path);
    try {
      return JSON.parse(text);
    } catch (error) {
      throw new TtsError('bad_response', `${path} 返回的不是合法 JSON`, { cause: error });
    }
  }
}

/** 解析 /speakers 响应（snake_case → camelCase）；结构不符抛 bad_response。 */
function parseSpeakers(body: unknown): Speaker[] {
  if (!Array.isArray(body)) {
    throw new TtsError('bad_response', 'GET /speakers 返回的不是数组');
  }
  return body.map((entry, index) => {
    if (typeof entry !== 'object' || entry === null) {
      throw new TtsError('bad_response', `GET /speakers 第 ${index} 项不是对象`);
    }
    const raw = entry as Record<string, unknown>;
    if (typeof raw.name !== 'string' || typeof raw.speaker_uuid !== 'string' || !Array.isArray(raw.styles)) {
      throw new TtsError('bad_response', `GET /speakers 第 ${index} 项缺少 name/speaker_uuid/styles`);
    }
    const styles = raw.styles.map((style, styleIndex) => {
      const rawStyle = style as Record<string, unknown>;
      if (typeof rawStyle?.id !== 'number' || typeof rawStyle?.name !== 'string') {
        throw new TtsError('bad_response', `GET /speakers 第 ${index} 项第 ${styleIndex} 个 style 缺少 id/name`);
      }
      return { id: rawStyle.id, name: rawStyle.name };
    });
    if (styles.length === 0) {
      throw new TtsError('bad_response', `GET /speakers 第 ${index} 项（${raw.name}）没有任何 style`);
    }
    return {
      name: raw.name,
      speakerUuid: raw.speaker_uuid,
      styles,
      version: typeof raw.version === 'string' ? raw.version : undefined
    };
  });
}
