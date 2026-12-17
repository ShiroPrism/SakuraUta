import type { IncomingMessage, ServerResponse } from 'node:http';

import { isVideoSongId, type ExternalAudioSourceRef } from '@okashi/core';
import type {
  AnkiCardSubmitContext,
  AnkiCardPayload,
  AnkiLyricLine,
  AnkiParagraphDraft,
  AnkiSubmitResult,
  AnkiWordAudioRequest,
  AnkiWordLookupRequest,
  AnkiWordLookupResult,
  FfmpegRemoveResponse,
  FfmpegStatus
} from '@shared/types/anki.js';
import {
  ANKI_PARAGRAPH_BLOCK_ID_MAX_LENGTH,
  ANKI_PARAGRAPH_TEXT_MAX_LENGTH,
  ANKI_WORD_DEFINITION_MAX_LENGTH
} from '@shared/types/anki.js';
import { TTS_MAX_SPEAK_TEXT_LENGTH, isTtsLanguage } from '@shared/types/tts.js';
import type { AudioSource } from '../services/fileResolver.js';
import type { VideoSource } from '../services/videoResolver.js';
import {
  validateAnkiProfile,
  type AnkiCatalog,
  type AnkiNoteTypeProfile,
  type AnkiProfileValidation
} from '@shared/types/ankiProfile.js';
import { parseJsonBody } from './httpBody.js';

/**
 * Anki HTTP 面（ADR-0038 决策 3：业务通道 HTTP-first）。本文件只做 transport：
 * 参数解析 / 形状校验 / 状态码 / 写响应；匹配、校验、组装、去重都在 service 层。
 *
 * 错误模型（design.md §1，ADR-0039 判例）：**领域结果一律 200 + 领域对象**
 * （成功 / append / skip / AnkiConnect 不可达都是 `status` 分支，不是 HTTP 失败）；
 * 只有 body 非法 → 400、未预期异常 → 500 用非 200。
 */
export interface AnkiCardsContext {
  /** 与 `mediaHandlers` 同源：`searchRuntime.getCurrentDbPath()`（canonical workspace 解析）。 */
  getDbPath: () => string;
  resolveAudioPath: (songId: string) => Promise<string | null>;
  /** 区分本地磁盘音频与多平台外链音频（ADR-0077 / ADR-0080）。缺省时回退 `resolveAudioPath`。 */
  resolveAudioSource?: (songId: string) => Promise<AudioSource | null>;
  /** 命中外链播放缓存时返回可切片的本地缓存文件路径；未命中返回 null。 */
  resolveCachedExternalAudioPath?: (
    songId: string,
    sources: ExternalAudioSourceRef
  ) => Promise<string | null> | string | null;
  /** 解析索引库里的视频来源；视频截图只接受 `kind === 'local'`。 */
  resolveVideoSource?: (songId: string) => Promise<VideoSource | null>;
  submitAnkiCard: (payload: AnkiCardPayload, context?: AnkiCardSubmitContext) => Promise<AnkiSubmitResult>;
}

export interface AnkiCatalogContext {
  getAnkiCatalog: (url: string) => Promise<AnkiCatalog>;
}

export interface AnkiWordLookupContext {
  lookupAnkiWord: (request: AnkiWordLookupRequest) => Promise<AnkiWordLookupResult>;
}

export interface AnkiProfilesContext {
  getBuiltinProfiles: () => AnkiNoteTypeProfile[];
}

export interface AnkiProfileValidationContext {
  validateProfileAgainstModel: (
    url: string,
    profile: AnkiNoteTypeProfile,
    modelName: string
  ) => Promise<AnkiProfileValidation>;
}

export interface AnkiFfmpegContext {
  getStatus: () => Promise<FfmpegStatus>;
  startDownload: () => { started: true } | { started: false; reason: 'already_downloading' | 'unsupported_platform' };
  removeManaged: () => Promise<FfmpegRemoveResponse>;
  isDownloading: () => boolean;
}

/** 分词 token：`surface` / `base` 必填，`reading` / `pos` 可选（形状非法 → 400）。 */
function isAnkiToken(value: unknown): value is NonNullable<AnkiLyricLine['tokens']>[number] {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const token = value as Record<string, unknown>;
  return (
    typeof token.surface === 'string' &&
    typeof token.base === 'string' &&
    (token.reading === undefined || typeof token.reading === 'string') &&
    (token.pos === undefined || typeof token.pos === 'string')
  );
}

function isAnkiLyricLine(value: unknown): value is AnkiCardPayload['selectedLines'][number] {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const line = value as Record<string, unknown>;
  return (
    typeof line.time === 'number' &&
    typeof line.rawText === 'string' &&
    (line.translationText === undefined || typeof line.translationText === 'string') &&
    (line.tokens === undefined || (Array.isArray(line.tokens) && line.tokens.every(isAnkiToken)))
  );
}

/** 可选段落快照：接受块 ID、原文快照与整段意思，并限制尺寸，避免任意大对象进入字段组装。 */
function parseAnkiParagraphDraft(value: unknown): AnkiParagraphDraft | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const draft = value as Record<string, unknown>;
  if (
    typeof draft.blockId !== 'string' ||
    !draft.blockId.trim() ||
    draft.blockId.length > ANKI_PARAGRAPH_BLOCK_ID_MAX_LENGTH ||
    typeof draft.text !== 'string' ||
    !draft.text.trim() ||
    draft.text.length > ANKI_PARAGRAPH_TEXT_MAX_LENGTH ||
    typeof draft.translation !== 'string' ||
    draft.translation.length > ANKI_PARAGRAPH_TEXT_MAX_LENGTH
  ) {
    return null;
  }
  return {
    blockId: draft.blockId,
    text: draft.text,
    translation: draft.translation
  };
}

/** 可选词音频：语言必须是受支持的 TTS 语种，文本非空且不超过共享上限。 */
function parseAnkiWordAudio(value: unknown): AnkiWordAudioRequest | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const request = value as Record<string, unknown>;
  if (!isTtsLanguage(request.language) || typeof request.text !== 'string') {
    return null;
  }
  const text = request.text.trim();
  if (!text || text.length > TTS_MAX_SPEAK_TEXT_LENGTH) {
    return null;
  }
  return { language: request.language, text };
}

/** 形状校验：字段齐全且类型正确才算合法请求体；否则返回 null（→ 400）。 */
function parseAnkiCardPayload(body: Record<string, unknown>): AnkiCardPayload | null {
  const stringFields = [
    'baseForm',
    'reading',
    'songId',
    'deckName',
    'noteType',
    'ankiConnectUrl',
    'audioFilePath'
  ] as const;
  for (const field of stringFields) {
    if (typeof body[field] !== 'string') {
      return null;
    }
  }
  if (
    typeof body.audioStartSec !== 'number' ||
    typeof body.audioEndSec !== 'number' ||
    typeof body.songVolumeGain !== 'number' ||
    !Number.isFinite(body.songVolumeGain) ||
    body.songVolumeGain < 0 ||
    body.songVolumeGain > 1
  ) {
    return null;
  }
  if (!Array.isArray(body.selectedLines) || !body.selectedLines.every(isAnkiLyricLine)) {
    return null;
  }
  if (body.pos !== undefined && typeof body.pos !== 'string') {
    return null;
  }
  if (body.sourceTitle !== undefined && typeof body.sourceTitle !== 'string') {
    return null;
  }
  if (body.syncAfterAdd !== undefined && typeof body.syncAfterAdd !== 'boolean') {
    return null;
  }
  if (
    body.videoStillTimeSec !== undefined &&
    (typeof body.videoStillTimeSec !== 'number' ||
      !Number.isFinite(body.videoStillTimeSec) ||
      body.videoStillTimeSec < 0)
  ) {
    return null;
  }
  if (
    body.wordDefinition !== undefined &&
    (typeof body.wordDefinition !== 'string' || body.wordDefinition.length > ANKI_WORD_DEFINITION_MAX_LENGTH)
  ) {
    return null;
  }

  let paragraphDraft: AnkiParagraphDraft | undefined;
  if (body.paragraphDraft !== undefined) {
    const parsed = parseAnkiParagraphDraft(body.paragraphDraft);
    if (!parsed) {
      return null;
    }
    paragraphDraft = parsed;
  }

  let wordAudio: AnkiWordAudioRequest | undefined;
  if (body.wordAudio !== undefined) {
    const parsed = parseAnkiWordAudio(body.wordAudio);
    if (!parsed) {
      return null;
    }
    wordAudio = parsed;
  }

  // profile 是契约数据：形状不合法直接 400（业务上是否适配实时模型交给 service 校验）。
  let profile: AnkiNoteTypeProfile | undefined;
  if (body.profile !== undefined) {
    const validated = validateAnkiProfile(body.profile);
    if (!validated.ok) {
      return null;
    }
    profile = validated.profile;
  }

  return {
    baseForm: body.baseForm as string,
    reading: body.reading as string,
    songId: body.songId as string,
    selectedLines: body.selectedLines as AnkiCardPayload['selectedLines'],
    ...(paragraphDraft ? { paragraphDraft } : {}),
    deckName: body.deckName as string,
    noteType: body.noteType as string,
    ankiConnectUrl: body.ankiConnectUrl as string,
    audioFilePath: body.audioFilePath as string,
    audioStartSec: body.audioStartSec as number,
    audioEndSec: body.audioEndSec as number,
    songVolumeGain: body.songVolumeGain as number,
    ...(typeof body.pos === 'string' ? { pos: body.pos } : {}),
    ...(typeof body.sourceTitle === 'string' ? { sourceTitle: body.sourceTitle } : {}),
    ...(profile ? { profile } : {}),
    ...(typeof body.syncAfterAdd === 'boolean' ? { syncAfterAdd: body.syncAfterAdd } : {}),
    ...(typeof body.videoStillTimeSec === 'number' ? { videoStillTimeSec: body.videoStillTimeSec } : {}),
    ...(wordAudio ? { wordAudio } : {}),
    ...(typeof body.wordDefinition === 'string' ? { wordDefinition: body.wordDefinition } : {})
  };
}

/** `req.url` 去掉 query：路由只认 pathname。 */
function pathnameOf(req: IncomingMessage): string {
  return (req.url ?? '').split('?')[0];
}

export async function handleAnkiCardsRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: AnkiCardsContext
): Promise<boolean> {
  if (pathnameOf(req) !== '/api/anki/cards' || req.method !== 'POST') {
    return false;
  }

  try {
    const body = await parseJsonBody(req);
    const payload = parseAnkiCardPayload(body);
    if (!payload) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'Invalid Anki card payload' }));
      return true;
    }

    if (!ctx.getDbPath()) {
      res.writeHead(200);
      res.end(JSON.stringify({ status: 'error', message: '数据库未就绪，请稍后再试' } satisfies AnkiSubmitResult));
      return true;
    }

    // 与原 IPC handler 相同的参数补全：renderer 只传 songId，媒体路径由服务端从索引库解析。
    let audioFilePath = payload.audioFilePath;
    let externalUncachedWarning: string | null = null;
    let submitContext: AnkiCardSubmitContext | undefined;
    if (isVideoSongId(payload.songId)) {
      audioFilePath = '';
      const source = await ctx.resolveVideoSource?.(payload.songId);
      submitContext = {
        videoSource: source
          ? source.kind === 'local'
            ? { kind: 'local', path: source.path }
            : { kind: 'webdav' }
          : null
      };
    } else if (!audioFilePath && payload.songId) {
      if (ctx.resolveAudioSource) {
        const source = await ctx.resolveAudioSource(payload.songId);
        if (source?.kind === 'external') {
          audioFilePath = (await ctx.resolveCachedExternalAudioPath?.(payload.songId, source.sources)) ?? '';
          if (!audioFilePath) {
            externalUncachedWarning = '该外链曲目尚未缓存，已跳过原曲音频切片';
            submitContext = { ...(submitContext ?? {}), skipSentenceAudio: true };
          }
        } else {
          audioFilePath = source?.path ?? '';
        }
      } else {
        audioFilePath = (await ctx.resolveAudioPath(payload.songId)) ?? '';
      }
    }

    const result = await ctx.submitAnkiCard({ ...payload, audioFilePath }, submitContext);
    if (externalUncachedWarning && (result.status === 'added' || result.status === 'appended')) {
      result.warnings = [...(result.warnings ?? []), externalUncachedWarning];
    }
    res.writeHead(200);
    res.end(JSON.stringify(result));
  } catch (error) {
    if (error instanceof SyntaxError) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'malformed JSON body' }));
      return true;
    }
    console.error('Anki submit error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'unknown' }));
  }

  return true;
}

/** `POST /api/anki/word-lookup` —— 打开弹窗时只读预查同词笔记与空例句槽。 */
export async function handleAnkiWordLookupRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: AnkiWordLookupContext
): Promise<boolean> {
  if (pathnameOf(req) !== '/api/anki/word-lookup' || req.method !== 'POST') {
    return false;
  }

  try {
    const body = await parseJsonBody(req);
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'Invalid Anki word lookup payload' }));
      return true;
    }
    const stringFields = ['baseForm', 'ankiConnectUrl', 'deckName', 'noteType'] as const;
    if (
      stringFields.some((field) => typeof body[field] !== 'string') ||
      !String(body.baseForm).trim() ||
      !String(body.ankiConnectUrl).trim() ||
      !String(body.deckName).trim()
    ) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'Invalid Anki word lookup payload' }));
      return true;
    }

    let profile: AnkiNoteTypeProfile | undefined;
    if (body.profile !== undefined) {
      const validated = validateAnkiProfile(body.profile);
      if (!validated.ok) {
        res.writeHead(400);
        res.end(JSON.stringify({ error: `Invalid Anki profile: ${validated.errors.join('; ')}` }));
        return true;
      }
      profile = validated.profile;
    }

    const result = await ctx.lookupAnkiWord({
      baseForm: body.baseForm as string,
      ankiConnectUrl: body.ankiConnectUrl as string,
      deckName: body.deckName as string,
      noteType: body.noteType as string,
      ...(profile ? { profile } : {})
    });
    res.writeHead(200);
    res.end(JSON.stringify(result));
  } catch (error) {
    if (error instanceof SyntaxError) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'malformed JSON body' }));
      return true;
    }
    console.error('Anki word lookup error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'unknown' }));
  }

  return true;
}

/** `GET /api/anki/profiles` —— 内置 profile 列表（只读；导入/覆盖在 renderer 本地保存）。 */
export async function handleAnkiProfilesRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: AnkiProfilesContext
): Promise<boolean> {
  if (pathnameOf(req) !== '/api/anki/profiles' || req.method !== 'GET') {
    return false;
  }

  try {
    res.writeHead(200);
    res.end(JSON.stringify(ctx.getBuiltinProfiles()));
  } catch (error) {
    console.error('Anki profiles error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'unknown' }));
  }
  return true;
}

/** `POST /api/anki/catalog {url}` —— 牌组 / 笔记类型 / 字段（设置页下拉与自动匹配的数据源）。 */
export async function handleAnkiCatalogRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: AnkiCatalogContext
): Promise<boolean> {
  if (pathnameOf(req) !== '/api/anki/catalog' || req.method !== 'POST') {
    return false;
  }

  try {
    const body = await parseJsonBody(req);
    if (typeof body.url !== 'string' || !body.url.trim()) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'Missing AnkiConnect url' }));
      return true;
    }

    const catalog = await ctx.getAnkiCatalog(body.url);
    res.writeHead(200);
    res.end(JSON.stringify(catalog));
  } catch (error) {
    if (error instanceof SyntaxError) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'malformed JSON body' }));
      return true;
    }
    console.error('Anki catalog error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'unknown' }));
  }
  return true;
}

/**
 * `POST /api/anki/profile/validate {url, profile, modelName}` —— 只读校验。
 *
 * profile **契约**非法 → 400（body 非法）；契约合法但与实时模型不适配 → 200 + `{ok:false, warnings}`。
 */
export async function handleAnkiValidateProfileRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: AnkiProfileValidationContext
): Promise<boolean> {
  if (pathnameOf(req) !== '/api/anki/profile/validate' || req.method !== 'POST') {
    return false;
  }

  try {
    const body = await parseJsonBody(req);
    if (typeof body.url !== 'string' || !body.url.trim() || typeof body.modelName !== 'string') {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'Missing AnkiConnect url or modelName' }));
      return true;
    }

    const validated = validateAnkiProfile(body.profile);
    if (!validated.ok) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: `Invalid Anki profile: ${validated.errors.join('; ')}` }));
      return true;
    }

    const result = await ctx.validateProfileAgainstModel(body.url, validated.profile, body.modelName);
    res.writeHead(200);
    res.end(JSON.stringify(result));
  } catch (error) {
    if (error instanceof SyntaxError) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'malformed JSON body' }));
      return true;
    }
    console.error('Anki profile validate error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'unknown' }));
  }
  return true;
}

/**
 * `/api/anki/ffmpeg*` —— 检测 / 一键下载 / 删除应用目录托管的 `ffmpeg`。
 */
export async function handleAnkiFfmpegRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: AnkiFfmpegContext
): Promise<boolean> {
  const pathname = pathnameOf(req);
  if (pathname === '/api/anki/ffmpeg' && req.method === 'GET') {
    try {
      const status = await ctx.getStatus();
      res.writeHead(200);
      res.end(JSON.stringify(status));
    } catch (error) {
      console.error('Anki ffmpeg status error:', error);
      res.writeHead(500);
      res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'unknown' }));
    }
    return true;
  }

  if (pathname === '/api/anki/ffmpeg/download' && req.method === 'POST') {
    const result = ctx.startDownload();
    if (result.started) {
      res.writeHead(202);
      res.end(JSON.stringify({ accepted: true }));
      return true;
    }
    if (result.reason === 'already_downloading') {
      res.writeHead(409);
      res.end(JSON.stringify({ error: 'ffmpeg download already in progress' }));
      return true;
    }
    res.writeHead(400);
    res.end(JSON.stringify({ error: 'Automatic ffmpeg download is not supported on this platform' }));
    return true;
  }

  if (pathname === '/api/anki/ffmpeg/remove' && req.method === 'POST') {
    if (ctx.isDownloading()) {
      res.writeHead(409);
      res.end(JSON.stringify({ error: 'Cannot remove ffmpeg while download is in progress' }));
      return true;
    }
    try {
      const removed = await ctx.removeManaged();
      res.writeHead(200);
      res.end(JSON.stringify(removed));
    } catch (error) {
      console.error('Anki ffmpeg remove error:', error);
      res.writeHead(500);
      res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'unknown' }));
    }
    return true;
  }

  return false;
}
