/**
 * TTS 的 HTTP 路由控制层（`/api/tts/*`）。
 *
 * 与既有 handler 同模式：纯路由 + 入参校验 + 错误码映射，业务全在
 * `services/ttsService.ts`（经 context 注入，便于脱离 Electron 单测）。
 * `/api/tts/speak` 是唯一返回非 JSON 的端点（音频字节）—— `res.writeHead`
 * 会覆盖 apiServer 前置的 `Content-Type: application/json`
 * （与 mediaHandlers 的流端点同一机制）。
 *
 * VOICEVOX 是纯连接引擎：这里没有「启动引擎」与「模型管理」路由 —
 * 引擎由用户自己启动，模型与 CPU/GPU 由官方客户端管理。
 * edge-tts 是在线引擎：同样没有 key / 代理 / 启停路由。
 */

import type { IncomingMessage, ServerResponse } from 'node:http';

import { isTtsError, type SynthesizeResult, type TtsErrorKind } from '@okashi/tts';

import {
  TTS_LANGUAGES,
  TTS_MAX_SPEAK_TEXT_LENGTH,
  isTtsLanguage,
  type TtsEnginesResponse,
  type TtsLanguage,
  type TtsStatus,
  type TtsVoicesResponse
} from '@shared/types/tts.js';

import { AnkiVoicevoxOfflineError } from '../services/ttsService.js';
import { PayloadTooLargeError, parseJsonBody } from './httpBody.js';

const ENGINES_PATH = '/api/tts/engines';
const STATUS_PATH = '/api/tts/status';
const VOICES_PATH = '/api/tts/voices';
const SPEAK_PATH = '/api/tts/speak';
const CACHE_CLEAR_PATH = '/api/tts/cache/clear';

const MAX_BODY_BYTES = 8 * 1024;
/** 整句朗读的合成文本上限（字符）来自共享契约；单词远小于此，长句防滥用。 */
const MAX_SPEAK_TEXT_LENGTH = TTS_MAX_SPEAK_TEXT_LENGTH;

export interface TtsHandlerContext {
  getEngines: (language: TtsLanguage) => Promise<TtsEnginesResponse>;
  getStatus: (language: TtsLanguage) => Promise<TtsStatus>;
  listVoices: (language: TtsLanguage) => Promise<TtsVoicesResponse>;
  speak: (language: TtsLanguage, text: string) => Promise<SynthesizeResult>;
  speakAnkiWord: (language: TtsLanguage, text: string) => Promise<SynthesizeResult>;
  clearCache: () => Promise<number>;
}

function requestUrl(req: IncomingMessage): URL {
  return new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`);
}

/** 查询参数里的 `lang`：缺省 / 非法都拒绝，不静默降级成 ja。 */
function readLanguage(url: URL): TtsLanguage | null {
  const value = url.searchParams.get('lang');
  return isTtsLanguage(value) ? value : null;
}

function sendBadRequest(res: ServerResponse, message: string): void {
  res.writeHead(400);
  res.end(JSON.stringify({ error: message }));
}

/** TtsError → HTTP 状态码：引擎离线 503（可恢复，UI 引导启动），其余 502。 */
function ttsErrorStatus(kind: TtsErrorKind): number {
  return kind === 'engine_offline' ? 503 : 502;
}

function sendTtsError(res: ServerResponse, error: unknown, fallback: string): void {
  if (res.headersSent) {
    // 响应头已发出时再 writeHead 会抛 ERR_HTTP_HEADERS_SENT，而它从 catch 内抛出会变成
    // **主进程的 UnhandledPromiseRejection**（客户端则永远等不到 body、挂到超时）。
    // 只记日志。根因（writeHead 早于 await）已在各 handler 修掉，这里是兜底。
    console.error(`${fallback}（响应头已发出，无法回错误状态码）:`, error);
    return;
  }
  if (isTtsError(error)) {
    res.writeHead(ttsErrorStatus(error.kind));
    res.end(JSON.stringify({ error: error.message, code: error.kind }));
    return;
  }
  if (error instanceof AnkiVoicevoxOfflineError) {
    res.writeHead(503);
    res.end(JSON.stringify({ error: error.message, code: 'anki_word_voicevox_offline' }));
    return;
  }
  console.error(`${fallback}:`, error);
  res.writeHead(500);
  res.end(JSON.stringify({ error: error instanceof Error ? error.message : fallback }));
}

/** 解析 JSON body 的样板（413/400 分流），失败时已回响应、返回 null。 */
async function readBody(req: IncomingMessage, res: ServerResponse): Promise<Record<string, unknown> | null> {
  try {
    return await parseJsonBody(req, MAX_BODY_BYTES);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      res.writeHead(413);
      res.end(JSON.stringify({ error: error.message }));
      return null;
    }
    if (error instanceof SyntaxError) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'malformed JSON body' }));
      return null;
    }
    throw error;
  }
}

const ALLOWED_TTS_LANGUAGES_TEXT = TTS_LANGUAGES.map((lang) => `'${lang}'`).join(', ');

/** GET /api/tts/engines：两行引擎摘要（本地 VOICEVOX / 在线 edge-tts）+ 当前 engineId。 */
export async function handleTtsEnginesRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: TtsHandlerContext
): Promise<boolean> {
  const url = requestUrl(req);
  if (url.pathname !== ENGINES_PATH || req.method !== 'GET') {
    return false;
  }
  const language = readLanguage(url);
  if (!language) {
    sendBadRequest(res, `lang query parameter must be one of: ${ALLOWED_TTS_LANGUAGES_TEXT}`);
    return true;
  }
  try {
    const engines = await ctx.getEngines(language);
    res.writeHead(200);
    res.end(JSON.stringify(engines));
  } catch (error) {
    sendTtsError(res, error, 'TTS engines read failed');
  }
  return true;
}

/** GET /api/tts/status */
export async function handleTtsStatusRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: TtsHandlerContext
): Promise<boolean> {
  const url = requestUrl(req);
  if (url.pathname !== STATUS_PATH || req.method !== 'GET') {
    return false;
  }
  const language = readLanguage(url);
  if (!language) {
    sendBadRequest(res, `lang query parameter must be one of: ${ALLOWED_TTS_LANGUAGES_TEXT}`);
    return true;
  }
  try {
    const status = await ctx.getStatus(language);
    res.writeHead(200);
    res.end(JSON.stringify(status));
  } catch (error) {
    sendTtsError(res, error, 'TTS status read failed');
  }
  return true;
}

/** GET /api/tts/voices */
export async function handleTtsVoicesRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: TtsHandlerContext
): Promise<boolean> {
  const url = requestUrl(req);
  if (url.pathname !== VOICES_PATH || req.method !== 'GET') {
    return false;
  }
  const language = readLanguage(url);
  if (!language) {
    sendBadRequest(res, `lang query parameter must be one of: ${ALLOWED_TTS_LANGUAGES_TEXT}`);
    return true;
  }
  try {
    const voices = await ctx.listVoices(language);
    res.writeHead(200);
    res.end(JSON.stringify(voices));
  } catch (error) {
    sendTtsError(res, error, 'TTS voices read failed');
  }
  return true;
}

/**
 * POST /api/tts/speak `{ lang, text, kind, purpose? }` → 音频字节（Content-Type 来自合成结果的 mimeType：
 * VOICEVOX `audio/wav` / edge `audio/mpeg`）。
 * 缓存命中直发；引擎离线 503 + `{ error, code }`（renderer 据此置灰/提示）。
 * `purpose: 'anki-word'` 走 Anki 单词音频路径（Edge 有限重试；VOICEVOX 离线返回专用 code）。
 */
export async function handleTtsSpeakRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: TtsHandlerContext
): Promise<boolean> {
  if (requestUrl(req).pathname !== SPEAK_PATH || req.method !== 'POST') {
    return false;
  }
  try {
    const body = await readBody(req, res);
    if (body === null) {
      return true;
    }
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    const language = body.lang;
    if (!isTtsLanguage(language)) {
      sendBadRequest(res, `lang must be one of: ${ALLOWED_TTS_LANGUAGES_TEXT}`);
      return true;
    }
    // kind 只约束调用方传什么文本（word = reading 假名 / line = 原文）；
    // 合成与缓存键不含 kind（同文本同声音同语速即同一份音频），这里只做校验。
    const kind: unknown = body.kind;
    if (!text) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'text must be a non-empty string' }));
      return true;
    }
    if (text.length > MAX_SPEAK_TEXT_LENGTH) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: `text too long (max ${MAX_SPEAK_TEXT_LENGTH} chars)` }));
      return true;
    }
    if (kind !== 'word' && kind !== 'line') {
      res.writeHead(400);
      res.end(JSON.stringify({ error: "kind must be 'word' or 'line'" }));
      return true;
    }
    const purpose = body.purpose;
    if (purpose !== undefined && purpose !== 'anki-word') {
      res.writeHead(400);
      res.end(JSON.stringify({ error: "purpose must be 'anki-word' when provided" }));
      return true;
    }

    const audio = purpose === 'anki-word' ? await ctx.speakAnkiWord(language, text) : await ctx.speak(language, text);
    res.writeHead(200, {
      'Content-Type': audio.mimeType,
      'Content-Length': String(audio.data.byteLength),
      'Cache-Control': 'no-store'
    });
    res.end(audio.data);
  } catch (error) {
    sendTtsError(res, error, 'TTS speak failed');
  }
  return true;
}

/** POST /api/tts/cache/clear：清空合成缓存。 */
export async function handleTtsCacheClearRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: TtsHandlerContext
): Promise<boolean> {
  if (requestUrl(req).pathname !== CACHE_CLEAR_PATH || req.method !== 'POST') {
    return false;
  }
  try {
    const removed = await ctx.clearCache();
    res.writeHead(200);
    res.end(JSON.stringify({ removed }));
  } catch (error) {
    sendTtsError(res, error, 'TTS cache clear failed');
  }
  return true;
}
