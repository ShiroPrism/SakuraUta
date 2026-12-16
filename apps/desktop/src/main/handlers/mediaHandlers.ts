import { createReadStream } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { stat } from 'node:fs/promises';
import { pipeline, type Readable } from 'node:stream';
import { isRemoteSongId, type ExternalAudioSourceRef, type SongAudioSourceKind } from '@okashi/core';
import { WebDavError, type WebDavRange } from '@okashi/indexer';
import type { SongLine } from '@shared/types/lyrics.js';
import type { LineTokensResponse, TokenDetail } from '@shared/types/tokenization.js';
import type { TokenLang } from '@shared/types/tokenize.js';
import type { AudioSource, CoverSource } from '../services/fileResolver.js';
import { RemoteMediaError } from '../services/remoteMediaError.js';
import type { RemoteAudioStream, RemoteCoverStream } from '../services/remotePlaybackService.js';
import type { VideoSource } from '../services/videoResolver.js';

const EXPECTED_STREAM_CLOSE_CODES = new Set(['ABORT_ERR', 'ERR_STREAM_PREMATURE_CLOSE', 'ECONNRESET', 'EPIPE']);
const LOCAL_MEDIA_OPEN_RANGE_CHUNK_BYTES = 2 * 1024 * 1024;
const AUDIO_ERROR_TTL_MS = 30_000;
const AUDIO_ERROR_MAX_ENTRIES = 32;
const recentAudioErrors = new Map<string, { message: string; at: number }>();

function pruneExpiredAudioErrors(now: number): void {
  for (const [key, entry] of recentAudioErrors) {
    if (now - entry.at > AUDIO_ERROR_TTL_MS) {
      recentAudioErrors.delete(key);
    }
  }
}

function recordAudioError(songId: string, message: string): void {
  const normalizedSongId = songId.trim();
  const normalizedMessage = message.trim();
  if (!normalizedSongId || !normalizedMessage) {
    return;
  }
  const now = Date.now();
  pruneExpiredAudioErrors(now);
  recentAudioErrors.delete(normalizedSongId);
  recentAudioErrors.set(normalizedSongId, { message: normalizedMessage, at: now });
  while (recentAudioErrors.size > AUDIO_ERROR_MAX_ENTRIES) {
    const oldestKey = recentAudioErrors.keys().next().value;
    if (oldestKey === undefined) {
      break;
    }
    recentAudioErrors.delete(oldestKey);
  }
}

function clearAudioError(songId: string): void {
  const normalizedSongId = songId.trim();
  if (normalizedSongId) {
    recentAudioErrors.delete(normalizedSongId);
  }
}

function getRecentAudioError(songId: string): string | null {
  const normalizedSongId = songId.trim();
  if (!normalizedSongId) {
    return null;
  }
  const now = Date.now();
  const entry = recentAudioErrors.get(normalizedSongId);
  if (!entry) {
    return null;
  }
  if (now - entry.at > AUDIO_ERROR_TTL_MS) {
    recentAudioErrors.delete(normalizedSongId);
    return null;
  }
  return entry.message;
}

export function handleAudioErrorRequest(req: IncomingMessage, res: ServerResponse): boolean {
  if (!req.url?.startsWith('/api/audio-error') || req.method !== 'GET') {
    return false;
  }
  const url = new URL(req.url, `http://${req.headers.host}`);
  const songId = url.searchParams.get('songId') || '';
  res.writeHead(200);
  res.end(JSON.stringify({ error: getRecentAudioError(songId) }));
  return true;
}

function isExpectedStreamCloseError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  const code = (error as NodeJS.ErrnoException).code;
  return error.name === 'AbortError' || (typeof code === 'string' && EXPECTED_STREAM_CLOSE_CODES.has(code));
}

export interface UpstreamStreamLike {
  body: Readable;
  abort?: () => void;
}

export function pipeUpstreamToResponse(
  upstream: UpstreamStreamLike,
  res: ServerResponse,
  status: number,
  headers: Record<string, string>,
  errorLabel: string
): void {
  const abortUpstream = () => {
    try {
      upstream.abort?.();
    } catch {
      // 忽略清理阶段的重复中止异常
    }
  };

  // 确保即使在 pipeline 拆卸之后触发 AbortError，也不会变成未捕获异常。
  upstream.body.on('error', () => undefined);

  if (res.destroyed || res.closed) {
    abortUpstream();
    upstream.body.destroy();
    return;
  }

  res.writeHead(status, headers);

  let aborted = false;
  const abortOnce = () => {
    if (aborted) {
      return;
    }
    aborted = true;
    abortUpstream();
  };

  // 客户端断开（切歌 / seek / 关面板）→ 仅在尚未写完时中止上游，避免连接泄漏。
  res.once('close', () => {
    if (!res.writableEnded) {
      abortOnce();
    }
  });

  pipeline(upstream.body, res, (error) => {
    if (error) {
      const closedByClient = aborted || res.writableEnded;
      abortOnce();
      if (!closedByClient && !isExpectedStreamCloseError(error)) {
        console.error(`${errorLabel}:`, error);
      }
    }
  });
}

interface ParsedByteRange {
  start: number;
  end: number;
}

/**
 * 解析 HTTP `Range: bytes=...` 请求头。
 *
 * 对开放式范围（如浏览器媒体元素常用的 `bytes=0-`）按 `maxOpenEndedChunkBytes`
 * 切分响应块，避免单次大文件流长期占用本地 HTTP/1.1 连接池。
 */
function parseByteRange(
  rangeHeader: string,
  totalSize: number,
  maxOpenEndedChunkBytes?: number
): ParsedByteRange | null {
  if (!Number.isFinite(totalSize) || totalSize <= 0) {
    return null;
  }
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
  if (!match || (!match[1] && !match[2])) {
    return null;
  }

  let start: number;
  let end: number;
  if (!match[1]) {
    const suffixLength = Number(match[2]);
    if (!Number.isFinite(suffixLength) || suffixLength <= 0) {
      return null;
    }
    start = Math.max(0, totalSize - suffixLength);
    end = totalSize - 1;
  } else {
    start = Number(match[1]);
    if (!Number.isFinite(start) || start < 0 || start >= totalSize) {
      return null;
    }
    if (match[2]) {
      const requestedEnd = Number(match[2]);
      if (!Number.isFinite(requestedEnd)) {
        return null;
      }
      end = Math.min(requestedEnd, totalSize - 1);
    } else if (maxOpenEndedChunkBytes !== undefined && maxOpenEndedChunkBytes > 0) {
      end = Math.min(start + maxOpenEndedChunkBytes - 1, totalSize - 1);
    } else {
      end = totalSize - 1;
    }
  }

  if (start > end) {
    return null;
  }
  return { start, end };
}

function pipeLocalFileToResponse(
  filePath: string,
  res: ServerResponse,
  status: number,
  headers: Record<string, string>,
  errorLabel: string,
  range?: ParsedByteRange
): void {
  if (res.destroyed || res.closed) {
    return;
  }
  const stream = range
    ? createReadStream(filePath, { start: range.start, end: range.end })
    : createReadStream(filePath);
  pipeUpstreamToResponse(
    {
      body: stream,
      abort: () => stream.destroy()
    },
    res,
    status,
    headers,
    errorLabel
  );
}

export async function handleAudioFileRequest(
  req: IncomingMessage,
  res: ServerResponse,
  resolveAudioSource: (songId: string) => Promise<AudioSource | null>,
  getAudioMimeType: (filePath: string) => string,
  openExternalAudioStream?: (
    songId: string,
    sources: ExternalAudioSourceRef,
    rangeHeader: string | undefined
  ) => Promise<RemoteAudioStream>
): Promise<boolean> {
  if (!req.url?.startsWith('/api/audio-file')) {
    return false;
  }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const songId = url.searchParams.get('songId') || '';

  try {
    const source = await resolveAudioSource(songId);
    if (!source) {
      res.writeHead(404);
      res.end(JSON.stringify({ error: 'Audio file not found' }));
      return true;
    }

    if (source.kind === 'external') {
      if (!openExternalAudioStream) {
        res.writeHead(503);
        res.end(JSON.stringify({ error: '外链音源播放服务未就绪' }));
        return true;
      }
      try {
        const upstream = await openExternalAudioStream(songId, source.sources, req.headers.range);
        clearAudioError(songId);
        pipeUpstreamToResponse(upstream, res, upstream.status, upstream.headers, 'External audio stream error');
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : '外链音频播放失败';
        recordAudioError(songId, errorMessage);
        if (!res.headersSent && !res.destroyed && !res.closed) {
          const status = error instanceof RemoteMediaError ? error.httpStatus : 500;
          if (status >= 500) {
            console.error('External audio stream error:', error);
          }
          res.writeHead(status);
          res.end(
            JSON.stringify({
              error: errorMessage,
              ...(error instanceof RemoteMediaError ? { code: error.code } : {})
            })
          );
        }
      }
      return true;
    }

    const audioPath = source.path;
    const fileStat = await stat(audioPath);
    const totalSize = fileStat.size;
    const mimeType = getAudioMimeType(audioPath);
    const rangeHeader = req.headers.range;

    if (rangeHeader) {
      const range = parseByteRange(rangeHeader, totalSize, LOCAL_MEDIA_OPEN_RANGE_CHUNK_BYTES);
      if (!range) {
        res.writeHead(416, {
          'Content-Range': `bytes */${totalSize}`,
          'Cache-Control': 'no-store'
        });
        res.end();
        return true;
      }

      const chunkSize = range.end - range.start + 1;
      const headers = {
        'Content-Range': `bytes ${range.start}-${range.end}/${totalSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(chunkSize),
        'Content-Type': mimeType,
        'Cache-Control': 'no-store'
      };
      if (req.method === 'HEAD') {
        res.writeHead(206, headers);
        res.end();
        return true;
      }

      pipeLocalFileToResponse(audioPath, res, 206, headers, 'Audio stream error', range);
      return true;
    }

    const headers = {
      'Content-Length': String(totalSize),
      'Content-Type': mimeType,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store'
    };
    if (req.method === 'HEAD') {
      res.writeHead(200, headers);
      res.end();
      return true;
    }
    pipeLocalFileToResponse(audioPath, res, 200, headers, 'Audio stream error');
  } catch (error) {
    console.error('Audio stream error:', error);
    if (!res.headersSent && !res.destroyed && !res.closed) {
      res.writeHead(500);
      res.end(JSON.stringify({ error: 'Audio stream failed' }));
    }
  }

  return true;
}

export interface WebDavVideoStream {
  status: 206;
  contentRange: string;
  contentLength: number;
  acceptRanges: string | null;
  body: Readable;
}

export async function handleVideoFileRequest(
  req: IncomingMessage,
  res: ServerResponse,
  resolveVideoSource: (songId: string) => Promise<VideoSource | null>,
  getVideoMimeType: (filePath: string) => string,
  openWebDavRange: (
    source: Extract<VideoSource, { kind: 'webdav' }>,
    range: WebDavRange,
    signal: AbortSignal
  ) => Promise<WebDavVideoStream>
): Promise<boolean> {
  if (!req.url?.startsWith('/api/video-file')) {
    return false;
  }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const songId = url.searchParams.get('songId') || '';

  try {
    const source = await resolveVideoSource(songId);
    if (!source) {
      res.writeHead(404);
      res.end(JSON.stringify({ error: 'Video file not found' }));
      return true;
    }

    if (source.kind === 'local') {
      const fileStat = await stat(source.path);
      const totalSize = fileStat.size;
      const mimeType = getVideoMimeType(source.path);
      const rangeHeader = req.headers.range;

      if (rangeHeader) {
        const range = parseByteRange(rangeHeader, totalSize, LOCAL_MEDIA_OPEN_RANGE_CHUNK_BYTES);
        if (!range) {
          res.writeHead(416, {
            'Content-Range': `bytes */${totalSize}`,
            'Cache-Control': 'no-store'
          });
          res.end();
          return true;
        }

        const chunkSize = range.end - range.start + 1;
        const headers = {
          'Content-Range': `bytes ${range.start}-${range.end}/${totalSize}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': String(chunkSize),
          'Content-Type': mimeType,
          'Cache-Control': 'no-store'
        };
        if (req.method === 'HEAD') {
          res.writeHead(206, headers);
          res.end();
          return true;
        }

        pipeLocalFileToResponse(source.path, res, 206, headers, 'Video stream error', range);
        return true;
      }

      const headers = {
        'Content-Length': String(totalSize),
        'Content-Type': mimeType,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store'
      };
      if (req.method === 'HEAD') {
        res.writeHead(200, headers);
        res.end();
        return true;
      }
      pipeLocalFileToResponse(source.path, res, 200, headers, 'Video stream error');
      return true;
    }

    const totalSize = source.sizeBytes;
    if (!Number.isFinite(totalSize) || totalSize <= 0) {
      res.writeHead(502);
      res.end(JSON.stringify({ error: 'WebDAV video size is unknown' }));
      return true;
    }
    const rangeHeader = req.headers.range;
    let start = 0;
    let end = totalSize - 1;
    if (rangeHeader) {
      const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
      if (!match) {
        res.writeHead(416);
        res.end();
        return true;
      }
      if (!match[1] && !match[2]) {
        res.writeHead(416);
        res.end();
        return true;
      }
      if (!match[1]) {
        const suffixLength = Number(match[2]);
        start = Math.max(0, totalSize - suffixLength);
      } else {
        start = Number(match[1]);
        end = match[2] ? Number(match[2]) : totalSize - 1;
      }
      end = Math.min(end, totalSize - 1);
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end) {
        res.writeHead(416);
        res.end();
        return true;
      }
    }

    const controller = new AbortController();
    const abort = () => controller.abort();
    req.once('aborted', abort);
    res.once('close', () => {
      if (!res.writableEnded) {
        abort();
      }
    });
    const upstream = await openWebDavRange(source, { start, end }, controller.signal);
    res.writeHead(206, {
      'Content-Range': upstream.contentRange,
      'Accept-Ranges': upstream.acceptRanges ?? 'bytes',
      'Content-Length': String(upstream.contentLength),
      'Content-Type': getVideoMimeType(source.remotePath)
    });
    pipeline(upstream.body, res, (error) => {
      if (error && !controller.signal.aborted && !res.writableEnded) {
        console.error('WebDAV video stream error:', error);
      }
    });
  } catch (error) {
    console.error('Video stream error:', error);
    if (res.headersSent) {
      res.destroy(error instanceof Error ? error : undefined);
      return true;
    }
    const status =
      error instanceof WebDavError && error.code === 'not_found'
        ? 404
        : error instanceof WebDavError && error.code === 'range_not_satisfiable'
          ? 416
          : error instanceof WebDavError && error.code === 'range_ignored'
            ? 502
            : error instanceof WebDavError && error.code === 'timeout'
              ? 504
              : error instanceof WebDavError && error.code === 'cancelled'
                ? 499
                : 500;
    res.writeHead(status);
    res.end(
      JSON.stringify({
        error: error instanceof WebDavError ? error.message : 'Video stream failed'
      })
    );
  }

  return true;
}

export async function handleCoverFileRequest(
  req: IncomingMessage,
  res: ServerResponse,
  resolveCoverSource: (songId: string) => Promise<CoverSource | null>,
  getImageMimeType: (filePath: string) => string,
  openExternalCover?: (sources: ExternalAudioSourceRef) => Promise<RemoteCoverStream | null>
): Promise<boolean> {
  if (!req.url?.startsWith('/api/cover-file')) {
    return false;
  }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const songId = url.searchParams.get('songId') || '';

  try {
    const coverSource = await resolveCoverSource(songId);
    if (!coverSource) {
      res.writeHead(404);
      res.end(JSON.stringify({ error: 'Cover not found' }));
      return true;
    }

    if (coverSource.kind === 'external-cover') {
      const stream = openExternalCover ? await openExternalCover(coverSource.sources) : null;
      if (stream) {
        const headers: Record<string, string> = {
          'Content-Type': stream.contentType,
          'Cache-Control': 'max-age=3600'
        };
        if (stream.contentLength !== undefined && Number.isFinite(stream.contentLength)) {
          headers['Content-Length'] = String(stream.contentLength);
        }
        pipeUpstreamToResponse(stream, res, 200, headers, 'External cover stream error');
        return true;
      }
      if (!coverSource.fallbackPath) {
        res.writeHead(404);
        res.end(JSON.stringify({ error: 'Cover not found' }));
        return true;
      }
    }

    if (coverSource.kind === 'embedded') {
      res.writeHead(200, {
        'Content-Length': String(coverSource.data.length),
        'Content-Type': coverSource.mimeType,
        // 封面按 (path, size, mtime) 落盘缓存、内容稳定：允许浏览器缓存，
        // 列表刷新不再重打库盘（ADR-0016 查询路径）。
        'Cache-Control': 'max-age=3600'
      });
      res.end(coverSource.data);
      return true;
    }

    const coverFilePath = coverSource.kind === 'external-cover' ? coverSource.fallbackPath! : coverSource.path;
    const fileStat = await stat(coverFilePath);
    const mimeType = getImageMimeType(coverFilePath);
    pipeLocalFileToResponse(
      coverFilePath,
      res,
      200,
      {
        'Content-Length': String(fileStat.size),
        'Content-Type': mimeType,
        'Cache-Control': 'max-age=3600'
      },
      'Cover stream error'
    );
  } catch (error) {
    console.error('Cover stream error:', error);
    if (!res.headersSent && !res.destroyed && !res.closed) {
      res.writeHead(500);
      res.end(JSON.stringify({ error: 'Cover stream failed' }));
    }
  }

  return true;
}

export async function handleSongLinesRequest(
  req: IncomingMessage,
  res: ServerResponse,
  getSongLines: (songId: string) => Promise<SongLine[]>
): Promise<boolean> {
  if (!req.url?.startsWith('/api/song-lines')) {
    return false;
  }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const songId = url.searchParams.get('songId') || '';

  try {
    const lines = await getSongLines(songId);
    res.writeHead(200);
    res.end(JSON.stringify({ lines }));
  } catch (error) {
    console.error('Song lines error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Song lines failed' }));
  }

  return true;
}

export async function handleLineTokensRequest(
  req: IncomingMessage,
  res: ServerResponse,
  getLineTokens: (songId: string, time: number) => Promise<LineTokensResponse | null>
): Promise<boolean> {
  if (!req.url?.startsWith('/api/line-tokens')) {
    return false;
  }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const songId = url.searchParams.get('songId') || '';
  const timeStr = url.searchParams.get('time') || '0';
  const time = parseFloat(timeStr);

  if (!songId) {
    res.writeHead(400);
    res.end(JSON.stringify({ error: 'Missing songId parameter' }));
    return true;
  }

  try {
    const result = await getLineTokens(songId, time);
    if (!result) {
      res.writeHead(404);
      res.end(JSON.stringify({ error: 'Line not found' }));
      return true;
    }
    res.writeHead(200);
    res.end(JSON.stringify(result));
  } catch (error) {
    console.error('Line tokens error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Line tokens failed' }));
  }

  return true;
}

export interface SongListItem {
  songId: string;
  audioPath: string;
  /** 所属音频扫描根（与 `roots` 逐字相同）；无归属为 `null`（0.33.0，文件夹视图）。 */
  rootPath: string | null;
  /** 相对所属根的目录（正斜杠，根下直存为 `''`）；无归属为 `null`。 */
  relativeDir: string | null;
  /** 文件所在目录的绝对路径。 */
  dirPath: string;
  fileSize: number;
  modifiedAt: number;
  duration: number;
  title: string;
  artist: string;
  album: string;
  hasCover: boolean;
  audioSource?: SongAudioSourceKind;
}

export interface SongsResponse {
  songs: SongListItem[];
  roots: string[];
}

export async function handleSongsRequest(
  req: IncomingMessage,
  res: ServerResponse,
  getAllSongs: () => Promise<SongsResponse>
): Promise<boolean> {
  if (!req.url?.startsWith('/api/songs') || req.url?.startsWith('/api/song-')) {
    return false;
  }

  try {
    // 服务层已给出完整响应体（含 `roots`）：这里原样透传，不在此处再次组装 ——
    // 否则"根列表"会在两个地方各拼一次，漂移时只有界面能发现。
    const payload = await getAllSongs();
    res.writeHead(200);
    res.end(JSON.stringify(payload));
  } catch (error) {
    console.error('Songs list error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Songs list failed' }));
  }

  return true;
}

export interface SongMetadata {
  songId: string;
  title: string;
  artist: string;
  album: string;
  hasCover: boolean;
  modifiedAt?: number;
  fileSize?: number;
  audioSource?: SongAudioSourceKind;
}

export interface LyricsMetadataResponse {
  songId: string;
  sourcePath: string;
  sourcePlatform?: string;
  sourceKind: 'local-file' | 'online';
  tags: Array<{
    key: string;
    label: string;
    value: string;
    rawText: string;
    href?: string;
  }>;
  entries: Array<{
    time: number;
    timestampLabel: string;
    rawText: string;
    /** 该行路由语种；TTS / Anki 入口据此只对 ja / en 显示。 */
    language?: TokenLang | null;
    translationText?: string;
    /** 按分词口径生成的句级罗马音（与左侧分词面板同源）。 */
    romajiText?: string;
    /** 与 `/api/line-tokens` 同源的入库词元；无索引数据时为空（面板按纯文本降级）。 */
    tokens?: TokenDetail[];
  }>;
}

export async function handleSongMetadataRequest(
  req: IncomingMessage,
  res: ServerResponse,
  getSongMetadata: (songId: string) => Promise<SongMetadata | null>
): Promise<boolean> {
  if (!req.url?.startsWith('/api/song-metadata')) {
    return false;
  }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const songId = url.searchParams.get('songId') || '';

  if (!songId) {
    res.writeHead(400);
    res.end(JSON.stringify({ error: 'Missing songId parameter' }));
    return true;
  }

  try {
    const metadata = await getSongMetadata(songId);
    if (!metadata) {
      res.writeHead(404);
      res.end(JSON.stringify({ error: 'Song not found' }));
      return true;
    }
    res.writeHead(200);
    res.end(JSON.stringify(metadata));
  } catch (error) {
    console.error('Song metadata error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Song metadata failed' }));
  }

  return true;
}

export async function handleLyricsMetadataRequest(
  req: IncomingMessage,
  res: ServerResponse,
  getLyricsMetadata: (songId: string) => Promise<LyricsMetadataResponse | null>
): Promise<boolean> {
  if (!req.url?.startsWith('/api/lyrics-metadata')) {
    return false;
  }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const songId = url.searchParams.get('songId') || '';

  if (!songId) {
    res.writeHead(400);
    res.end(JSON.stringify({ error: 'Missing songId parameter' }));
    return true;
  }

  try {
    const metadata = await getLyricsMetadata(songId);
    if (!metadata) {
      res.writeHead(404);
      res.end(JSON.stringify({ error: 'Lyrics metadata not found' }));
      return true;
    }

    res.writeHead(200);
    res.end(JSON.stringify(metadata));
  } catch (error) {
    console.error('Lyrics metadata error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Lyrics metadata failed' }));
  }

  return true;
}

/**
 * 远程音频代理（ADR-0042）：`remote:` 曲目的**唯一**播放入口。
 *
 * renderer 侧由 `utils/audioUrl.ts` 单点分流到这里（全局播放 / 单句试听共用）。
 * 动态解析直链（进程内 TTL 缓存 + 单飞去重）、Range 直通上游、失效重解析一次 ——
 * 全部在 `remotePlaybackService` 内；本层只做参数解析 / 状态码映射 / 流式转发。
 * 失败语义：曲目不存在 404；解析或上游失败 502（显式，不静默空转）。
 */
export async function handleRemoteAudioRequest(
  req: IncomingMessage,
  res: ServerResponse,
  openStream: (songId: string, rangeHeader: string | undefined) => Promise<RemoteAudioStream>
): Promise<boolean> {
  if (!req.url?.startsWith('/api/remote-audio')) {
    return false;
  }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const songId = url.searchParams.get('songId') || '';
  if (!songId) {
    res.writeHead(400);
    res.end(JSON.stringify({ error: 'Missing songId parameter' }));
    return true;
  }

  try {
    const upstream = await openStream(songId, req.headers.range);
    clearAudioError(songId);
    pipeUpstreamToResponse(upstream, res, upstream.status, upstream.headers, 'Remote audio error');
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : '远程音频失败';
    recordAudioError(songId, errorMessage);
    if (!res.headersSent && !res.destroyed && !res.closed) {
      const status = error instanceof RemoteMediaError ? error.httpStatus : 500;
      if (status >= 500) {
        console.error('Remote audio error:', error);
      }
      res.writeHead(status);
      res.end(
        JSON.stringify({
          error: errorMessage,
          ...(error instanceof RemoteMediaError ? { code: error.code } : {})
        })
      );
    }
  }

  return true;
}

/**
 * 远程封面（ADR-0042）：只接两类请求 —— `songId=remote:…`（曲目封面，按 `pic_id` 运行时解析）
 * 与 `playlistId=<rowId>`（歌单封面）。其余 `/api/cover-file` 请求返回 `false`，
 * 交给文件路径的既有 handler（本地曲目行为逐字不变）。
 */
export async function handleRemoteCoverRequest(
  req: IncomingMessage,
  res: ServerResponse,
  openRemoteCover: (input: { songId?: string; playlistId?: number }) => Promise<RemoteCoverStream | null>
): Promise<boolean> {
  if (!req.url?.startsWith('/api/cover-file')) {
    return false;
  }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const songId = url.searchParams.get('songId') || '';
  const playlistIdText = url.searchParams.get('playlistId');

  const hasPlaylistId = playlistIdText !== null;
  if (!isRemoteSongId(songId) && !hasPlaylistId) {
    return false;
  }

  let playlistId: number | undefined;
  if (hasPlaylistId) {
    const parsed = Number(playlistIdText);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: '非法 playlistId 参数' }));
      return true;
    }
    playlistId = parsed;
  }

  try {
    const stream = await openRemoteCover({ songId: isRemoteSongId(songId) ? songId : undefined, playlistId });
    if (!stream) {
      res.writeHead(404);
      res.end(JSON.stringify({ error: 'Cover not found' }));
      return true;
    }
    const headers: Record<string, string> = {
      'Content-Type': stream.contentType,
      // 封面按 (pic_id / cover_url) 解析且内容稳定：允许浏览器缓存（与本地封面同口径）。
      'Cache-Control': 'max-age=3600'
    };
    if (stream.contentLength !== undefined && Number.isFinite(stream.contentLength)) {
      headers['Content-Length'] = String(stream.contentLength);
    }
    pipeUpstreamToResponse(stream, res, 200, headers, 'Remote cover error');
  } catch (error) {
    if (!res.headersSent && !res.destroyed && !res.closed) {
      const status = error instanceof RemoteMediaError ? error.httpStatus : 500;
      if (status >= 500) {
        console.error('Remote cover error:', error);
      }
      res.writeHead(status);
      res.end(
        JSON.stringify({
          error: error instanceof Error ? error.message : '远程封面失败',
          ...(error instanceof RemoteMediaError ? { code: error.code } : {})
        })
      );
    }
  }

  return true;
}
