/**
 * 多平台 `.suta` 外链音源运行时播放、封面与缓存调度器（ADR-0080）。
 *
 * - 严格跟随当前 `externalAudioPreference`（网易云优先 / YouTube 优先），不因另一平台有缓存而跳过首选平台；
 * - 依次尝试首选平台全部有效候选 ID，全失败时自动回退至另一已声明平台；
 * - 网易云单曲取源共用 `remotePlaybackService` 的单例（`MetingClient` / `GdstudioClient` / `SessionSourceProvider`），
 *   经 `resolveNeteaseExternalPlaybackUrl` 解析，不走酷我跨平台换源；
 * - 播放缓存键按 `externalAudioCacheKey(songId, platform, trackId)` 隔离，复用 `remoteAudioCacheService` 2 GB LRU。
 */

import { createReadStream, statSync } from 'node:fs';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';

import { externalAudioCacheKey, type ExternalAudioPlatform, type ExternalAudioSourceRef } from '@okashi/core';
import {
  createNeteaseSessionClient,
  resolveCoverUrl,
  resolveNeteaseExternalPlaybackUrl,
  type NeteaseSessionClient,
  type RemoteTrack
} from '@okashi/music-import';

import {
  ensureCachedAudio,
  ensureCachedCover,
  getCachedAudio,
  openCachedAudio,
  pinSong,
  unpinSong
} from './remoteAudioCacheService.js';
import { RemoteMediaError } from './remoteMediaError.js';
import type { RemoteAudioStream, RemoteCoverStream } from './remotePlaybackService.js';
import { readOnlineServicesSettings } from './workspaceConfig.js';
import { openYoutubeAudioStream, openYoutubeThumbnailStream } from './youtubePlaybackService.js';

const PLAYBACK_URL_TTL_MS = 10 * 60 * 1000;
const TRACK_DETAIL_TTL_MS = 30 * 60 * 1000;
const UPSTREAM_HEADER_TIMEOUT_MS = 15_000;

interface CachedUrl {
  url: string;
  at: number;
}

interface CachedTrackDetail {
  durationMs: number | null;
  picId: string | null;
  at: number;
}

const neteaseExternalUrlCache = new Map<string, CachedUrl>();
const neteaseExternalInflight = new Map<string, Promise<CachedUrl>>();
const neteaseTrackDetailCache = new Map<string, CachedTrackDetail>();
const neteaseTrackDetailInflight = new Map<string, Promise<CachedTrackDetail>>();
const neteaseCoverUrlCache = new Map<string, CachedUrl>();

let detailClientSingleton: NeteaseSessionClient | null = null;
function getDetailClient(): NeteaseSessionClient {
  if (!detailClientSingleton) {
    detailClientSingleton = createNeteaseSessionClient();
  }
  return detailClientSingleton;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 网易云会话变化（登录 / 退出 / 失效）时清空外链网易云直链 TTL 缓存。 */
export function invalidateExternalNeteaseUrls(): void {
  neteaseExternalUrlCache.clear();
}

function orderedPlatforms(preferred: ExternalAudioPlatform): [ExternalAudioPlatform, ExternalAudioPlatform] {
  return preferred === 'netease' ? ['netease', 'youtube'] : ['youtube', 'netease'];
}

async function resolveNeteaseTrackDetail(trackId: string): Promise<CachedTrackDetail> {
  const cached = neteaseTrackDetailCache.get(trackId);
  if (cached && Date.now() - cached.at < TRACK_DETAIL_TTL_MS) {
    return cached;
  }
  const inflight = neteaseTrackDetailInflight.get(trackId);
  if (inflight) {
    return inflight;
  }

  const task = (async (): Promise<CachedTrackDetail> => {
    try {
      const tracks: RemoteTrack[] = await getDetailClient().songDetails([trackId]);
      const track = tracks[0];
      const entry: CachedTrackDetail = {
        durationMs: typeof track?.durationMs === 'number' && track.durationMs > 0 ? track.durationMs : null,
        picId: typeof track?.picId === 'string' && track.picId.trim() ? track.picId.trim() : null,
        at: Date.now()
      };
      neteaseTrackDetailCache.set(trackId, entry);
      return entry;
    } catch {
      return { durationMs: null, picId: null, at: Date.now() };
    } finally {
      neteaseTrackDetailInflight.delete(trackId);
    }
  })();

  neteaseTrackDetailInflight.set(trackId, task);
  return task;
}

export interface NeteaseCoverResolveDeps {
  getTrackDetail?: (trackId: string) => Promise<{ picId: string | null }>;
  resolvePicUrl?: (picId: string) => Promise<string | null>;
}

async function resolveDefaultNeteasePicUrl(picId: string): Promise<string | null> {
  const { getSharedMetingClient } = await import('./remotePlaybackService.js');
  return resolveCoverUrl({ provider: 'netease', picId }, getSharedMetingClient());
}

/**
 * 解析网易云外链单曲封面 CDN 地址：`v3/song/detail` 返回的是数字 `picId`，
 * 必须经 `resolveCoverUrl` 转成真实图片 URL 后才能缓存或拉取（ADR-0080）。
 */
export async function resolveNeteaseCoverUrl(trackId: string, deps?: NeteaseCoverResolveDeps): Promise<string | null> {
  if (!deps?.getTrackDetail && !deps?.resolvePicUrl) {
    const cached = neteaseCoverUrlCache.get(trackId);
    if (cached && Date.now() - cached.at < TRACK_DETAIL_TTL_MS) {
      return cached.url;
    }
  }
  const detail = deps?.getTrackDetail ? await deps.getTrackDetail(trackId) : await resolveNeteaseTrackDetail(trackId);
  if (!detail.picId) {
    return null;
  }
  const url = deps?.resolvePicUrl
    ? await deps.resolvePicUrl(detail.picId)
    : await resolveDefaultNeteasePicUrl(detail.picId);
  if (!url || !url.trim()) {
    return null;
  }
  const normalized = url.trim();
  if (!deps?.getTrackDetail && !deps?.resolvePicUrl) {
    neteaseCoverUrlCache.set(trackId, { url: normalized, at: Date.now() });
  }
  return normalized;
}

async function resolveNeteaseExternalUrlCached(trackId: string): Promise<CachedUrl> {
  const cached = neteaseExternalUrlCache.get(trackId);
  if (cached && Date.now() - cached.at < PLAYBACK_URL_TTL_MS) {
    return cached;
  }

  const inflight = neteaseExternalInflight.get(trackId);
  if (inflight) {
    return inflight;
  }

  const task = (async (): Promise<CachedUrl> => {
    try {
      const [{ getSharedGdstudioClient, getSharedMetingClient, getSharedSessionSourceProvider }, detail] =
        await Promise.all([import('./remotePlaybackService.js'), resolveNeteaseTrackDetail(trackId)]);
      const resolved = await resolveNeteaseExternalPlaybackUrl(
        trackId,
        getSharedMetingClient(),
        getSharedGdstudioClient(),
        getSharedSessionSourceProvider(),
        { durationMs: detail.durationMs }
      );
      const entry: CachedUrl = { url: resolved.url, at: Date.now() };
      neteaseExternalUrlCache.set(trackId, entry);
      return entry;
    } finally {
      neteaseExternalInflight.delete(trackId);
    }
  })();

  neteaseExternalInflight.set(trackId, task);
  return task;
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

async function openNeteaseExternalCandidateStream(
  dbPath: string,
  songId: string,
  trackId: string,
  rangeHeader?: string
): Promise<RemoteAudioStream> {
  const cacheKey = externalAudioCacheKey(songId, 'netease', trackId);
  const cached = openCachedAudio(dbPath, cacheKey, rangeHeader);
  if (cached) {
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

  let entry: CachedUrl;
  try {
    entry = await resolveNeteaseExternalUrlCached(trackId);
  } catch (error) {
    neteaseExternalUrlCache.delete(trackId);
    throw new RemoteMediaError('resolve_failed', `网易云播放直链解析失败：${messageOf(error)}`);
  }

  void ensureCachedAudio(dbPath, cacheKey, async () => (await resolveNeteaseExternalUrlCached(trackId)).url);

  let { response, controller } = await fetchUpstream(entry.url, rangeHeader);
  if (response.status === 403 || response.status === 404) {
    controller.abort();
    neteaseExternalUrlCache.delete(trackId);
    try {
      entry = await resolveNeteaseExternalUrlCached(trackId);
    } catch (error) {
      throw new RemoteMediaError('resolve_failed', `网易云播放直链重解析失败：${messageOf(error)}`);
    }
    ({ response, controller } = await fetchUpstream(entry.url, rangeHeader));
  }

  if (response.status >= 400) {
    const status = response.status;
    controller.abort();
    throw new RemoteMediaError('upstream_failed', `网易云上游拒绝播放（HTTP ${status}）`);
  }

  return {
    status: response.status,
    headers: pickAudioHeaders(response.headers),
    body: toNodeStream(response.body),
    abort: () => controller.abort()
  };
}

export interface ExternalAudioStreamDeps {
  getPreference?: () => Promise<ExternalAudioPlatform>;
  openNetease?: (dbPath: string, songId: string, trackId: string, rangeHeader?: string) => Promise<RemoteAudioStream>;
  openYoutube?: (dbPath: string, songId: string, videoId: string, rangeHeader?: string) => Promise<RemoteAudioStream>;
}

export interface ExternalCoverStreamDeps extends NeteaseCoverResolveDeps {
  getPreference?: () => Promise<ExternalAudioPlatform>;
  openYoutubeThumbnail?: (dbPath: string, videoId: string) => Promise<RemoteCoverStream | null>;
  loadCoverFromUrl?: (dbPath: string, imageUrl: string) => Promise<RemoteCoverStream | null>;
}

async function defaultLoadCoverFromUrl(dbPath: string, imageUrl: string): Promise<RemoteCoverStream | null> {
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
    controller.abort();
    return null;
  }
  const contentLength = response.headers.get('content-length');
  return {
    contentType: response.headers.get('content-type') ?? 'image/jpeg',
    contentLength: contentLength ? Number(contentLength) : undefined,
    body: toNodeStream(response.body),
    abort: () => controller.abort()
  };
}

/**
 * 打开 `.suta` 外链音频流：按当前「首选外链音源」依次尝试平台内全部候选 ID，
 * 全部失败时自动回退至另一已声明平台（ADR-0080）。
 */
export async function openExternalAudioStream(
  dbPath: string,
  songId: string,
  sources: ExternalAudioSourceRef,
  rangeHeader?: string,
  deps?: ExternalAudioStreamDeps
): Promise<RemoteAudioStream> {
  const externalAudioPreference = deps?.getPreference
    ? await deps.getPreference()
    : (await readOnlineServicesSettings()).externalAudioPreference;
  const openNetease = deps?.openNetease ?? openNeteaseExternalCandidateStream;
  const openYoutube = deps?.openYoutube ?? openYoutubeAudioStream;
  const attempts: string[] = [];
  let lastError: RemoteMediaError | null = null;

  for (const platform of orderedPlatforms(externalAudioPreference)) {
    const candidates = platform === 'netease' ? sources.netease : sources.youtube;
    for (const candidateId of candidates) {
      try {
        if (platform === 'netease') {
          return await openNetease(dbPath, songId, candidateId, rangeHeader);
        }
        return await openYoutube(dbPath, songId, candidateId, rangeHeader);
      } catch (error) {
        const mapped =
          error instanceof RemoteMediaError ? error : new RemoteMediaError('upstream_failed', messageOf(error));
        lastError = mapped;
        attempts.push(`${platform === 'netease' ? '网易云' : 'YouTube'}(${candidateId})：${mapped.message}`);
      }
    }
  }

  if (attempts.length === 1 && lastError) {
    throw lastError;
  }
  throw new RemoteMediaError(
    lastError?.code ?? 'resolve_failed',
    attempts.length > 0 ? `外链音源全部尝试失败（${attempts.join('；')}）` : '未找到可用的外链音源'
  );
}

/**
 * 打开 `.suta` 外链封面流：按当前首选平台及其候选顺序尝试，失败回退另一平台；
 * 全部失败返回 `null`（交由 handler 走目录级 cover.* 回退或 404）。
 */
export async function openExternalCoverStream(
  dbPath: string,
  sources: ExternalAudioSourceRef,
  deps?: ExternalCoverStreamDeps
): Promise<RemoteCoverStream | null> {
  const externalAudioPreference = deps?.getPreference
    ? await deps.getPreference()
    : (await readOnlineServicesSettings()).externalAudioPreference;
  const openYoutubeThumbnail = deps?.openYoutubeThumbnail ?? openYoutubeThumbnailStream;
  const loadCoverFromUrl = deps?.loadCoverFromUrl ?? defaultLoadCoverFromUrl;

  for (const platform of orderedPlatforms(externalAudioPreference)) {
    const candidates = platform === 'netease' ? sources.netease : sources.youtube;
    for (const candidateId of candidates) {
      try {
        if (platform === 'youtube') {
          const stream = await openYoutubeThumbnail(dbPath, candidateId);
          if (stream) {
            return stream;
          }
          continue;
        }

        const imageUrl = await resolveNeteaseCoverUrl(candidateId, deps);
        if (!imageUrl) {
          continue;
        }
        const stream = await loadCoverFromUrl(dbPath, imageUrl);
        if (stream) {
          return stream;
        }
      } catch {
        continue;
      }
    }
  }

  return null;
}

/**
 * Anki 制卡切片：按当前首选平台及候选顺序查找本地已缓存的外链音频文件；未命中返回 `null`。
 */
export async function resolveCachedExternalAudioPath(
  dbPath: string,
  songId: string,
  sources: ExternalAudioSourceRef
): Promise<string | null> {
  const { externalAudioPreference } = await readOnlineServicesSettings();
  for (const platform of orderedPlatforms(externalAudioPreference)) {
    const candidates = platform === 'netease' ? sources.netease : sources.youtube;
    for (const candidateId of candidates) {
      const hit = getCachedAudio(dbPath, externalAudioCacheKey(songId, platform, candidateId));
      if (hit) {
        return hit.file;
      }
    }
  }
  return null;
}
