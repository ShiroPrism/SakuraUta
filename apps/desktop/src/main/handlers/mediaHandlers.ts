import { createReadStream } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { stat } from 'node:fs/promises';
import { pipeline, type Readable } from 'node:stream';
import { isRemoteSongId, type SongAudioSourceKind } from '@okashi/core';
import { WebDavError, type WebDavRange } from '@okashi/indexer';
import type { TokenDetail } from '@shared/types/tokenization.js';
import type { TokenLang } from '@shared/types/tokenize.js';
import type { AudioSource, CoverSource } from '../services/fileResolver.js';
import { openIndexReadOnce } from '../services/indexDb.js';
import { RemoteMediaError } from '../services/remoteMediaError.js';
import type { RemoteAudioStream, RemoteCoverStream } from '../services/remotePlaybackService.js';
import type { VideoSource } from '../services/videoResolver.js';

export async function handleAudioPathRequest(
  req: IncomingMessage,
  res: ServerResponse,
  resolveAudioPath: (songId: string) => Promise<string | null>
): Promise<boolean> {
  if (!req.url?.startsWith('/api/audio-path')) {
    return false;
  }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const songId = url.searchParams.get('songId') || '';

  try {
    const audioPath = await resolveAudioPath(songId);
    res.writeHead(200);
    res.end(JSON.stringify({ audioPath }));
  } catch (error) {
    console.error('Resolve audio path error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Resolve audio path failed' }));
  }

  return true;
}

export async function handleAudioFileRequest(
  req: IncomingMessage,
  res: ServerResponse,
  resolveAudioSource: (songId: string) => Promise<AudioSource | null>,
  getAudioMimeType: (filePath: string) => string,
  openYoutubeAudioStream?: (
    songId: string,
    videoId: string,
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

    if (source.kind === 'youtube') {
      if (!openYoutubeAudioStream) {
        res.writeHead(503);
        res.end(JSON.stringify({ error: 'YouTube 音源播放服务未就绪' }));
        return true;
      }
      try {
        const upstream = await openYoutubeAudioStream(songId, source.videoId, req.headers.range);
        res.writeHead(upstream.status, upstream.headers);
        res.on('close', () => {
          upstream.abort();
          upstream.body.destroy();
        });
        upstream.body.pipe(res);
      } catch (error) {
        const status = error instanceof RemoteMediaError ? error.httpStatus : 500;
        if (status >= 500) {
          console.error('YouTube audio stream error:', error);
        }
        res.writeHead(status);
        res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'YouTube 音频播放失败' }));
      }
      return true;
    }

    const audioPath = source.path;
    const fileStat = await stat(audioPath);
    const totalSize = fileStat.size;
    const mimeType = getAudioMimeType(audioPath);
    const rangeHeader = req.headers.range;

    if (rangeHeader) {
      const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
      if (!match) {
        res.writeHead(416);
        res.end();
        return true;
      }

      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Number(match[2]) : totalSize - 1;
      const chunkSize = end - start + 1;

      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${totalSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(chunkSize),
        'Content-Type': mimeType
      });

      createReadStream(audioPath, { start, end }).pipe(res);
      return true;
    }

    res.writeHead(200, {
      'Content-Length': String(totalSize),
      'Content-Type': mimeType,
      'Accept-Ranges': 'bytes'
    });
    createReadStream(audioPath).pipe(res);
  } catch (error) {
    console.error('Audio stream error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Audio stream failed' }));
  }

  return true;
}

/**
 * 视频路径查询（调试用）：与 `handleAudioPathRequest` 同形。
 */
export async function handleVideoPathRequest(
  req: IncomingMessage,
  res: ServerResponse,
  resolveVideoPath: (songId: string) => Promise<string | null>
): Promise<boolean> {
  if (!req.url?.startsWith('/api/video-path')) {
    return false;
  }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const songId = url.searchParams.get('songId') || '';

  try {
    const videoPath = await resolveVideoPath(songId);
    res.writeHead(200);
    res.end(JSON.stringify({ videoPath }));
  } catch (error) {
    console.error('Resolve video path error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Resolve video path failed' }));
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
        const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
        if (!match) {
          res.writeHead(416);
          res.end();
          return true;
        }

        const start = match[1] ? Number(match[1]) : 0;
        const end = match[2] ? Number(match[2]) : totalSize - 1;
        const chunkSize = end - start + 1;

        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${totalSize}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': String(chunkSize),
          'Content-Type': mimeType
        });

        createReadStream(source.path, { start, end }).pipe(res);
        return true;
      }

      res.writeHead(200, {
        'Content-Length': String(totalSize),
        'Content-Type': mimeType,
        'Accept-Ranges': 'bytes'
      });
      createReadStream(source.path).pipe(res);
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
  openYoutubeThumbnail?: (videoId: string) => Promise<RemoteCoverStream | null>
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

    if (coverSource.kind === 'youtube-thumbnail') {
      const stream = openYoutubeThumbnail ? await openYoutubeThumbnail(coverSource.videoId) : null;
      if (stream) {
        const headers: Record<string, string> = {
          'Content-Type': stream.contentType,
          'Cache-Control': 'max-age=3600'
        };
        if (stream.contentLength !== undefined && Number.isFinite(stream.contentLength)) {
          headers['Content-Length'] = String(stream.contentLength);
        }
        res.writeHead(200, headers);
        res.on('close', () => {
          stream.abort();
          stream.body.destroy();
        });
        stream.body.pipe(res);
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

    const coverFilePath = coverSource.kind === 'youtube-thumbnail' ? coverSource.fallbackPath! : coverSource.path;
    const fileStat = await stat(coverFilePath);
    const mimeType = getImageMimeType(coverFilePath);
    res.writeHead(200, {
      'Content-Length': String(fileStat.size),
      'Content-Type': mimeType,
      'Cache-Control': 'max-age=3600'
    });
    createReadStream(coverFilePath).pipe(res);
  } catch (error) {
    console.error('Cover stream error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Cover stream failed' }));
  }

  return true;
}

export async function handleSongLinesRequest(
  req: IncomingMessage,
  res: ServerResponse,
  getSongLines: (
    songId: string
  ) => Promise<Array<{ time: number; rawText: string; rubyText?: string; romajiText?: string }>>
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

export interface LineTokensResult {
  songId: string;
  time: number;
  rawText: string;
  language: 'ja' | 'ko' | 'zh' | 'en' | null;
  rubyText?: string;
  romajiText?: string;
  translationText?: string;
  tokens: Array<{
    surface: string;
    base: string;
    reading?: string;
    pos?: string;
    romaji?: string;
    lang?: 'ja' | 'ko' | 'zh' | 'en';
  }>;
}

export async function handleLineTokensRequest(
  req: IncomingMessage,
  res: ServerResponse,
  getLineTokens: (songId: string, time: number) => Promise<LineTokensResult | null>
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
  audioSource?: SongAudioSourceKind;
}

export interface LyricsMetadataResponse {
  songId: string;
  sourcePath: string;
  tags: Array<{
    key: string;
    label: string;
    value: string;
    rawText: string;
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

export interface SongFileStats {
  songId: string;
  fileSize: number;
  modifiedAt: number;
  duration: number;
}

export async function handleSongStatsRequest(
  req: IncomingMessage,
  res: ServerResponse,
  resolveAudioSource: (songId: string) => Promise<AudioSource | null>,
  dbPath?: string
): Promise<boolean> {
  if (!req.url?.startsWith('/api/song-stats')) {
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
    const audioSource = await resolveAudioSource(songId);
    if (!audioSource) {
      res.writeHead(404);
      res.end(JSON.stringify({ error: 'Song not found' }));
      return true;
    }

    // Fast path: read cached duration from DB (see ADR-004).
    let duration = 0;
    if (dbPath) {
      try {
        const db = openIndexReadOnce(dbPath);
        try {
          const row = db.prepare('SELECT duration_sec FROM song_state WHERE song_id = ?').get(songId) as
            { duration_sec?: number } | undefined;
          if (row && typeof row.duration_sec === 'number' && row.duration_sec > 0) {
            duration = row.duration_sec;
          }
        } finally {
          db.close();
        }
      } catch {
        // DB read failed — fall through
      }
    }

    if (audioSource.kind === 'youtube') {
      const textStat = await stat(audioSource.textPath);
      const result: SongFileStats = {
        songId,
        fileSize: 0,
        modifiedAt: textStat.mtimeMs,
        duration
      };
      res.writeHead(200);
      res.end(JSON.stringify(result));
      return true;
    }

    const audioPath = audioSource.path;
    const fileStat = await stat(audioPath);

    // Slow path: only parse the audio file if DB had no cached duration.
    if (duration === 0) {
      try {
        const { parseFile } = await import('music-metadata');
        const metadata = await parseFile(audioPath, { duration: true });
        duration = metadata.format.duration ?? 0;
      } catch {
        // duration remains 0
      }
    }

    const result: SongFileStats = {
      songId,
      fileSize: fileStat.size,
      modifiedAt: fileStat.mtimeMs,
      duration
    };

    res.writeHead(200);
    res.end(JSON.stringify(result));
  } catch (error) {
    console.error('Song stats error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Failed to get song stats' }));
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
    res.writeHead(upstream.status, upstream.headers);
    // 客户端断开（切歌 / 关面板）→ 中止上游，避免连接泄漏。
    res.on('close', () => {
      upstream.abort();
      upstream.body.destroy();
    });
    upstream.body.pipe(res);
  } catch (error) {
    const status = error instanceof RemoteMediaError ? error.httpStatus : 500;
    if (status >= 500) {
      console.error('Remote audio error:', error);
    }
    res.writeHead(status);
    res.end(JSON.stringify({ error: error instanceof Error ? error.message : '远程音频失败' }));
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
    res.writeHead(200, headers);
    res.on('close', () => {
      stream.abort();
      stream.body.destroy();
    });
    stream.body.pipe(res);
  } catch (error) {
    const status = error instanceof RemoteMediaError ? error.httpStatus : 500;
    if (status >= 500) {
      console.error('Remote cover error:', error);
    }
    res.writeHead(status);
    res.end(JSON.stringify({ error: error instanceof Error ? error.message : '远程封面失败' }));
  }

  return true;
}
