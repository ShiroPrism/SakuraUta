/**
 * edge-tts 客户端：微软 Edge「朗读」在线端点。
 *
 * 合成走 `node-edge-tts`（直接用 `ws`，不依赖 isomorphic WebSocket，Electron
 * 主进程/worker 可用）；声线列表走同一个 voices 端点（Edge UA + 公开 client token）。
 * 本包只做过滤、命名、缓存与错误归一，不引入第二套协议实现。
 *
 * 该端点的 IPv4 路径在本网络会返回 200 + 空音频；`node-edge-tts@1.2.12` 由
 * `patches/node-edge-tts@1.2.12.patch` 增加 IPv6 优先 lookup。安装包的 deploy
 * 平铺副本由 `package-win.mjs` 应用同一补丁。
 */

import { EdgeTTS } from 'node-edge-tts';

import { TtsError, isTtsError } from './errors.js';
import type { FetchLike } from './types.js';

const VOICE_CACHE_TTL_MS = 60_000;
const VOICE_TIMEOUT_MS = 10_000;
const SYNTHESIS_TIMEOUT_MS = 60_000;

const VOICES_URL =
  'https://speech.platform.bing.com/consumer/speech/synthesize/readaloud/voices/list?trustedclienttoken=6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const EDGE_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0';

export interface EdgeVoice {
  /** 如 `ja-JP-NanamiNeural`。 */
  shortName: string;
  /** 展示名，如 `Nanami`。 */
  displayName: string;
  locale: string;
}

interface RawEdgeVoice {
  ShortName: string;
  FriendlyName: string;
  Locale: string;
}

export interface EdgeSubtitle {
  part: string;
  start: number;
  end: number;
}

/** 可注入的 edge 协议形状；真实现是 `node-edge-tts`，单测用 fake。 */
export interface EdgeTtsLike {
  streamAudio(text: string): AsyncGenerator<Buffer | EdgeSubtitle>;
}

export type CreateEdgeTts = (options: { voiceShortName: string; speed: number }) => EdgeTtsLike;

export interface EdgeClient {
  /** `localePrefix` 是 locale 前缀：`ja-JP`（精确）或 `en-`（全部英语 locale）。 */
  listVoices(localePrefix: string): Promise<EdgeVoice[]>;
  synthesize(options: { text: string; voiceShortName: string; speed: number; signal?: AbortSignal }): Promise<Buffer>;
}

export interface NodeEdgeTtsClientOptions {
  /** 单测注入 fake；默认创建真实 `node-edge-tts` 实例。 */
  createTts?: CreateEdgeTts;
  /** 单测注入 fake fetch；默认 Node 原生 fetch。 */
  fetch?: FetchLike;
  /** 单测控制缓存时钟；默认 `Date.now`。 */
  now?: () => number;
}

/** 0.5–2.0 → edge prosody rate 字符串（1.0 = default）。 */
export function toEdgeRate(speed: number): string {
  if (speed === 1) {
    return 'default';
  }
  const delta = Math.round((speed - 1) * 100);
  return `${delta > 0 ? '+' : ''}${delta}%`;
}

/**
 * 从 edge ShortName 推导 BCP-47 locale：`en-US-AriaNeural` → `en-US`，
 * `ja-JP-NanamiNeural` → `ja-JP`。无法解析时回落到 ja-JP（历史唯一支持的语言）。
 */
export function edgeLocaleFromVoice(voiceShortName: string): string {
  return /^([a-z]{2,3}-[A-Z]{2})-/i.exec(voiceShortName)?.[1] ?? 'ja-JP';
}

function createDefaultTts(options: { voiceShortName: string; speed: number }): EdgeTtsLike {
  return new EdgeTTS({
    voice: options.voiceShortName,
    lang: edgeLocaleFromVoice(options.voiceShortName),
    outputFormat: 'audio-24khz-48kbitrate-mono-mp3',
    rate: toEdgeRate(options.speed),
    saveSubtitles: false,
    timeout: SYNTHESIS_TIMEOUT_MS
  });
}

/**
 * `Microsoft Nanami Online (Natural) - Japanese (Japan)` → `Nanami`。
 * 优先 `FriendlyName`；解析失败回退 ShortName 去掉 locale / Neural 后缀。
 */
export function cleanEdgeVoiceName(friendlyName: string, shortName: string): string {
  const match = /^Microsoft\s+(.+?)\s+Online/i.exec(friendlyName);
  if (match?.[1]) {
    return match[1].trim();
  }
  return shortName.replace(/^[a-z]{2,3}-[A-Z]{2}-/i, '').replace(/Neural$/i, '');
}

/**
 * 过滤 locale 前缀并转成领域声线；保持端点返回顺序。
 * `ja-JP` 精确匹配日语；`en-` 匹配全部英语 locale（en-US / en-GB / …）。
 */
export function toEdgeVoices(voices: RawEdgeVoice[], localePrefix: string): EdgeVoice[] {
  return voices
    .filter((voice) => voice.Locale.startsWith(localePrefix))
    .map((voice) => ({
      shortName: voice.ShortName,
      displayName: cleanEdgeVoiceName(voice.FriendlyName, voice.ShortName),
      locale: voice.Locale
    }));
}

function normalizeEdgeError(error: unknown, prefix: string): TtsError {
  if (isTtsError(error)) {
    return error;
  }
  const message = error instanceof Error ? error.message : String(error);
  if (/429|too many requests/i.test(message)) {
    return new TtsError('engine_error', `${prefix}：请求过于频繁（429），请稍后重试。`, {
      cause: error,
      retryable: true
    });
  }
  if (/403|forbidden|unauthorized/i.test(message)) {
    return new TtsError('engine_error', `${prefix}：端点拒绝（403），请检查网络或系统时钟后重试。`, {
      cause: error,
      retryable: false
    });
  }
  if (/timeout|timed out|ECONN|ENOTFOUND|EAI_AGAIN|no address|socket|closed before turn|network/i.test(message)) {
    return new TtsError('engine_offline', `${prefix}：网络不可达、超时或连接被中断。`, {
      cause: error,
      retryable: true
    });
  }
  const statusMatch = /(?:HTTP|server response:?)\s*(\d{3})\b/i.exec(message);
  if (statusMatch && isRetryableHttpStatus(Number(statusMatch[1]))) {
    return new TtsError('engine_error', `${prefix}：服务端暂时不可用（HTTP ${statusMatch[1]}），请稍后重试。`, {
      cause: error,
      retryable: true
    });
  }
  return new TtsError('engine_error', `${prefix}：${message}`, { cause: error, retryable: false });
}

/** `408 / 425 / 429 / 5xx` 属于暂时性 HTTP 失败；其余非 2xx 视为永久失败。 */
function isRetryableHttpStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || (status >= 500 && status <= 599);
}

export class NodeEdgeTtsClient implements EdgeClient {
  private readonly createTts: CreateEdgeTts;
  private readonly fetchImpl: FetchLike;
  private readonly now: () => number;
  private readonly cachedVoices = new Map<string, { at: number; voices: EdgeVoice[] }>();
  private readonly voicesInflight = new Map<string, Promise<EdgeVoice[]>>();

  constructor(options: NodeEdgeTtsClientOptions = {}) {
    this.createTts = options.createTts ?? createDefaultTts;
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.now = options.now ?? Date.now;
  }

  async listVoices(localePrefix: string): Promise<EdgeVoice[]> {
    const cached = this.cachedVoices.get(localePrefix);
    if (cached && this.now() - cached.at < VOICE_CACHE_TTL_MS) {
      return cached.voices;
    }
    const inflight = this.voicesInflight.get(localePrefix);
    if (inflight) {
      return inflight;
    }
    const request = this.fetchVoices(localePrefix).finally(() => {
      if (this.voicesInflight.get(localePrefix) === request) {
        this.voicesInflight.delete(localePrefix);
      }
    });
    this.voicesInflight.set(localePrefix, request);
    return request;
  }

  async synthesize(options: { text: string; voiceShortName: string; speed: number }): Promise<Buffer> {
    try {
      const tts = this.createTts({ voiceShortName: options.voiceShortName, speed: options.speed });
      const chunks: Buffer[] = [];
      for await (const chunk of tts.streamAudio(options.text)) {
        if (Buffer.isBuffer(chunk)) {
          chunks.push(chunk);
        } else if (chunk instanceof Uint8Array) {
          chunks.push(Buffer.from(chunk));
        }
      }
      const data = Buffer.concat(chunks);
      if (data.length === 0) {
        throw new TtsError('bad_response', 'edge-tts 返回空音频');
      }
      return data;
    } catch (error) {
      throw normalizeEdgeError(error, 'edge-tts 合成失败');
    }
  }

  private async fetchVoices(localePrefix: string): Promise<EdgeVoice[]> {
    try {
      const response = await this.fetchImpl(VOICES_URL, {
        headers: { 'User-Agent': EDGE_USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(VOICE_TIMEOUT_MS)
      });
      if (!response.ok) {
        const detail = response.status === 429 ? '请求过于频繁（429），请稍后重试。' : `HTTP ${response.status}`;
        throw new TtsError('engine_error', `读取 edge-tts 声线失败：${detail}`, {
          retryable: isRetryableHttpStatus(response.status)
        });
      }
      const raw: unknown = await response.json();
      if (!Array.isArray(raw)) {
        throw new TtsError('bad_response', 'edge-tts 声线端点返回的不是数组');
      }
      const voices = toEdgeVoices(raw as RawEdgeVoice[], localePrefix);
      this.cachedVoices.set(localePrefix, { at: this.now(), voices });
      return voices;
    } catch (error) {
      throw normalizeEdgeError(error, '读取 edge-tts 声线失败');
    }
  }
}
