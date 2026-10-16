/**
 * 在线播放与远程封面的**运行时解析 + 本地代理数据源**（ADR-0042）。
 *
 * 纪律（决策 5/6）：
 * - 播放直链**不持久化**：进程内 TTL 缓存 + 同曲单飞去重；上游失效（403/404）失效缓存并重解析一次；
 * - 解析经 `@okashi/music-import`（provider 唯一实现），本模块**不 import `@meting/core`**；
 * - 播放本身**不落盘**（音频缓存在批 2 的独立后台任务里，与本模块解耦）；
 * - 失败显式：`RemoteMediaError` 带 HTTP 语义（404 = 曲目不存在；502 = 解析/上游失败），不静默空转。
 */

import { createReadStream, statSync } from 'node:fs';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';

import { isRemoteSongId } from '@okashi/core';
import {
  SUPPORTED_PLATFORMS,
  createGdstudioClient,
  createMetingClient,
  createMetingSessionSource,
  resolveCoverUrl,
  resolvePlaybackUrl,
  type GdstudioClient,
  type ImportPlatformId,
  type MetingClient,
  type SessionSourceProvider,
  type SourceChannel
} from '@okashi/music-import';
import type { RemoteTrackRecord } from '@okashi/indexer';

import {
  ensureCachedAudio,
  ensureCachedCover,
  openCachedAudio,
  pinSong,
  unpinSong
} from './remoteAudioCacheService.js';
import * as neteaseSessionService from './neteaseSessionService.js';
import { getRemotePlaylistCoverUrl, getRemoteTrackRecord } from './remoteLibraryService.js';

/** 播放直链解析结果的进程内缓存时长。 */
export const PLAYBACK_URL_TTL_MS = 10 * 60 * 1000;
/** 封面图片 URL 的进程内缓存时长。 */
export const COVER_URL_TTL_MS = 30 * 60 * 1000;
/** 上游「响应头到达」超时（body 阶段不设总超时：长音频会一直流）。 */
const UPSTREAM_HEADER_TIMEOUT_MS = 15_000;

export type RemoteMediaErrorCode = 'unknown_track' | 'resolve_failed' | 'upstream_failed';

export class RemoteMediaError extends Error {
  readonly code: RemoteMediaErrorCode;
  readonly httpStatus: number;

  constructor(code: RemoteMediaErrorCode, message: string) {
    super(message);
    this.name = 'RemoteMediaError';
    this.code = code;
    this.httpStatus = code === 'unknown_track' ? 404 : 502;
  }
}

export interface RemoteAudioStream {
  /** 上游状态：200（全量）或 206（Range）。 */
  status: number;
  headers: Record<string, string>;
  body: Readable;
  abort: () => void;
}

export interface RemoteCoverStream {
  contentType: string;
  contentLength?: number;
  body: Readable;
  abort: () => void;
}

interface CachedUrl {
  url: string;
  at: number;
}

/**
 * 客户端单例：MetingClient 内部**串行**（共享可变状态，见 meting.ts 的 `SerialGate` 说明），
 * 多实例等于没有串行约束。250ms 最小间隔已按 ADR-0043 决策 4.2 移除。
 *
 * ADR-0045：注入会话 cookie 提供者 —— 登录态存在时 netease 请求自动带上（合并语义见 meting.ts）。
 */
let clientSingleton: MetingClient | null = null;
function getClient(): MetingClient {
  if (!clientSingleton) {
    clientSingleton = createMetingClient({ getCookie: () => neteaseSessionService.getCookie() });
  }
  return clientSingleton;
}

/**
 * gdstudio 通道单例（ADR-0043 决策 2.2）。
 *
 * ⚠️ 播放期**必须**有它：导入期靠该通道拿到的完整音源，若播放期不认`source_channel`
 * 就会退回网易云直链 = 30 秒试听片段（表现为「导入显示成功、播放 30 秒即断」）。
 */
let gdstudioSingleton: GdstudioClient | null = null;
function getGdstudio(): GdstudioClient {
  if (!gdstudioSingleton) {
    gdstudioSingleton = createGdstudioClient();
  }
  return gdstudioSingleton;
}

/**
 * 登录态取源段单例（ADR-0045）：cookie 注入的 meting 客户端 + 完整性闸门 +
 * 失效上报（401/-201 时标记会话需重新登录）。
 */
let sessionSourceSingleton: SessionSourceProvider | null = null;
function getSessionSource(): SessionSourceProvider {
  if (!sessionSourceSingleton) {
    sessionSourceSingleton = createMetingSessionSource({
      client: getClient(),
      getCookie: () => neteaseSessionService.getCookie(),
      onSessionInvalid: (detail) => neteaseSessionService.markSessionStale(detail)
    });
  }
  return sessionSourceSingleton;
}

/** 把库的 `source_channel` 文本收敛成受控枚举（未知值 / 旧库null → `null` = 走平台通道）。 */
function asSourceChannel(value: string | null | undefined): SourceChannel | null {
  return value === 'gdstudio' || value === 'platform' || value === 'netease-session' ? value : null;
}

const playbackUrlCache = new Map<string, CachedUrl>();
const playbackInflight = new Map<string, Promise<CachedUrl>>();
const coverUrlCache = new Map<string, CachedUrl>();

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function asPlatform(value: string): ImportPlatformId | null {
  return (SUPPORTED_PLATFORMS as readonly string[]).includes(value) ? (value as ImportPlatformId) : null;
}

/** 失效某曲目的播放直链缓存（上游 403/404 时调用；导出供测试与排查）。 */
export function invalidatePlaybackUrl(songId: string): void {
  playbackUrlCache.delete(songId);
}

/**
 * 清空全部播放直链缓存（**会话变化时**由组合根调用：ADR-0045 —— 登录 / 退出 / 失效后，
 * 旧会话下解析出的 URL 不应继续被复用；在途解析会自然完成，下一次请求走新会话重解析）。
 */
export function invalidatePlaybackUrls(): void {
  playbackUrlCache.clear();
}

async function resolvePlaybackCached(songId: string, record: RemoteTrackRecord): Promise<CachedUrl> {
  const cached = playbackUrlCache.get(songId);
  if (cached && Date.now() - cached.at < PLAYBACK_URL_TTL_MS) {
    return cached;
  }

  const inflight = playbackInflight.get(songId);
  if (inflight) {
    return inflight;
  }

  const promise = (async (): Promise<CachedUrl> => {
    try {
      const provider = asPlatform(record.provider);
      if (!provider) {
        throw new Error(`未知平台：${record.provider}`);
      }
      const resolved = await resolvePlaybackUrl(
        {
          provider,
          externalId: record.externalId,
          title: record.title,
          artists: record.artists,
          // 完整性判定用（ADR-0045）：0 / 缺失按未知处理（判定函数自行兜底）。
          durationMs: record.durationMs > 0 ? record.durationMs : null,
          sourceProvider: record.sourceProvider ? asPlatform(record.sourceProvider) : null,
          sourceId: record.sourceId,
          // ADR-0043：播放期必须沿用导入期的解析通道，否则会退回 30 秒试听片段。
          channel: asSourceChannel(record.sourceChannel),
          playable: record.playable
        },
        getClient(),
        getGdstudio(),
        getSessionSource()
      );
      const entry: CachedUrl = { url: resolved.url, at: Date.now() };
      playbackUrlCache.set(songId, entry);
      return entry;
    } finally {
      playbackInflight.delete(songId);
    }
  })();

  playbackInflight.set(songId, promise);
  return promise;
}

async function fetchUpstream(
  url: string,
  rangeHeader?: string
): Promise<{ response: Response; controller: AbortController }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_HEADER_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: rangeHeader ? { Range: rangeHeader } : undefined,
      signal: controller.signal,
      redirect: 'follow'
    });
    return { response, controller };
  } catch (error) {
    throw new RemoteMediaError('upstream_failed', `上游请求失败：${messageOf(error)}`);
  } finally {
    clearTimeout(timer);
  }
}

function pickAudioHeaders(headers: Headers): Record<string, string> {
  const out: Record<string, string> = { 'Accept-Ranges': 'bytes' };
  const contentType = headers.get('content-type');
  out['Content-Type'] = contentType && contentType.startsWith('audio/') ? contentType : 'application/octet-stream';
  const contentLength = headers.get('content-length');
  if (contentLength) {
    out['Content-Length'] = contentLength;
  }
  const contentRange = headers.get('content-range');
  if (contentRange) {
    out['Content-Range'] = contentRange;
  }
  return out;
}

function toNodeStream(body: ReadableStream<Uint8Array> | null): Readable {
  if (!body) {
    throw new RemoteMediaError('upstream_failed', '上游响应没有字节流');
  }
  return Readable.fromWeb(body as unknown as NodeWebReadableStream<Uint8Array>);
}

/**
 * 打开远程音频流（`/api/remote-audio` 的数据源）：
 * **缓存命中 → 本地文件 Range 流式（pin 保护在播资源）**；未命中 → 解析直链（TTL 缓存 + 单飞）
 * → 带 Range 直通上游，并**后台入队缓存**（独立抓取，不阻塞本次流）；
 * 上游 403/404 → 失效并重解析一次。
 */
export async function openRemoteAudioStream(
  dbPath: string,
  songId: string,
  rangeHeader?: string
): Promise<RemoteAudioStream> {
  if (!isRemoteSongId(songId)) {
    throw new RemoteMediaError('unknown_track', `不是远程曲目：${songId}`);
  }
  const record = getRemoteTrackRecord(dbPath, songId);
  if (!record) {
    throw new RemoteMediaError('unknown_track', `远程曲目不存在：${songId}`);
  }

  // 1) 缓存优先（ADR-0042 决策 6）：命中即从本地文件流式；pin 直到流结束。
  const cached = openCachedAudio(dbPath, songId, rangeHeader);
  if (cached) {
    pinSong(songId);
    let released = false;
    const release = () => {
      if (!released) {
        released = true;
        unpinSong(songId);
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

  let entry: CachedUrl;
  try {
    entry = await resolvePlaybackCached(songId, record);
  } catch (error) {
    invalidatePlaybackUrl(songId);
    throw new RemoteMediaError('resolve_failed', `播放直链解析失败：${messageOf(error)}`);
  }

  // 播放开始 → 后台缓存（fire-and-forget；失败只记日志，不影响本次播放）。
  void ensureCachedAudio(dbPath, songId, async () => (await resolvePlaybackCached(songId, record)).url);

  let { response, controller } = await fetchUpstream(entry.url, rangeHeader);

  if (response.status === 403 || response.status === 404) {
    // 直链失效（临时 URL 过期/被拒）：失效缓存 → 重解析一次 → 重试；再失败即显式报错。
    controller.abort();
    invalidatePlaybackUrl(songId);
    try {
      entry = await resolvePlaybackCached(songId, record);
    } catch (error) {
      throw new RemoteMediaError('resolve_failed', `播放直链重解析失败：${messageOf(error)}`);
    }
    ({ response, controller } = await fetchUpstream(entry.url, rangeHeader));
  }

  if (response.status >= 400) {
    const status = response.status;
    controller.abort();
    throw new RemoteMediaError('upstream_failed', `上游拒绝播放（HTTP ${status}）`);
  }

  return {
    status: response.status,
    headers: pickAudioHeaders(response.headers),
    body: toNodeStream(response.body),
    abort: () => controller.abort()
  };
}

/**
 * 打开远程封面流：
 * - `songId`（远程曲目）：`pic_id` 运行时解析（TTL 缓存）→ 代理图片字节；
 * - `playlistId`（歌单封面）：直接代理 `cover_url`（平台侧 CDN 地址）。
 * 无封面（无 pic_id / 无 cover_url / 曲目不存在）返回 `null`（handler 给 404）。
 */
export async function openRemoteCoverStream(
  dbPath: string,
  input: { songId?: string; playlistId?: number }
): Promise<RemoteCoverStream | null> {
  let imageUrl: string | null = null;

  if (input.playlistId !== undefined) {
    imageUrl = getRemotePlaylistCoverUrl(dbPath, input.playlistId);
  } else if (input.songId && isRemoteSongId(input.songId)) {
    const record = getRemoteTrackRecord(dbPath, input.songId);
    if (!record) {
      return null;
    }
    const cached = coverUrlCache.get(input.songId);
    if (cached && Date.now() - cached.at < COVER_URL_TTL_MS) {
      imageUrl = cached.url;
    } else {
      const provider = asPlatform(record.provider);
      if (!provider || !record.picId) {
        return null;
      }
      try {
        const url = await resolveCoverUrl({ provider, picId: record.picId }, getClient());
        if (!url) {
          return null;
        }
        coverUrlCache.set(input.songId, { url, at: Date.now() });
        imageUrl = url;
      } catch (error) {
        throw new RemoteMediaError('upstream_failed', `封面解析失败：${messageOf(error)}`);
      }
    }
  }

  if (!imageUrl) {
    return null;
  }

  // 封面缓存（ADR-0042 决策 6：与音频缓存分离的独立目录）：命中/下载成功即从本地文件流式；
  // 下载失败回落直通（封面失败不阻断展示，但条目级错误仍按下方 502 显式处理）。
  const cachedCover = await ensureCachedCover(dbPath, imageUrl, imageUrl);
  if (cachedCover) {
    const size = statSync(cachedCover.file).size;
    const body = createReadStream(cachedCover.file);
    return {
      contentType: cachedCover.contentType,
      contentLength: size,
      body,
      abort: () => body.destroy()
    };
  }

  const { response, controller } = await fetchUpstream(imageUrl);
  if (response.status >= 400) {
    const status = response.status;
    controller.abort();
    throw new RemoteMediaError('upstream_failed', `封面获取失败（HTTP ${status}）`);
  }

  const contentLength = response.headers.get('content-length');
  return {
    contentType: response.headers.get('content-type') ?? 'image/jpeg',
    contentLength: contentLength ? Number(contentLength) : undefined,
    body: toNodeStream(response.body),
    abort: () => controller.abort()
  };
}
