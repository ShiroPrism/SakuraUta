/**
 * YouTube 外链音源取流与缩略图服务（ADR-0077）。
 *
 * 技术选型：MIT 上游三件套 `youtubei.js` + `bgutils-js` + `googlevideo`，配合
 * `youtubeSandbox.ts`（Electron 隐藏沙箱窗口）生成 BotGuard PO Token 与执行播放器解密，
 * 零外部 `yt-dlp` / Deno 依赖，复用 `remoteAudioCacheService` 2 GB LRU 播放缓存。
 */

import { createReadStream, statSync } from 'node:fs';
import fs from 'node:fs/promises';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';

import { youtubeAudioCacheKey } from '@okashi/core';
import { getChallenge } from 'bgutils-js/botguard';
import { buildURL, getHeaders as getBgUtilsHeaders, parseLooseJSON, USER_AGENT } from 'bgutils-js/utils';
import { Constants, Innertube, Platform, UniversalCache, YTNodes } from 'youtubei.js';
import { SabrStream } from 'googlevideo/sabr-stream';
import { EnabledTrackTypes, buildSabrFormat } from 'googlevideo/utils';

import {
  ensureCachedAudioWithFetcher,
  ensureCachedCover,
  getCachedCover,
  openCachedAudio,
  pinSong,
  unpinSong
} from './remoteAudioCacheService.js';
import { RemoteMediaError } from './remoteMediaError.js';
import type { RemoteAudioStream, RemoteCoverStream } from './remotePlaybackService.js';
import {
  evaluatePlayerScriptInSandbox,
  mintWebPoTokenInSandbox,
  runBotGuardSnapshotInSandbox
} from './youtubeSandbox.js';

const INNERTUBE_TIMEOUT_MS = 20_000;
const METADATA_INNERTUBE_TIMEOUT_MS = 10_000;
const COVER_META_TIMEOUT_MS = 8_000;
const UPSTREAM_HEADER_TIMEOUT_MS = 15_000;
const RESOLVED_STREAM_TTL_MS = 10 * 60 * 1000;
const DEFAULT_PO_TOKEN_TTL_MS = 6 * 60 * 60 * 1000;
const DIRECT_RANGE_CHUNK_BYTES = 10 * 1024 * 1024;
const MAX_CACHE_AUDIO_BYTES = 80 * 1024 * 1024;
const MAX_PROGRESSIVE_BUFFER_BYTES = 25 * 1024 * 1024;
const DEFAULT_ATTESTATION_REQUEST_KEY = 'O43z0dpjhgX20SCx4KAo';
const GOOGLE_ALBUM_COVER_HOSTS = new Set(['yt3.googleusercontent.com', 'lh3.googleusercontent.com']);

export interface YoutubeFormatLike {
  itag: number;
  url?: string;
  signature_cipher?: string;
  cipher?: string;
  mime_type: string;
  bitrate?: number;
  average_bitrate?: number;
  content_length?: number;
  has_audio: boolean;
  has_video: boolean;
  is_dubbed?: boolean;
  is_auto_dubbed?: boolean;
  is_descriptive?: boolean;
  audio_track?: {
    audio_is_default?: boolean;
    display_name?: string;
    id?: string;
  };
}

/**
 * 选择最高可用非会员原声纯音频轨（ADR-0077，纯函数可独立单测）。
 * 优先级：原声轨过滤 → `itag 251` (Opus ~128kbps) > 高码率 Opus > `itag 140` (AAC) > 最高码率纯音频。
 */
export function pickBestYoutubeAudioFormat<T extends YoutubeFormatLike>(formats: readonly T[]): T | null {
  const audioOnly = formats.filter((item) => item.has_audio && !item.has_video);
  if (audioOnly.length === 0) {
    return null;
  }

  // 排除配音/旁白轨，仅在存在原声或默认轨时收窄候选集合
  const nonDubbed = audioOnly.filter(
    (item) =>
      !item.is_dubbed &&
      !item.is_auto_dubbed &&
      !item.is_descriptive &&
      (!item.audio_track || item.audio_track.audio_is_default !== false)
  );
  const pool = nonDubbed.length > 0 ? nonDubbed : audioOnly;

  const isOpus = (item: T) => item.mime_type.toLowerCase().includes('opus');
  const bitrateOf = (item: T) => Number(item.average_bitrate ?? item.bitrate ?? 0);

  const itag251 = pool.find((item) => item.itag === 251);
  if (itag251) {
    return itag251;
  }

  const opusFormats = pool.filter(isOpus).sort((a, b) => bitrateOf(b) - bitrateOf(a));
  if (opusFormats.length > 0) {
    return opusFormats[0];
  }

  const itag140 = pool.find((item) => item.itag === 140);
  if (itag140) {
    return itag140;
  }

  return [...pool].sort((a, b) => bitrateOf(b) - bitrateOf(a))[0] ?? null;
}

/**
 * 将 YouTube 上游异常 / Playability 状态映射为结构化 `RemoteMediaError`（ADR-0011）。
 */
export function mapYoutubePlaybackError(error: unknown): RemoteMediaError {
  if (error instanceof RemoteMediaError) {
    return error;
  }
  const message = error instanceof Error ? error.message : String(error);
  const upper = message.toUpperCase();

  if (
    upper.includes('LOGIN_REQUIRED') ||
    upper.includes('SIGN IN TO CONFIRM') ||
    upper.includes('BOT') ||
    upper.includes('AGE_CHECK_REQUIRED') ||
    upper.includes('AGE_VERIFICATION_REQUIRED')
  ) {
    return new RemoteMediaError(
      'youtube_login_required',
      `YouTube 要求验证登录（当前网络或代理 IP 可能受限）：${message}`
    );
  }

  if (
    upper.includes('UNPLAYABLE') ||
    upper.includes('PRIVATE') ||
    upper.includes('VIDEO UNAVAILABLE') ||
    upper.includes('LIVE_STREAM_OFFLINE') ||
    upper.includes('NOT AVAILABLE IN YOUR COUNTRY') ||
    upper.includes('CONTENT_CHECK_REQUIRED')
  ) {
    return new RemoteMediaError('youtube_unplayable', `该 YouTube 视频不可播放或受地区限制：${message}`);
  }

  if (upper.includes('TIMEOUT') || upper.includes('ABORT')) {
    return new RemoteMediaError('upstream_failed', `连接 YouTube 音频服务超时：${message}`);
  }

  return new RemoteMediaError('upstream_failed', `YouTube 音频解析失败：${message}`);
}

let shimInstalled = false;
function ensurePlatformShimInstalled(): void {
  if (shimInstalled) {
    return;
  }
  shimInstalled = true;
  Platform.shim.eval = async (data, env) => evaluatePlayerScriptInSandbox(data, env);
}

const NET_SESSION_PARTITION = 'memory:okashi-youtube-net';
let youtubeNetSession: import('electron').Session | null = null;

/**
 * Electron 主进程代理感知 fetch：使用独立内存 session 配合 `credentials: 'omit'`
 * 自动继承系统代理并隔离 Google Cookie 污染；非 Electron 环境回退全局 `fetch`。
 */
export const youtubeFetch: typeof fetch = async (input, init) => {
  if (process.versions.electron) {
    let netSession = youtubeNetSession;
    if (!netSession) {
      try {
        const { app, session } = await import('electron');
        if (!app.isReady()) {
          await app.whenReady();
        }
        netSession = session.fromPartition(NET_SESSION_PARTITION, { cache: false });
        youtubeNetSession = netSession;
      } catch {
        // 非 Electron 或会话不可用时回退全局 fetch
      }
    }
    if (netSession) {
      const mergedInit = { ...init, credentials: 'omit' as const };
      return netSession.fetch(
        input as Parameters<typeof netSession.fetch>[0],
        mergedInit as Parameters<typeof netSession.fetch>[1]
      );
    }
  }
  return fetch(input, init);
};

interface CachedBotGuardMinter {
  sessionId: string;
  integrityTokenBase64: string | null;
  fallbackToken?: string;
  expiresAt: number;
}

interface CachedResolvedAudio {
  videoId: string;
  url: string | null;
  contentType: string;
  contentLength?: number;
  sabrConfig?: {
    serverAbrStreamingUrl: string;
    videoPlaybackUstreamerConfig: string;
    clientInfo: {
      clientName: number;
      clientVersion: string;
    };
    formats: ReturnType<typeof buildSabrFormat>[];
    selectedAudioFormat: ReturnType<typeof buildSabrFormat>;
  };
  at: number;
}

let innertubePromise: Promise<Innertube> | null = null;
let metadataInnertubePromise: Promise<Innertube> | null = null;
let botGuardMinterCache: CachedBotGuardMinter | null = null;
let botGuardInflight: Promise<CachedBotGuardMinter> | null = null;

const resolvedCache = new Map<string, CachedResolvedAudio>();
const resolvedInflight = new Map<string, Promise<CachedResolvedAudio>>();
const mintedVideoPoTokenCache = new Map<string, { token: string; expiresAt: number }>();
const activeProgressiveDownloads = new Map<string, ProgressiveAudioBuffer>();
const inflightYoutubeCovers = new Map<string, Promise<{ file: string; contentType: string } | null>>();

/**
 * 在途渐进音频缓冲（ADR-0077）：SABR 边写入 `.part` 边按 `Range` 推送给 `<audio>`，
 * 全程避免对 `.part` 并发持读句柄引发 Windows `fs.rename` 文件锁冲突。
 */
export class ProgressiveAudioBuffer {
  private readonly chunks: Buffer[] = [];
  private readonly chunkStarts: number[] = [];
  private writtenBytes = 0;
  private completed = false;
  private error: Error | null = null;
  private readonly waiters = new Set<() => void>();

  constructor(
    public readonly expectedTotal: number,
    public readonly contentType: string
  ) {}

  get byteLength(): number {
    return this.writtenBytes;
  }

  get isDone(): boolean {
    return this.completed || this.error !== null;
  }

  private notifyWaiters(): void {
    if (this.waiters.size === 0) {
      return;
    }
    const pending = [...this.waiters];
    this.waiters.clear();
    for (const resolve of pending) {
      resolve();
    }
  }

  append(chunk: Buffer): void {
    if (!chunk || chunk.length === 0 || this.completed || this.error) {
      return;
    }
    this.chunkStarts.push(this.writtenBytes);
    this.chunks.push(chunk);
    this.writtenBytes += chunk.length;
    this.notifyWaiters();
  }

  finish(): void {
    if (this.completed || this.error) {
      return;
    }
    this.completed = true;
    this.notifyWaiters();
  }

  fail(err: unknown): void {
    if (this.completed || this.error) {
      return;
    }
    this.error = err instanceof Error ? err : new Error(String(err));
    this.notifyWaiters();
  }

  async waitForFirstChunk(): Promise<void> {
    while (this.writtenBytes === 0 && !this.completed && !this.error) {
      await new Promise<void>((resolve) => {
        this.waiters.add(resolve);
      });
    }
    if (this.writtenBytes === 0) {
      if (this.error) {
        throw this.error;
      }
      throw new Error('YouTube SABR 未返回任何音频字节');
    }
  }

  readAvailableSlice(offset: number, endInclusive: number): Buffer {
    if (offset < 0 || offset >= this.writtenBytes || endInclusive < offset || this.chunks.length === 0) {
      return Buffer.alloc(0);
    }
    let lo = 0;
    let hi = this.chunkStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.chunkStarts[mid] <= offset) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    const chunk = this.chunks[lo];
    const chunkStart = this.chunkStarts[lo];
    const localStart = offset - chunkStart;
    const localEnd = Math.min(chunk.length, endInclusive - chunkStart + 1);
    if (localStart >= localEnd) {
      return Buffer.alloc(0);
    }
    return chunk.subarray(localStart, localEnd);
  }

  createRangeStream(rangeHeader?: string): RemoteAudioStream {
    const total = this.expectedTotal;
    let status = 200;
    let start = 0;
    let end = total - 1;

    if (rangeHeader) {
      const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
      if (!match || (!match[1] && !match[2])) {
        return {
          status: 416,
          headers: { 'Content-Range': `bytes */${total}` },
          body: Readable.from([]),
          abort: () => undefined
        };
      }
      if (!match[1]) {
        const suffixLength = Number(match[2]);
        start = Math.max(0, total - suffixLength);
        end = total - 1;
      } else {
        start = Number(match[1]);
        end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= total) {
        return {
          status: 416,
          headers: { 'Content-Range': `bytes */${total}` },
          body: Readable.from([]),
          abort: () => undefined
        };
      }
      status = 206;
    }

    const headers: Record<string, string> = {
      'Accept-Ranges': 'bytes',
      'Content-Type': this.contentType,
      'Content-Length': String(end - start + 1)
    };
    if (status === 206) {
      headers['Content-Range'] = `bytes ${start}-${end}/${total}`;
    }

    let cursor = start;
    let closed = false;
    let pumping = false;
    let activeWaiter: (() => void) | null = null;

    const releaseWaiter = () => {
      if (activeWaiter) {
        const resolve = activeWaiter;
        activeWaiter = null;
        this.waiters.delete(resolve);
        resolve();
      }
    };

    const body = new Readable({
      read: () => {
        if (pumping || closed) {
          return;
        }
        pumping = true;
        void (async () => {
          try {
            while (!closed && cursor <= end) {
              if (cursor < this.writtenBytes) {
                const slice = this.readAvailableSlice(cursor, end);
                if (slice.length > 0) {
                  cursor += slice.length;
                  if (!body.push(slice)) {
                    return;
                  }
                  continue;
                }
              }
              if (this.error) {
                closed = true;
                body.destroy(this.error);
                return;
              }
              if (this.completed) {
                closed = true;
                body.push(null);
                return;
              }
              await new Promise<void>((resolve) => {
                activeWaiter = resolve;
                this.waiters.add(resolve);
              });
              activeWaiter = null;
            }
            if (!closed && cursor > end) {
              closed = true;
              body.push(null);
            }
          } finally {
            pumping = false;
          }
        })();
      },
      destroy: (err, cb) => {
        closed = true;
        releaseWaiter();
        cb(err);
      }
    });

    return {
      status,
      headers,
      body,
      abort: () => {
        closed = true;
        releaseWaiter();
        body.destroy();
      }
    };
  }
}

function base64ToUint8Array(base64: string): Uint8Array {
  const std = base64.replace(/-/g, '+').replace(/_/g, '/');
  return new Uint8Array(Buffer.from(std, 'base64'));
}

async function getInnertube(): Promise<Innertube> {
  ensurePlatformShimInstalled();
  if (!innertubePromise) {
    innertubePromise = Promise.race([
      Innertube.create({
        cache: new UniversalCache(false),
        fetch: youtubeFetch
      }),
      new Promise<never>((_resolve, reject) =>
        setTimeout(() => reject(new Error('Innertube 会话初始化超时')), INNERTUBE_TIMEOUT_MS)
      )
    ]).catch((error) => {
      innertubePromise = null;
      throw error;
    });
  }
  return innertubePromise;
}

/** 轻量级元数据会话（跳过 2 MB 播放器脚本加载与沙箱，专供封面解析）。 */
async function getMetadataInnertube(): Promise<Innertube> {
  if (!metadataInnertubePromise) {
    metadataInnertubePromise = Promise.race([
      Innertube.create({
        retrieve_player: false,
        cache: new UniversalCache(false),
        fetch: youtubeFetch
      }),
      new Promise<never>((_resolve, reject) =>
        setTimeout(() => reject(new Error('YouTube 元数据会话初始化超时')), METADATA_INNERTUBE_TIMEOUT_MS)
      )
    ]).catch((error) => {
      metadataInnertubePromise = null;
      throw error;
    });
  }
  return metadataInnertubePromise;
}

interface ExtractedBotGuardChallenge {
  program: string;
  globalName: string;
  interpreterHash: string;
  interpreterJavascript: string;
  interpreterUrl?: string;
  requestKey: string;
}

function extractBotGuardChallengeFields(raw: unknown): ExtractedBotGuardChallenge | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const program = typeof obj.program === 'string' ? obj.program : '';
  const globalName =
    typeof obj.globalName === 'string' ? obj.globalName : typeof obj.global_name === 'string' ? obj.global_name : '';
  const interpreterHash =
    typeof obj.interpreterHash === 'string'
      ? obj.interpreterHash
      : typeof obj.interpreter_hash === 'string'
        ? obj.interpreter_hash
        : '';
  const jsObj = (obj.interpreterJavascript ?? obj.interpreter_javascript) as
    | {
        privateDoNotAccessOrElseSafeScriptWrappedValue?: string;
        private_do_not_access_or_else_safe_script_wrapped_value?: string;
      }
    | undefined;
  const interpreterJavascript =
    jsObj?.privateDoNotAccessOrElseSafeScriptWrappedValue ??
    jsObj?.private_do_not_access_or_else_safe_script_wrapped_value ??
    '';
  const urlObj = (obj.interpreterUrl ?? obj.interpreter_url) as
    | {
        privateDoNotAccessOrElseTrustedResourceUrlWrappedValue?: string;
        private_do_not_access_or_else_trusted_resource_url_wrapped_value?: string;
      }
    | undefined;
  const interpreterUrl =
    urlObj?.privateDoNotAccessOrElseTrustedResourceUrlWrappedValue ??
    urlObj?.private_do_not_access_or_else_trusted_resource_url_wrapped_value;
  const requestKey =
    (typeof obj.requestKey === 'string' && obj.requestKey) ||
    (typeof obj.request_key === 'string' && obj.request_key) ||
    DEFAULT_ATTESTATION_REQUEST_KEY;

  if (!program || !globalName) {
    return null;
  }
  return {
    program,
    globalName,
    interpreterHash,
    interpreterJavascript,
    interpreterUrl,
    requestKey
  };
}

async function getOrCreateBotGuardMinter(
  forceRefresh = false,
  innertubeFallback?: Innertube
): Promise<CachedBotGuardMinter> {
  if (forceRefresh) {
    botGuardMinterCache = null;
    botGuardInflight = null;
  } else if (botGuardMinterCache && Date.now() < botGuardMinterCache.expiresAt) {
    return botGuardMinterCache;
  } else if (botGuardInflight) {
    return botGuardInflight;
  }

  const promise = (async () => {
    let ytConfig: Record<string, unknown> | null = null;
    let challenge: ExtractedBotGuardChallenge | null = null;

    // 主路径：bgutils-js getChallenge({ useYouTubeAPI: true }) 直连 lightweight Create 接口
    try {
      const rawChallenge = await getChallenge({
        fetchFunction: youtubeFetch,
        requestKey: DEFAULT_ATTESTATION_REQUEST_KEY,
        useYouTubeAPI: true
      });
      challenge = extractBotGuardChallengeFields(rawChallenge);
    } catch {
      // Create 接口失败时回退首页 HTML ytcfg + window.ytAtN
    }

    // 兜底 1：抓取首页 ytcfg + window.ytAtN challenge
    if (!challenge) {
      try {
        const pageRes = await youtubeFetch('https://www.youtube.com', {
          headers: {
            accept: '*/*',
            'accept-language': 'en-US,en;q=0.7',
            'user-agent': USER_AGENT
          }
        });
        if (pageRes.ok) {
          const pageHtml = await pageRes.text();
          const ytCfgMatch = pageHtml.match(/ytcfg\.set\(({.+?})\);/s);
          if (ytCfgMatch?.[1]) {
            try {
              ytConfig = JSON.parse(ytCfgMatch[1]) as Record<string, unknown>;
            } catch {
              // ytcfg 解析失败时回退无 ytConfig 模式
            }
          }
          const ytAtNMatch = pageHtml.match(/window\.ytAtN\(\s*({[\s\S]*?})\s*\)/);
          if (ytAtNMatch?.[1]) {
            try {
              const parsed = parseLooseJSON(ytAtNMatch[1]) as { R?: { bgChallenge?: unknown } };
              challenge = extractBotGuardChallengeFields(parsed?.R?.bgChallenge);
            } catch {
              // ytAtN 解析失败时走 InnerTube getAttestationChallenge 兜底
            }
          }
        }
      } catch {
        // 首页抓取失败时走 InnerTube getAttestationChallenge 兜底
      }
    }

    // 兜底 2：InnerTube attestation challenge
    if (!challenge) {
      const yt = innertubeFallback ?? (await getInnertube());
      const challengeRes = await yt.getAttestationChallenge('ENGAGEMENT_TYPE_UNBOUND');
      challenge = extractBotGuardChallengeFields(challengeRes.bg_challenge);
    }
    if (!challenge) {
      throw new Error('未能获取有效的 BotGuard challenge');
    }

    let interpreterJavascript = challenge.interpreterJavascript;
    if (!interpreterJavascript) {
      if (!challenge.interpreterUrl) {
        throw new Error('BotGuard interpreter 脚本与地址均缺失');
      }
      const scriptUrl = challenge.interpreterUrl.startsWith('//')
        ? `https:${challenge.interpreterUrl}`
        : challenge.interpreterUrl;
      const scriptRes = await youtubeFetch(scriptUrl);
      if (!scriptRes.ok) {
        throw new Error(`下载 BotGuard 脚本失败：HTTP ${scriptRes.status}`);
      }
      interpreterJavascript = await scriptRes.text();
    }

    const { sessionId, botguardResponse } = await runBotGuardSnapshotInSandbox({
      interpreterHash: challenge.interpreterHash,
      interpreterJavascript,
      globalName: challenge.globalName,
      program: challenge.program,
      ytConfig
    });

    const itRes = await youtubeFetch(buildURL('GenerateIT', true), {
      method: 'POST',
      headers: getBgUtilsHeaders(),
      body: JSON.stringify([challenge.requestKey, botguardResponse])
    });
    if (!itRes.ok) {
      throw new Error(`WAA GenerateIT 请求失败：HTTP ${itRes.status}`);
    }
    const itJson = (await itRes.json()) as [string?, number?, number?, string?];
    const integrityTokenBase64 = itJson[0] ?? '';
    const fallbackToken = typeof itJson[3] === 'string' && itJson[3] ? itJson[3] : undefined;
    if (!integrityTokenBase64 && !fallbackToken) {
      throw new Error(`WAA GenerateIT 未返回可用 Token（payload=${JSON.stringify(itJson).slice(0, 120)}）`);
    }

    const ttlSec = typeof itJson[1] === 'number' && itJson[1] > 60 ? itJson[1] : DEFAULT_PO_TOKEN_TTL_MS / 1000;
    const ttlMs = Math.min(ttlSec * 1000, DEFAULT_PO_TOKEN_TTL_MS) - 60_000;
    const entry: CachedBotGuardMinter = {
      sessionId,
      integrityTokenBase64: integrityTokenBase64 || null,
      fallbackToken: integrityTokenBase64 ? undefined : fallbackToken,
      expiresAt: Date.now() + Math.max(60_000, ttlMs)
    };
    botGuardMinterCache = entry;
    return entry;
  })();

  botGuardInflight = promise;
  return promise.finally(() => {
    if (botGuardInflight === promise) {
      botGuardInflight = null;
    }
  });
}

async function mintPoTokenForBinding(
  contentBinding: string,
  options?: { forceRefresh?: boolean; innertube?: Innertube }
): Promise<string | undefined> {
  const forceRefresh = options?.forceRefresh === true;
  if (forceRefresh) {
    mintedVideoPoTokenCache.delete(contentBinding);
  } else {
    const cached = mintedVideoPoTokenCache.get(contentBinding);
    if (cached && Date.now() < cached.expiresAt) {
      return cached.token;
    }
  }

  try {
    const minter = await getOrCreateBotGuardMinter(forceRefresh, options?.innertube);
    const token = minter.integrityTokenBase64
      ? await mintWebPoTokenInSandbox({
          sessionId: minter.sessionId,
          integrityTokenBase64: minter.integrityTokenBase64,
          contentBinding
        })
      : minter.fallbackToken;
    if (!token) {
      return undefined;
    }
    mintedVideoPoTokenCache.set(contentBinding, {
      token,
      expiresAt: minter.expiresAt
    });
    return token;
  } catch (error) {
    if (error instanceof RemoteMediaError && error.code === 'sandbox_unavailable') {
      throw error;
    }
    console.warn(`[youtube] PO Token 生成降级失败：${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
}

export function invalidateYoutubePlaybackCache(videoId?: string): void {
  if (videoId) {
    resolvedCache.delete(videoId);
    mintedVideoPoTokenCache.delete(videoId);
  } else {
    resolvedCache.clear();
    mintedVideoPoTokenCache.clear();
    botGuardMinterCache = null;
    innertubePromise = null;
  }
}

async function makeYoutubeWebPlayerRequest(innertube: Innertube, videoId: string, reloadPlaybackContext?: unknown) {
  const watchEndpoint = new YTNodes.NavigationEndpoint({ watchEndpoint: { videoId } });
  const playbackContext: Record<string, unknown> = {
    contentPlaybackContext: {
      vis: 0,
      splay: false,
      signatureTimestamp: innertube.session.player?.signature_timestamp
    }
  };
  if (reloadPlaybackContext) {
    playbackContext.reloadPlaybackContext = reloadPlaybackContext;
  }

  return Promise.race([
    watchEndpoint.call(innertube.actions, {
      playbackContext,
      contentCheckOk: true,
      racyCheckOk: true,
      client: 'WEB',
      parse: true
    }),
    new Promise<never>((_resolve, reject) =>
      setTimeout(() => reject(new Error('获取 YouTube 视频信息超时')), INNERTUBE_TIMEOUT_MS)
    )
  ]);
}

async function resolveYoutubeAudioStreamInfo(
  videoId: string,
  options?: { preferSabrOnly?: boolean }
): Promise<CachedResolvedAudio> {
  const preferSabrOnly = options?.preferSabrOnly === true;
  const cacheKey = preferSabrOnly ? `${videoId}:sabr` : videoId;
  const cached = resolvedCache.get(cacheKey);
  if (cached && Date.now() - cached.at < RESOLVED_STREAM_TTL_MS) {
    return cached;
  }

  const inflight = resolvedInflight.get(cacheKey);
  if (inflight) {
    return inflight;
  }

  const promise = (async (): Promise<CachedResolvedAudio> => {
    try {
      // 并行初始化 Innertube 与 BotGuard PO Token，缩短冷启动首包延迟
      const [innertube, poToken] = await Promise.all([getInnertube(), mintPoTokenForBinding(videoId)]);
      if (poToken && innertube.session.player) {
        innertube.session.player.po_token = poToken;
      }

      // 优先尝试 YTMUSIC (WEB_REMIX) 音频直链：绕过 WEB SABR 首包 4s backoff，兼容 10 MiB 分片渐进流
      if (!preferSabrOnly && poToken) {
        try {
          const ytmInfo = await Promise.race([
            innertube.getBasicInfo(videoId, { client: 'YTMUSIC', po_token: poToken }),
            new Promise<never>((_resolve, reject) =>
              setTimeout(() => reject(new Error('获取 YouTube Music 视频信息超时')), INNERTUBE_TIMEOUT_MS)
            )
          ]);
          const ytmStatus = ytmInfo.playability_status?.status;
          const ytmStreaming = ytmInfo.streaming_data;
          if ((!ytmStatus || ytmStatus === 'OK') && ytmStreaming) {
            const ytmFormats = [...(ytmStreaming.adaptive_formats ?? []), ...(ytmStreaming.formats ?? [])];
            const ytmChosen = pickBestYoutubeAudioFormat(ytmFormats);
            if (ytmChosen && (ytmChosen.url || ytmChosen.signature_cipher || ytmChosen.cipher)) {
              const rawUrl = await ytmChosen.decipher(innertube.session.player);
              if (rawUrl) {
                const u = new URL(rawUrl);
                if (!u.searchParams.has('pot')) {
                  u.searchParams.set('pot', poToken);
                }
                const mimeBase = ytmChosen.mime_type.split(';')[0]?.trim() || 'audio/mp4';
                const contentType = mimeBase.startsWith('audio/') ? mimeBase : 'audio/mp4';
                const entry: CachedResolvedAudio = {
                  videoId,
                  url: u.toString(),
                  contentType,
                  contentLength: ytmChosen.content_length,
                  at: Date.now()
                };
                resolvedCache.set(videoId, entry);
                return entry;
              }
            }
          }
        } catch (ytmErr) {
          if (ytmErr instanceof RemoteMediaError && ytmErr.code === 'sandbox_unavailable') {
            throw ytmErr;
          }
          // 非音乐视频在 YTMUSIC 客户端可能不可播，静默回退 WEB SABR
        }
      }

      const info = await makeYoutubeWebPlayerRequest(innertube, videoId);

      const status = info.playability_status?.status;
      if (status && status !== 'OK') {
        const reason = info.playability_status?.reason ?? status;
        throw mapYoutubePlaybackError(new Error(`${status}: ${reason}`));
      }

      const streamingData = info.streaming_data;
      if (!streamingData) {
        throw new RemoteMediaError('youtube_unplayable', '该 YouTube 视频没有可用的流媒体信息');
      }

      const allFormats = [...(streamingData.adaptive_formats ?? []), ...(streamingData.formats ?? [])];
      const chosen = pickBestYoutubeAudioFormat(allFormats);
      if (!chosen) {
        throw new RemoteMediaError('youtube_unplayable', '该 YouTube 视频没有可用纯音频流');
      }

      const mimeBase = chosen.mime_type.split(';')[0]?.trim() || 'audio/mp4';
      const contentType = mimeBase.startsWith('audio/') ? mimeBase : 'audio/mp4';
      const contentLength = chosen.content_length;

      let serverAbrStreamingUrl = (streamingData as { server_abr_streaming_url?: string }).server_abr_streaming_url;
      if (serverAbrStreamingUrl && innertube.session.player) {
        try {
          serverAbrStreamingUrl = await innertube.session.player.decipher(serverAbrStreamingUrl);
        } catch (sabrDecipherErr) {
          console.warn(
            `[youtube] ${videoId} SABR 地址解密失败：${
              sabrDecipherErr instanceof Error ? sabrDecipherErr.message : String(sabrDecipherErr)
            }`
          );
        }
      }
      const videoPlaybackUstreamerConfig = (
        info.player_config as
          | { media_common_config?: { media_ustreamer_request_config?: { video_playback_ustreamer_config?: string } } }
          | undefined
      )?.media_common_config?.media_ustreamer_request_config?.video_playback_ustreamer_config;

      const resolvedClientNameId = Number(
        Constants.CLIENT_NAME_IDS[innertube.session.context.client.clientName as keyof typeof Constants.CLIENT_NAME_IDS]
      );
      let sabrConfig: CachedResolvedAudio['sabrConfig'];
      if (serverAbrStreamingUrl && videoPlaybackUstreamerConfig) {
        sabrConfig = {
          serverAbrStreamingUrl,
          videoPlaybackUstreamerConfig,
          clientInfo: {
            clientName: Number.isFinite(resolvedClientNameId) && resolvedClientNameId > 0 ? resolvedClientNameId : 1,
            clientVersion: innertube.session.context.client.clientVersion
          },
          formats: allFormats.map((fmt) => buildSabrFormat(fmt as Parameters<typeof buildSabrFormat>[0])),
          selectedAudioFormat: buildSabrFormat(chosen as Parameters<typeof buildSabrFormat>[0])
        };
      }

      if (!sabrConfig) {
        throw new RemoteMediaError('youtube_unplayable', '未能解析该 YouTube 视频的可用音频地址');
      }

      const entry: CachedResolvedAudio = {
        videoId,
        url: null,
        contentType,
        contentLength,
        sabrConfig,
        at: Date.now()
      };
      resolvedCache.set(cacheKey, entry);
      if (!preferSabrOnly) {
        resolvedCache.set(videoId, entry);
      }
      return entry;
    } catch (error) {
      throw mapYoutubePlaybackError(error);
    } finally {
      resolvedInflight.delete(cacheKey);
    }
  })();

  resolvedInflight.set(cacheKey, promise);
  return promise;
}

function parseByteRange(rangeHeader: string | undefined, knownTotal?: number): { start: number; end?: number } | null {
  if (!rangeHeader) {
    return null;
  }
  const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
  if (!match) {
    return null;
  }
  const start = match[1] ? Number(match[1]) : 0;
  let end = match[2] ? Number(match[2]) : undefined;
  if (end === undefined && knownTotal && knownTotal > 0) {
    end = Math.min(knownTotal - 1, start + DIRECT_RANGE_CHUNK_BYTES - 1);
  } else if (end !== undefined && end - start + 1 > DIRECT_RANGE_CHUNK_BYTES) {
    end = start + DIRECT_RANGE_CHUNK_BYTES - 1;
  }
  return { start, end };
}

function pickDirectHeaders(headers: Headers, fallbackContentType: string): Record<string, string> {
  const out: Record<string, string> = { 'Accept-Ranges': 'bytes' };
  const ct = headers.get('content-type');
  out['Content-Type'] = ct && ct.startsWith('audio/') ? ct : fallbackContentType;
  const cl = headers.get('content-length');
  if (cl) {
    out['Content-Length'] = cl;
  }
  const cr = headers.get('content-range');
  if (cr) {
    out['Content-Range'] = cr;
  }
  return out;
}

async function fetchYoutubeDirectResponse(
  url: string,
  rangeHeader: string | undefined,
  knownLength?: number
): Promise<{ response: Response; controller: AbortController }> {
  const parsedRange = parseByteRange(rangeHeader, knownLength);
  const effectiveRange = parsedRange ? `bytes=${parsedRange.start}-${parsedRange.end ?? ''}` : undefined;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_HEADER_TIMEOUT_MS);
  try {
    const response = await youtubeFetch(url, {
      headers: effectiveRange ? { Range: effectiveRange } : undefined,
      signal: controller.signal,
      redirect: 'follow'
    });
    return { response, controller };
  } catch (error) {
    throw mapYoutubePlaybackError(error);
  } finally {
    clearTimeout(timer);
  }
}

async function writeDirectChunkedToPart(
  info: CachedResolvedAudio,
  partPath: string,
  maxBytes: number,
  options?: { onChunk?: (chunk: Buffer) => void }
): Promise<number> {
  if (!info.url) {
    throw new Error('无直接下载地址');
  }
  const handle = await fs.open(partPath, 'w');
  let offset = 0;
  let totalSize: number | undefined = info.contentLength;
  let firstByteChecked = false;
  try {
    while (totalSize === undefined || offset < totalSize) {
      const end =
        totalSize !== undefined
          ? Math.min(totalSize - 1, offset + DIRECT_RANGE_CHUNK_BYTES - 1)
          : offset + DIRECT_RANGE_CHUNK_BYTES - 1;
      const res = await youtubeFetch(info.url, {
        headers: { Range: `bytes=${offset}-${end}` },
        redirect: 'follow'
      });
      if (res.status === 403 || res.status === 404) {
        invalidateYoutubePlaybackCache(info.videoId);
        throw new Error(`上游直链失效：HTTP ${res.status}`);
      }
      if (!res.ok || !res.body) {
        throw new Error(`YouTube 音频分片请求失败：HTTP ${res.status}`);
      }
      const cr = res.headers.get('content-range');
      if (cr) {
        const m = /bytes\s+\d+-\d+\/(\d+)/i.exec(cr);
        if (m) {
          totalSize = Number(m[1]);
        }
      } else if (res.status === 200) {
        const cl = Number(res.headers.get('content-length') ?? '0');
        if (cl > 0) {
          totalSize = cl;
        }
      }

      if (totalSize !== undefined && totalSize > maxBytes) {
        throw new Error(`超出单文件上限（${totalSize} bytes）`);
      }

      let chunkWritten = 0;
      for await (const chunk of Readable.fromWeb(res.body as unknown as NodeWebReadableStream<Uint8Array>)) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (!firstByteChecked && buf.length > 0) {
          const first = String.fromCharCode(buf[0]);
          if (first === '<' || first === '{' || first === '[') {
            throw new Error('首字节校验失败（疑似错误页/JSON 错误体）');
          }
          firstByteChecked = true;
        }
        offset += buf.length;
        chunkWritten += buf.length;
        if (offset > maxBytes) {
          throw new Error(`超出单文件上限（>${maxBytes} bytes）`);
        }
        await handle.write(buf);
        options?.onChunk?.(buf);
      }

      if (res.status === 200 || chunkWritten === 0) {
        break;
      }
    }
    if (offset === 0) {
      throw new Error('YouTube 直链未返回任何音频字节');
    }
    return offset;
  } finally {
    await handle.close().catch(() => undefined);
  }
}

const SABR_STREAM_TIMEOUT_MS = 60_000;
const MAX_PO_TOKEN_REFRESHES = 5;

async function writeSabrStreamToPart(
  info: CachedResolvedAudio,
  partPath: string,
  maxBytes: number,
  options?: { onChunk?: (chunk: Buffer) => void }
): Promise<number> {
  if (!info.sabrConfig) {
    throw new Error('缺少 SABR 配置');
  }
  const innertube = await getInnertube();
  const initialPoToken = await mintPoTokenForBinding(info.videoId, { innertube });
  let sabrStreamError: unknown = null;
  let completedCleanly = false;
  let initialMintConsumed = false;
  let completedRefreshes = 0;
  let isRefreshingPoToken = false;
  let spsAfterFinalRefresh = 0;

  const sabr = new SabrStream({
    videoId: info.videoId,
    fetchFunction: youtubeFetch,
    serverAbrStreamingUrl: info.sabrConfig.serverAbrStreamingUrl,
    videoPlaybackUstreamerConfig: info.sabrConfig.videoPlaybackUstreamerConfig,
    clientInfo: info.sabrConfig.clientInfo,
    formats: info.sabrConfig.formats,
    poToken: initialPoToken,
    callbacks: {
      onMintPoToken: async () => {
        if (!initialMintConsumed && initialPoToken) {
          initialMintConsumed = true;
          return base64ToUint8Array(initialPoToken);
        }
        initialMintConsumed = true;
        if (completedRefreshes >= MAX_PO_TOKEN_REFRESHES) {
          const cachedToken = await mintPoTokenForBinding(info.videoId, { innertube });
          return cachedToken ? base64ToUint8Array(cachedToken) : new Uint8Array();
        }
        isRefreshingPoToken = true;
        try {
          const refreshedToken = await mintPoTokenForBinding(info.videoId, { forceRefresh: true, innertube });
          return refreshedToken ? base64ToUint8Array(refreshedToken) : new Uint8Array();
        } finally {
          isRefreshingPoToken = false;
          completedRefreshes += 1;
          spsAfterFinalRefresh = 0;
        }
      },
      onReloadPlayerResponse: async (reloadPlaybackContext) => {
        const refreshed = await makeYoutubeWebPlayerRequest(innertube, info.videoId, reloadPlaybackContext);
        const rawUrl = (refreshed.streaming_data as { server_abr_streaming_url?: string } | undefined)
          ?.server_abr_streaming_url;
        const refreshedUrl =
          rawUrl && innertube.session.player ? await innertube.session.player.decipher(rawUrl) : rawUrl;
        const refreshedUstreamer = (
          refreshed.player_config as
            | {
                media_common_config?: { media_ustreamer_request_config?: { video_playback_ustreamer_config?: string } };
              }
            | undefined
        )?.media_common_config?.media_ustreamer_request_config?.video_playback_ustreamer_config;
        if (!refreshedUrl || !refreshedUstreamer) {
          throw new Error('YouTube 音频重解析缺少 SABR 配置');
        }
        return {
          serverAbrStreamingUrl: refreshedUrl,
          videoPlaybackUstreamerConfig: refreshedUstreamer
        };
      }
    }
  });
  sabr.on('streamProtectionStatusUpdate', (sps) => {
    if (sps.status === 1) {
      spsAfterFinalRefresh = 0;
      return;
    }
    if (
      (sps.status === 2 || sps.status === 3) &&
      !isRefreshingPoToken &&
      completedRefreshes >= MAX_PO_TOKEN_REFRESHES
    ) {
      spsAfterFinalRefresh += 1;
      if (spsAfterFinalRefresh >= 4) {
        if (!sabrStreamError) {
          sabrStreamError = new Error('YouTube 音频流校验未通过（SPS 持续受限），请稍后重试或切换网络节点');
        }
        void sabr.abort().catch(() => undefined);
      }
    }
  });
  sabr.on('error', (err) => {
    sabrStreamError = err;
  });

  const timeoutHandle = setTimeout(() => {
    if (!sabrStreamError) {
      sabrStreamError = new Error('YouTube SABR 音频流拉取超时');
    }
    void sabr.abort().catch(() => undefined);
  }, SABR_STREAM_TIMEOUT_MS);

  const { audioStream } = sabr.start({
    audioFormat: info.sabrConfig.selectedAudioFormat,
    enabledTrackTypes: EnabledTrackTypes.AUDIO_ONLY,
    isPostLiveDvr: false
  });

  const handle = await fs.open(partPath, 'w');
  let size = 0;
  let firstByteChecked = false;
  try {
    try {
      for await (const chunk of Readable.fromWeb(audioStream as unknown as NodeWebReadableStream<Uint8Array>)) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (!firstByteChecked && buf.length > 0) {
          const first = String.fromCharCode(buf[0]);
          if (first === '<' || first === '{' || first === '[') {
            throw new Error('首字节校验失败（疑似错误页/JSON 错误体）');
          }
          firstByteChecked = true;
        }
        size += buf.length;
        if (size > maxBytes) {
          throw new Error(`超出单文件上限（>${maxBytes} bytes）`);
        }
        await handle.write(buf);
        options?.onChunk?.(buf);
      }
    } catch (loopError) {
      if (sabrStreamError) {
        throw sabrStreamError instanceof Error ? sabrStreamError : new Error(String(sabrStreamError));
      }
      throw loopError;
    }
    if (sabrStreamError) {
      throw sabrStreamError instanceof Error ? sabrStreamError : new Error(String(sabrStreamError));
    }
    if (size === 0) {
      throw new Error('YouTube SABR 未返回任何音频字节');
    }
    completedCleanly = true;
    return size;
  } finally {
    clearTimeout(timeoutHandle);
    if (!completedCleanly) {
      await sabr.abort().catch(() => undefined);
    }
    await handle.close().catch(() => undefined);
  }
}

function wrapPinnedCachedStream(
  cacheKey: string,
  cached: NonNullable<ReturnType<typeof openCachedAudio>>
): RemoteAudioStream {
  pinSong(cacheKey);
  let released = false;
  const release = () => {
    if (!released) {
      released = true;
      unpinSong(cacheKey);
    }
  };
  cached.body.once('close', release);
  cached.body.once('error', release);
  return {
    status: cached.status,
    headers: cached.headers,
    body: cached.body,
    abort: () => {
      release();
      cached.body.destroy();
    }
  };
}

async function openProgressiveCachedStream(
  dbPath: string,
  cacheKey: string,
  rangeHeader: string | undefined,
  contentLength: number,
  contentType: string,
  writer: (partPath: string, maxBytes: number, onChunk: (chunk: Buffer) => void) => Promise<number>,
  onFailureInvalidate?: () => void
): Promise<RemoteAudioStream> {
  const hitAfterResolve = openCachedAudio(dbPath, cacheKey, rangeHeader);
  if (hitAfterResolve) {
    return wrapPinnedCachedStream(cacheKey, hitAfterResolve);
  }

  const concurrentActive = activeProgressiveDownloads.get(cacheKey);
  if (concurrentActive) {
    try {
      await concurrentActive.waitForFirstChunk();
    } catch (error) {
      const cachedConcurrent = openCachedAudio(dbPath, cacheKey, rangeHeader);
      if (cachedConcurrent) {
        return wrapPinnedCachedStream(cacheKey, cachedConcurrent);
      }
      throw error;
    }
    const cachedConcurrent = openCachedAudio(dbPath, cacheKey, rangeHeader);
    if (cachedConcurrent) {
      return wrapPinnedCachedStream(cacheKey, cachedConcurrent);
    }
    return concurrentActive.createRangeStream(rangeHeader);
  }

  const buffer = new ProgressiveAudioBuffer(contentLength, contentType);
  activeProgressiveDownloads.set(cacheKey, buffer);
  let fetchFailure: unknown = null;

  void ensureCachedAudioWithFetcher(dbPath, cacheKey, async () => ({
    contentType,
    writeToPart: async (partPath, maxBytes) => {
      try {
        const written = await writer(partPath, maxBytes, (buf) => buffer.append(buf));
        buffer.finish();
        return written;
      } catch (error) {
        fetchFailure = error;
        buffer.fail(error);
        onFailureInvalidate?.();
        throw error;
      }
    }
  })).finally(() => {
    buffer.finish();
    if (activeProgressiveDownloads.get(cacheKey) === buffer) {
      activeProgressiveDownloads.delete(cacheKey);
    }
  });

  try {
    await buffer.waitForFirstChunk();
  } catch (error) {
    const cachedAfterFail = openCachedAudio(dbPath, cacheKey, rangeHeader);
    if (cachedAfterFail) {
      return wrapPinnedCachedStream(cacheKey, cachedAfterFail);
    }
    throw fetchFailure ?? error;
  }

  const cachedImmediate = openCachedAudio(dbPath, cacheKey, rangeHeader);
  if (cachedImmediate) {
    return wrapPinnedCachedStream(cacheKey, cachedImmediate);
  }
  return buffer.createRangeStream(rangeHeader);
}

/**
 * 打开 YouTube 外链曲目的音频流（`/api/audio-file` 消费，ADR-0077）。
 */
export async function openYoutubeAudioStream(
  dbPath: string,
  songId: string,
  videoId: string,
  rangeHeader?: string
): Promise<RemoteAudioStream> {
  const cacheKey = youtubeAudioCacheKey(songId, videoId);

  // 1) 播放缓存命中 → 本地文件 Range 流式 + pin 保护
  const hit = openCachedAudio(dbPath, cacheKey, rangeHeader);
  if (hit) {
    return wrapPinnedCachedStream(cacheKey, hit);
  }

  // 2) 同曲正在渐进拉流中 → 直接复用在途缓冲（支持并发 Range 与边下边拖）
  const activeExisting = activeProgressiveDownloads.get(cacheKey);
  if (activeExisting) {
    try {
      await activeExisting.waitForFirstChunk();
    } catch (error) {
      const cachedAfterWait = openCachedAudio(dbPath, cacheKey, rangeHeader);
      if (cachedAfterWait) {
        return wrapPinnedCachedStream(cacheKey, cachedAfterWait);
      }
      throw mapYoutubePlaybackError(error);
    }
    const cachedAfterWait = openCachedAudio(dbPath, cacheKey, rangeHeader);
    if (cachedAfterWait) {
      return wrapPinnedCachedStream(cacheKey, cachedAfterWait);
    }
    return activeExisting.createRangeStream(rangeHeader);
  }

  // 3) 未命中 → 优先尝试 YTMUSIC 直链（10 MiB 分片渐进边下边播），受阻时自动回退 WEB SABR
  let info = await resolveYoutubeAudioStreamInfo(videoId);

  if (info.url) {
    const canStreamDirectProgressively =
      typeof info.contentLength === 'number' &&
      info.contentLength > 0 &&
      info.contentLength <= MAX_PROGRESSIVE_BUFFER_BYTES;

    if (canStreamDirectProgressively && info.contentLength) {
      try {
        return await openProgressiveCachedStream(
          dbPath,
          cacheKey,
          rangeHeader,
          info.contentLength,
          info.contentType,
          (partPath, maxBytes, onChunk) => writeDirectChunkedToPart(info, partPath, maxBytes, { onChunk }),
          () => invalidateYoutubePlaybackCache(videoId)
        );
      } catch (directProgressiveErr) {
        console.warn(
          `[youtube] ${videoId} YTMUSIC 直链拉流失败，自动切换 WEB SABR：${
            directProgressiveErr instanceof Error ? directProgressiveErr.message : String(directProgressiveErr)
          }`
        );
        invalidateYoutubePlaybackCache(videoId);
        info = await resolveYoutubeAudioStreamInfo(videoId, { preferSabrOnly: true });
      }
    } else {
      // 超长音频（> 25 MiB）或未知总长时回退直通上游 Range + 后台分片缓存
      void ensureCachedAudioWithFetcher(dbPath, cacheKey, async () => {
        const fresh = await resolveYoutubeAudioStreamInfo(videoId);
        return {
          contentType: fresh.contentType,
          writeToPart: async (partPath, maxBytes) => {
            if (fresh.url) {
              try {
                return await writeDirectChunkedToPart(fresh, partPath, maxBytes);
              } catch (directErr) {
                if (!fresh.sabrConfig) {
                  throw directErr;
                }
              }
            }
            return writeSabrStreamToPart(fresh, partPath, maxBytes);
          }
        };
      });

      let { response, controller } = await fetchYoutubeDirectResponse(info.url, rangeHeader, info.contentLength);

      if (response.status === 403 || response.status === 404) {
        controller.abort();
        invalidateYoutubePlaybackCache(videoId);
        info = await resolveYoutubeAudioStreamInfo(videoId);
        if (info.url) {
          ({ response, controller } = await fetchYoutubeDirectResponse(info.url, rangeHeader, info.contentLength));
        }
      }

      if ((response.ok || response.status === 206) && info.url && response.body) {
        return {
          status: response.status,
          headers: pickDirectHeaders(response.headers, info.contentType),
          body: Readable.fromWeb(response.body as unknown as NodeWebReadableStream<Uint8Array>),
          abort: () => controller.abort()
        };
      }

      controller.abort();
      invalidateYoutubePlaybackCache(videoId);
      info = await resolveYoutubeAudioStreamInfo(videoId, { preferSabrOnly: true });
    }
  }

  // 4) WEB SABR 渐进边下边播（兜底及非音乐视频主路径）
  if (!info.sabrConfig) {
    throw new RemoteMediaError('youtube_unplayable', '未能获取该 YouTube 视频的可用音频流');
  }

  if (
    typeof info.contentLength === 'number' &&
    info.contentLength > 0 &&
    info.contentLength <= MAX_PROGRESSIVE_BUFFER_BYTES
  ) {
    try {
      return await openProgressiveCachedStream(
        dbPath,
        cacheKey,
        rangeHeader,
        info.contentLength,
        info.contentType,
        (partPath, maxBytes, onChunk) => writeSabrStreamToPart(info, partPath, maxBytes, { onChunk }),
        () => invalidateYoutubePlaybackCache()
      );
    } catch (sabrErr) {
      throw mapYoutubePlaybackError(sabrErr);
    }
  }

  let fetchFailure: unknown = null;
  await ensureCachedAudioWithFetcher(dbPath, cacheKey, async () => ({
    contentType: info.contentType,
    writeToPart: async (partPath, maxBytes) => {
      try {
        return await writeSabrStreamToPart(info, partPath, maxBytes);
      } catch (error) {
        fetchFailure = error;
        invalidateYoutubePlaybackCache();
        throw error;
      }
    }
  }));
  const sabrCached = openCachedAudio(dbPath, cacheKey, rangeHeader);
  if (!sabrCached) {
    invalidateYoutubePlaybackCache();
    throw fetchFailure
      ? mapYoutubePlaybackError(fetchFailure)
      : new RemoteMediaError('upstream_failed', 'YouTube SABR 音频流读取失败');
  }
  return wrapPinnedCachedStream(cacheKey, sabrCached);
}

function isGoogleAlbumCoverHost(hostname: string): boolean {
  return GOOGLE_ALBUM_COVER_HOSTS.has(hostname.toLowerCase());
}

/**
 * 规范化 Google 专辑封面 URL，将任意分辨率（或无后缀裸串）统一调整为正方形高清封面。
 */
export function normalizeGoogleAlbumCoverUrl(rawUrl: string, size = 600): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' || !isGoogleAlbumCoverHost(parsed.hostname)) {
      return rawUrl;
    }
    const stripped = parsed.toString().replace(/=(?:w\d+[^/?#]*|s\d+[^/?#]*)$/, '');
    return `${stripped}=w${size}-h${size}-l90-rj`;
  } catch {
    return rawUrl;
  }
}

function pickGoogleCoverSourceUrl(sources: unknown): string | null {
  if (!Array.isArray(sources)) {
    return null;
  }
  for (const source of sources) {
    const url = (source as { url?: unknown } | null | undefined)?.url;
    if (typeof url !== 'string' || !url.trim()) {
      continue;
    }
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' && isGoogleAlbumCoverHost(parsed.hostname)) {
        return url;
      }
    } catch {
      continue;
    }
  }
  return null;
}

/**
 * 从 YouTube `WEB /next` `engagementPanels` 提取 Music 卡片（`horizontalCardListRenderer`）内的官方方形专辑封面 URL。
 */
export function extractMusicAlbumCoverUrlFromNextPayload(payload: unknown): string | null {
  const panels = (payload as { engagementPanels?: unknown } | null | undefined)?.engagementPanels;
  if (!Array.isArray(panels)) {
    return null;
  }

  for (const panel of panels) {
    const items = (
      panel as {
        engagementPanelSectionListRenderer?: {
          content?: { structuredDescriptionContentRenderer?: { items?: unknown } };
        };
      }
    )?.engagementPanelSectionListRenderer?.content?.structuredDescriptionContentRenderer?.items;
    if (!Array.isArray(items)) {
      continue;
    }

    for (const item of items) {
      const renderer = (
        item as {
          horizontalCardListRenderer?: {
            cards?: unknown;
            header?: { richListHeaderRenderer?: { title?: { simpleText?: unknown } } };
            footerButton?: {
              buttonViewModel?: {
                iconName?: unknown;
                onTap?: { innertubeCommand?: { browseEndpoint?: { browseId?: unknown } } };
              };
            };
          };
        }
      )?.horizontalCardListRenderer;
      if (!renderer || !Array.isArray(renderer.cards)) {
        continue;
      }

      const isMusicPanel =
        renderer.footerButton?.buttonViewModel?.iconName === 'MUSIC' ||
        renderer.footerButton?.buttonViewModel?.onTap?.innertubeCommand?.browseEndpoint?.browseId ===
          'UC-9-kyTW8ZkZNDHQJ6FgpwQ' ||
        renderer.header?.richListHeaderRenderer?.title?.simpleText === 'Music';
      if (!isMusicPanel) {
        continue;
      }

      let fallbackUrl: string | null = null;
      for (const card of renderer.cards) {
        const vm = (
          card as {
            videoAttributeViewModel?: { imageStyle?: unknown; image?: { sources?: unknown } };
          }
        )?.videoAttributeViewModel;
        const candidateUrl = pickGoogleCoverSourceUrl(vm?.image?.sources);
        if (!candidateUrl) {
          continue;
        }
        if (vm?.imageStyle === 'VIDEO_ATTRIBUTE_IMAGE_STYLE_SQUARE') {
          return candidateUrl;
        }
        fallbackUrl ??= candidateUrl;
      }
      if (fallbackUrl) {
        return fallbackUrl;
      }
    }
  }

  return null;
}

/**
 * 从 YouTube Music `basic_info.thumbnail` 列表中选出分辨率最高的 Google 正方形专辑封面。
 */
export function extractSquareYoutubeThumbnailUrl(
  thumbnails: ReadonlyArray<{ url?: string; width?: number; height?: number }> | undefined
): string | null {
  if (!Array.isArray(thumbnails)) {
    return null;
  }

  const squareHits: Array<{ url: string; width: number }> = [];
  for (const item of thumbnails) {
    if (
      typeof item?.url !== 'string' ||
      typeof item.width !== 'number' ||
      typeof item.height !== 'number' ||
      item.width <= 0 ||
      item.height <= 0 ||
      item.width !== item.height
    ) {
      continue;
    }
    try {
      const parsed = new URL(item.url);
      if (parsed.protocol === 'https:' && isGoogleAlbumCoverHost(parsed.hostname)) {
        squareHits.push({ url: item.url, width: item.width });
      }
    } catch {
      continue;
    }
  }

  squareHits.sort((left, right) => right.width - left.width);
  return squareHits[0]?.url ?? null;
}

/**
 * 组装 YouTube 封面候选 URL（优先 600×600 官方方形专辑封面，回退 16:9 视频缩略图）。
 */
export function buildYoutubeCoverCandidates(videoId: string, albumCoverRawUrl: string | null): string[] {
  const candidates: string[] = [];
  const pushUnique = (url: string) => {
    if (url && !candidates.includes(url)) {
      candidates.push(url);
    }
  };

  if (albumCoverRawUrl) {
    try {
      const parsed = new URL(albumCoverRawUrl);
      if (parsed.protocol === 'https:') {
        pushUnique(normalizeGoogleAlbumCoverUrl(albumCoverRawUrl, 600));
        pushUnique(albumCoverRawUrl);
      }
    } catch {
      // 忽略无效远程 URL，回落视频缩略图
    }
  }

  pushUnique(`https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`);
  pushUnique(`https://i.ytimg.com/vi/${videoId}/sddefault.jpg`);
  pushUnique(`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`);
  return candidates;
}

async function resolveYoutubeAlbumCoverUrl(videoId: string): Promise<string | null> {
  try {
    return await Promise.race([
      (async () => {
        const yt = await getMetadataInnertube();
        const nextRes = await yt.actions.execute('/next', { videoId, client: 'WEB', parse: false });
        const fromMusicCard = extractMusicAlbumCoverUrlFromNextPayload(nextRes?.data);
        if (fromMusicCard) {
          return fromMusicCard;
        }
        const basicInfo = await yt.getBasicInfo(videoId, { client: 'YTMUSIC' });
        return extractSquareYoutubeThumbnailUrl(basicInfo?.basic_info?.thumbnail);
      })(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), COVER_META_TIMEOUT_MS))
    ]);
  } catch (error) {
    console.warn(
      `[youtube] 解析 ${videoId} 专辑封面失败，回退视频缩略图：${
        error instanceof Error ? error.message : String(error)
      }`
    );
    return null;
  }
}

/**
 * 拉取并缓存 YouTube 封面（优先官方 600×600 方形专辑封面，回退 maxresdefault / sddefault / hqdefault）。
 */
export async function openYoutubeThumbnailStream(dbPath: string, videoId: string): Promise<RemoteCoverStream | null> {
  const cacheRef = `yt-album-cover:${videoId}`;
  const existing = getCachedCover(dbPath, cacheRef);
  if (existing) {
    const size = statSync(existing.file).size;
    const body = createReadStream(existing.file);
    return {
      contentType: existing.contentType,
      contentLength: size,
      body,
      abort: () => body.destroy()
    };
  }

  const flightKey = `${dbPath}::${videoId}`;
  let task = inflightYoutubeCovers.get(flightKey);
  if (!task) {
    task = (async () => {
      try {
        const albumCoverUrl = await resolveYoutubeAlbumCoverUrl(videoId);
        const candidates = buildYoutubeCoverCandidates(videoId, albumCoverUrl);
        for (const url of candidates) {
          const cached = await ensureCachedCover(dbPath, cacheRef, url, youtubeFetch);
          if (cached) {
            return cached;
          }
        }
        return null;
      } finally {
        inflightYoutubeCovers.delete(flightKey);
      }
    })();
    inflightYoutubeCovers.set(flightKey, task);
  }

  const cached = await task;
  if (!cached) {
    return null;
  }
  const size = statSync(cached.file).size;
  const body = createReadStream(cached.file);
  return {
    contentType: cached.contentType,
    contentLength: size,
    body,
    abort: () => body.destroy()
  };
}

export { MAX_CACHE_AUDIO_BYTES };
