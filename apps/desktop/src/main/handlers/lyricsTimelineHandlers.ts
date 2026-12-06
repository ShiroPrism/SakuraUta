import type { IncomingMessage, ServerResponse } from 'node:http';

import { LrcTimelineEditError } from '@okashi/lyric-parser';
import type {
  LyricsAudioSourcesEditRequest,
  LyricsAudioSourcesEditResponse,
  LyricsEditTokenRef,
  LyricsTimelineEditRequest,
  LyricsTimelineEditResponse,
  LyricsTimelineLineEdit,
  LyricsTimelineUndoResponse
} from '@shared/types/lyrics.js';

import { LyricsTimelineServiceError } from '../services/lyricsTimelineErrors.js';
import { parseJsonObjectBody } from './httpBody.js';

const MAX_LYRICS_TIMELINE_BODY_BYTES = 64 * 1024;
const FINGERPRINT_PATTERN = /^sha256:[0-9a-f]{64}$/;

function writeJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status);
  res.end(JSON.stringify(payload));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTokenRef(value: unknown): value is LyricsEditTokenRef {
  return (
    isRecord(value) &&
    Number.isInteger(value.lineIndex) &&
    (value.lineIndex as number) >= 0 &&
    Number.isInteger(value.tokenIndex) &&
    (value.tokenIndex as number) >= 0
  );
}

function isLineEdit(value: unknown): value is LyricsTimelineLineEdit {
  return (
    isRecord(value) &&
    Array.isArray(value.group) &&
    value.group.length > 0 &&
    value.group.every(isTokenRef) &&
    Number.isInteger(value.targetTimeMs) &&
    (value.targetTimeMs as number) >= 0
  );
}

function parseEditRequest(body: Record<string, unknown>): LyricsTimelineEditRequest | null {
  const songId = typeof body.songId === 'string' ? body.songId.trim() : '';
  if (!songId || songId.length > 1024) {
    return null;
  }
  if (typeof body.sourceFingerprint !== 'string' || !FINGERPRINT_PATTERN.test(body.sourceFingerprint)) {
    return null;
  }
  if (
    body.globalDeltaMs !== undefined &&
    (!Number.isInteger(body.globalDeltaMs) || !Number.isSafeInteger(body.globalDeltaMs))
  ) {
    return null;
  }
  if (body.lineEdits !== undefined) {
    if (!Array.isArray(body.lineEdits) || body.lineEdits.length > 1000) {
      return null;
    }
    if (!body.lineEdits.every(isLineEdit)) {
      return null;
    }
  }
  return {
    songId,
    sourceFingerprint: body.sourceFingerprint,
    globalDeltaMs: body.globalDeltaMs as number | undefined,
    lineEdits: body.lineEdits as LyricsTimelineLineEdit[] | undefined
  };
}

function parseUndoSongId(body: Record<string, unknown>): string | null {
  const songId = typeof body.songId === 'string' ? body.songId.trim() : '';
  return songId && songId.length <= 1024 ? songId : null;
}

function writeError(res: ServerResponse, error: unknown, fallback: string): void {
  if (error instanceof LyricsTimelineServiceError) {
    writeJson(res, error.httpStatus, {
      error: error.message,
      code: `lyrics_timeline_${error.code.replace(/-/g, '_')}`
    });
    return;
  }
  if (error instanceof LrcTimelineEditError) {
    writeJson(res, 400, { error: error.message, code: 'lyrics_timeline_invalid_edit' });
    return;
  }
  console.error(fallback, error);
  writeJson(res, 500, { error: fallback });
}

export async function handleLyricsTimelineRequest(
  req: IncomingMessage,
  res: ServerResponse,
  editTimeline: (input: LyricsTimelineEditRequest) => Promise<LyricsTimelineEditResponse>
): Promise<boolean> {
  const url = new URL(req.url ?? '', `http://${req.headers.host}`);
  if (url.pathname !== '/api/lyrics-timeline' || req.method !== 'POST') {
    return false;
  }

  const body = await parseJsonObjectBody(req, MAX_LYRICS_TIMELINE_BODY_BYTES);
  if (!body) {
    writeJson(res, 400, { error: '歌词时间轴请求体无效', code: 'lyrics_timeline_invalid_request' });
    return true;
  }
  const input = parseEditRequest(body);
  if (!input) {
    writeJson(res, 400, { error: '歌词时间轴参数无效', code: 'lyrics_timeline_invalid_request' });
    return true;
  }

  try {
    writeJson(res, 200, await editTimeline(input));
  } catch (error) {
    writeError(res, error, '保存歌词时间轴失败');
  }
  return true;
}

function parseStringList(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > 20) {
    return null;
  }
  return value.every((item) => typeof item === 'string' && item.length <= 512 && !/[\r\n]/.test(item))
    ? (value as string[])
    : null;
}

function parseAudioSourcesRequest(body: Record<string, unknown>): LyricsAudioSourcesEditRequest | null {
  const songId = typeof body.songId === 'string' ? body.songId.trim() : '';
  if (!songId || songId.length > 1024) {
    return null;
  }
  if (typeof body.sourceFingerprint !== 'string' || !FINGERPRINT_PATTERN.test(body.sourceFingerprint)) {
    return null;
  }
  const netease = parseStringList(body.netease);
  const youtube = parseStringList(body.youtube);
  if (!netease || !youtube) {
    return null;
  }
  return { songId, sourceFingerprint: body.sourceFingerprint, netease, youtube };
}

export async function handleLyricsAudioSourcesRequest(
  req: IncomingMessage,
  res: ServerResponse,
  editSources: (input: LyricsAudioSourcesEditRequest) => Promise<LyricsAudioSourcesEditResponse>
): Promise<boolean> {
  const url = new URL(req.url ?? '', `http://${req.headers.host}`);
  if (url.pathname !== '/api/lyrics-audio-sources' || req.method !== 'POST') {
    return false;
  }

  const body = await parseJsonObjectBody(req, MAX_LYRICS_TIMELINE_BODY_BYTES);
  const input = body ? parseAudioSourcesRequest(body) : null;
  if (!input) {
    writeJson(res, 400, { error: '外链请求参数无效', code: 'lyrics_timeline_invalid_request' });
    return true;
  }

  try {
    writeJson(res, 200, await editSources(input));
  } catch (error) {
    writeError(res, error, '保存外链失败');
  }
  return true;
}

export async function handleLyricsTimelineUndoRequest(
  req: IncomingMessage,
  res: ServerResponse,
  undoTimeline: (songId: string) => Promise<LyricsTimelineUndoResponse>
): Promise<boolean> {
  const url = new URL(req.url ?? '', `http://${req.headers.host}`);
  if (url.pathname !== '/api/lyrics-timeline/undo' || req.method !== 'POST') {
    return false;
  }

  const body = await parseJsonObjectBody(req, MAX_LYRICS_TIMELINE_BODY_BYTES);
  if (!body) {
    writeJson(res, 400, { error: '撤销请求体无效', code: 'lyrics_timeline_invalid_request' });
    return true;
  }
  const songId = parseUndoSongId(body);
  if (!songId) {
    writeJson(res, 400, { error: '撤销请求缺少 songId', code: 'lyrics_timeline_invalid_request' });
    return true;
  }

  try {
    writeJson(res, 200, await undoTimeline(songId));
  } catch (error) {
    writeError(res, error, '撤销歌词时间轴保存失败');
  }
  return true;
}
