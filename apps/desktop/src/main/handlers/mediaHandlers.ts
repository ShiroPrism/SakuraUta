import { createReadStream } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { stat } from 'node:fs/promises';
import type { CoverSource } from '../services/fileResolver.js';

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
  resolveAudioPath: (songId: string) => Promise<string | null>,
  getAudioMimeType: (filePath: string) => string
): Promise<boolean> {
  if (!req.url?.startsWith('/api/audio-file')) {
    return false;
  }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const songId = url.searchParams.get('songId') || '';

  try {
    const audioPath = await resolveAudioPath(songId);
    if (!audioPath) {
      res.writeHead(404);
      res.end(JSON.stringify({ error: 'Audio file not found' }));
      return true;
    }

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

export async function handleCoverFileRequest(
  req: IncomingMessage,
  res: ServerResponse,
  resolveCoverSource: (songId: string) => Promise<CoverSource | null>,
  getImageMimeType: (filePath: string) => string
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

    if (coverSource.kind === 'embedded') {
      res.writeHead(200, {
        'Content-Length': String(coverSource.data.length),
        'Content-Type': coverSource.mimeType,
        'Cache-Control': 'no-store'
      });
      res.end(coverSource.data);
      return true;
    }

    const fileStat = await stat(coverSource.path);
    const mimeType = getImageMimeType(coverSource.path);
    res.writeHead(200, {
      'Content-Length': String(fileStat.size),
      'Content-Type': mimeType,
      'Cache-Control': 'no-store'
    });
    createReadStream(coverSource.path).pipe(res);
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
  rubyText?: string;
  romajiText?: string;
  translationText?: string;
  tokens: Array<{
    surface: string;
    base: string;
    reading?: string;
    pos?: string;
    romaji?: string;
    glosses?: string[];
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

export interface WordDetailResult {
  term: string;
  entries: Array<{
    kanji: string[];
    kana: string[];
    pos?: string[];
    glosses: string[];
  }>;
}

export async function handleWordDetailRequest(
  req: IncomingMessage,
  res: ServerResponse,
  getWordDetail: (term: string) => Promise<WordDetailResult>
): Promise<boolean> {
  if (!req.url?.startsWith('/api/word-detail')) {
    return false;
  }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const term = url.searchParams.get('term') || '';

  if (!term) {
    res.writeHead(400);
    res.end(JSON.stringify({ error: 'Missing term parameter' }));
    return true;
  }

  try {
    const result = await getWordDetail(term);
    res.writeHead(200);
    res.end(JSON.stringify(result));
  } catch (error) {
    console.error('Word detail error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Word detail failed' }));
  }

  return true;
}

export interface SongListItem {
  songId: string;
  audioPath: string;
  fileSize: number;
  modifiedAt: number;
  duration: number;
  title: string;
  artist: string;
  album: string;
  hasCover: boolean;
}

export async function handleSongsRequest(
  req: IncomingMessage,
  res: ServerResponse,
  getAllSongs: () => Promise<SongListItem[]>
): Promise<boolean> {
  if (!req.url?.startsWith('/api/songs') || req.url?.startsWith('/api/song-')) {
    return false;
  }

  try {
    const songs = await getAllSongs();
    res.writeHead(200);
    res.end(JSON.stringify({ songs }));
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
}

export interface LyricsMetadataResponse {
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
    translationText?: string;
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
  resolveAudioPath: (songId: string) => Promise<string | null>,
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
    const audioPath = await resolveAudioPath(songId);
    if (!audioPath) {
      res.writeHead(404);
      res.end(JSON.stringify({ error: 'Song not found' }));
      return true;
    }

    const fileStat = await stat(audioPath);

    // Fast path: read cached duration from DB (see ADR-004).
    let duration = 0;
    if (dbPath) {
      try {
        const Database = (await import('better-sqlite3')).default;
        const db = new Database(dbPath, { readonly: true });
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
        // DB read failed — fall through to parseFile below.
      }
    }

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
