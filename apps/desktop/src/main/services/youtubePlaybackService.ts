/**
 * YouTube 外链音源取流与缩略图服务（ADR-0077）。
 *
 * 技术选型：MIT 上游三件套 `youtubei.js` + `bgutils-js` + `googlevideo`，配合
 * `youtubeSandbox.ts`（Electron 隐藏沙箱窗口）生成 BotGuard PO Token 与执行播放器解密，
 * 零外部 `yt-dlp` / Deno 依赖，复用 `remoteAudioCacheService` 2 GB LRU 播放缓存。
 */

import fs from 'node:fs/promises';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';

import { youtubeAudioCacheKey } from '@okashi/core';
import { Constants, Innertube, YTNodes } from 'youtubei.js';
import { SabrStream } from 'googlevideo/sabr-stream';
import { EnabledTrackTypes, buildSabrFormat } from 'googlevideo/utils';

import { ensureCachedAudioWithFetcher, openCachedAudio, pinSong, unpinSong } from './remoteAudioCacheService.js';
import { RemoteMediaError } from './remoteMediaError.js';
import type { RemoteAudioStream } from './remotePlaybackService.js';
import {
  INNERTUBE_TIMEOUT_MS,
  getInnertube,
  invalidateBotGuardCache,
  mintPoTokenForBinding
} from './youtube/botguard.js';
import {
  base64ToUint8Array,
  mapYoutubePlaybackError,
  pickBestYoutubeAudioFormat,
  youtubeFetch
} from './youtube/net.js';
import { ProgressiveAudioBuffer } from './youtube/progressiveBuffer.js';

export {
  mapYoutubePlaybackError,
  pickBestYoutubeAudioFormat,
  youtubeFetch,
  type YoutubeFormatLike
} from './youtube/net.js';
export { ProgressiveAudioBuffer } from './youtube/progressiveBuffer.js';
export {
  buildYoutubeCoverCandidates,
  extractMusicAlbumCoverUrlFromNextPayload,
  extractSquareYoutubeThumbnailUrl,
  normalizeGoogleAlbumCoverUrl,
  openYoutubeThumbnailStream
} from './youtube/coverService.js';

const UPSTREAM_HEADER_TIMEOUT_MS = 15_000;
const RESOLVED_STREAM_TTL_MS = 10 * 60 * 1000;
const DIRECT_RANGE_CHUNK_BYTES = 10 * 1024 * 1024;
const MAX_CACHE_AUDIO_BYTES = 80 * 1024 * 1024;
const MAX_PROGRESSIVE_BUFFER_BYTES = 25 * 1024 * 1024;
const SABR_STREAM_TIMEOUT_MS = 60_000;
const MAX_PO_TOKEN_REFRESHES = 5;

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

const resolvedCache = new Map<string, CachedResolvedAudio>();
const resolvedInflight = new Map<string, Promise<CachedResolvedAudio>>();
const activeProgressiveDownloads = new Map<string, ProgressiveAudioBuffer>();

export function invalidateYoutubePlaybackCache(videoId?: string): void {
  if (videoId) {
    resolvedCache.delete(videoId);
  } else {
    resolvedCache.clear();
  }
  invalidateBotGuardCache(videoId);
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

export { MAX_CACHE_AUDIO_BYTES };
