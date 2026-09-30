/**
 * TTS 的 HTTP 路由控制层（`/api/tts/*`）。
 *
 * 与既有 handler 同模式：纯路由 + 入参校验 + 错误码映射，业务全在
 * `services/ttsService.ts`（经 context 注入，便于脱离 Electron 单测）。
 * `/api/tts/speak` 是唯一返回非 JSON（`audio/wav`）的端点 ——
 * `res.writeHead` 会覆盖 apiServer 前置的 `Content-Type: application/json`
 * （与 mediaHandlers 的流端点同一机制）。
 */

import type { IncomingMessage, ServerResponse } from 'node:http';

import { isTtsError, type TtsErrorKind } from '@okashi/tts';

import type { TtsModelRestartResponse, TtsModelsResponse, TtsStatus, TtsVoicesResponse } from '@shared/types/tts.js';
import { PayloadTooLargeError, parseJsonBody } from './httpBody.js';

const STATUS_PATH = '/api/tts/status';
const VOICES_PATH = '/api/tts/voices';
const SPEAK_PATH = '/api/tts/speak';
const ENGINE_START_PATH = '/api/tts/engine/start';
const MODELS_PATH = '/api/tts/models';
const MODELS_INSTALL_PATH = '/api/tts/models/install';
const MODELS_IMPORT_PATH = '/api/tts/models/import';
const MODELS_RESTART_PATH = '/api/tts/models/restart-engine';
const MODELS_ROLLBACK_PATH = '/api/tts/models/rollback';
const CACHE_CLEAR_PATH = '/api/tts/cache/clear';

const MAX_BODY_BYTES = 8 * 1024;
/** 整句朗读的合成文本上限（字符）；单词远小于此，长句防滥用。 */
const MAX_SPEAK_TEXT_LENGTH = 500;

export interface TtsHandlerContext {
  getStatus: () => Promise<TtsStatus>;
  listVoices: () => Promise<TtsVoicesResponse>;
  speak: (text: string) => Promise<Buffer>;
  startEngine: () => Promise<TtsStatus>;
  getModels: () => Promise<TtsModelsResponse>;
  startModelInstall: (name: string) => { started: boolean; reason?: string };
  isInstalling: () => boolean;
  importModel: (sourcePath: string) => Promise<{ installedPath: string; sha256: string }>;
  restartEngine: () => Promise<TtsModelRestartResponse>;
  rollbackModel: (name: string) => Promise<TtsModelRestartResponse>;
  clearCache: () => Promise<number>;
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

/** GET /api/tts/status */
export async function handleTtsStatusRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: TtsHandlerContext
): Promise<boolean> {
  if (req.url !== STATUS_PATH || req.method !== 'GET') {
    return false;
  }
  try {
    const status = await ctx.getStatus();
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
  if (req.url !== VOICES_PATH || req.method !== 'GET') {
    return false;
  }
  try {
    const voices = await ctx.listVoices();
    res.writeHead(200);
    res.end(JSON.stringify(voices));
  } catch (error) {
    sendTtsError(res, error, 'TTS voices read failed');
  }
  return true;
}

/**
 * POST /api/tts/speak `{ text, kind }` → `audio/wav`。
 * 缓存命中直发；引擎离线 503 + `{ error, code }`（renderer 据此置灰/提示）。
 */
export async function handleTtsSpeakRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: TtsHandlerContext
): Promise<boolean> {
  if (req.url !== SPEAK_PATH || req.method !== 'POST') {
    return false;
  }
  try {
    const body = await readBody(req, res);
    if (body === null) {
      return true;
    }
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    // kind 只约束调用方传什么文本（word = reading 假名 / line = 原文）；
    // 合成与缓存键不含 kind（同文本同声线同语速即同一份音频），这里只做校验。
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

    const wav = await ctx.speak(text);
    res.writeHead(200, {
      'Content-Type': 'audio/wav',
      'Content-Length': String(wav.byteLength),
      'Cache-Control': 'no-store'
    });
    res.end(wav);
  } catch (error) {
    sendTtsError(res, error, 'TTS speak failed');
  }
  return true;
}

/** POST /api/tts/engine/start：代启动引擎（spawn + 轮询上线），返回启动后状态。 */
export async function handleTtsEngineStartRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: TtsHandlerContext
): Promise<boolean> {
  if (req.url !== ENGINE_START_PATH || req.method !== 'POST') {
    return false;
  }
  try {
    const started = await ctx.startEngine();
    res.writeHead(200);
    res.end(JSON.stringify(started));
  } catch (error) {
    sendTtsError(res, error, 'TTS engine start failed');
  }
  return true;
}

/** GET /api/tts/models：三态清单 + 安装进度快照（下载进度靠它轮询）。 */
export async function handleTtsModelsRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: TtsHandlerContext
): Promise<boolean> {
  if (req.url !== MODELS_PATH || req.method !== 'GET') {
    return false;
  }
  try {
    const models = await ctx.getModels();
    res.writeHead(200);
    res.end(JSON.stringify(models));
  } catch (error) {
    sendTtsError(res, error, 'TTS models read failed');
  }
  return true;
}

/**
 * POST /api/tts/models/install `{ name }`：启动下载，**立即返回**。
 * 下载是分钟级长任务（60–130MB），进度由上面的状态端点轮询 ——
 * 与分词词典下载同一种模式，不引入第二套进度机制。
 */
export async function handleTtsModelInstallRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: TtsHandlerContext
): Promise<boolean> {
  if (req.url !== MODELS_INSTALL_PATH || req.method !== 'POST') {
    return false;
  }
  try {
    const body = await readBody(req, res);
    if (body === null) {
      return true;
    }
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'name must be a non-empty string' }));
      return true;
    }

    const result = ctx.startModelInstall(name);
    if (!result.started) {
      const status = ctx.isInstalling() ? 409 : 400;
      res.writeHead(status);
      res.end(JSON.stringify({ error: result.reason ?? '无法开始安装' }));
      return true;
    }

    res.writeHead(202);
    res.end(JSON.stringify({ started: true, name }));
  } catch (error) {
    sendTtsError(res, error, 'TTS model install failed');
  }
  return true;
}

/** POST /api/tts/models/import `{ path }`：导入本地 .vvm（同步小任务，直接回结果）。 */
export async function handleTtsModelImportRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: TtsHandlerContext
): Promise<boolean> {
  if (req.url !== MODELS_IMPORT_PATH || req.method !== 'POST') {
    return false;
  }
  try {
    const body = await readBody(req, res);
    if (body === null) {
      return true;
    }
    const sourcePath = typeof body.path === 'string' ? body.path.trim() : '';
    if (!sourcePath) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'path must be a non-empty string' }));
      return true;
    }

    const result = await ctx.importModel(sourcePath);
    res.writeHead(200);
    res.end(JSON.stringify(result));
  } catch (error) {
    sendTtsError(res, error, 'TTS model import failed');
  }
  return true;
}

/**
 * POST /api/tts/models/restart-engine：模型安装后重启引擎使其生效。
 * 我们执行的重启跟着 `/speakers` 健康检查；失败自动回滚（响应形状见
 * `TtsModelRestartResponse`：restarted / restart_required / rolled_back / engine_broken）。
 */
export async function handleTtsModelRestartEngineRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: TtsHandlerContext
): Promise<boolean> {
  if (req.url !== MODELS_RESTART_PATH || req.method !== 'POST') {
    return false;
  }
  try {
    const result = await ctx.restartEngine();
    res.writeHead(200);
    res.end(JSON.stringify(result));
  } catch (error) {
    sendTtsError(res, error, 'TTS engine restart failed');
  }
  return true;
}

/**
 * POST /api/tts/models/rollback `{ name }`：把一个模型从引擎 model/ 移进
 * `data/tts-models/quarantine/`（保留不删）；引擎归本进程时顺带重启 + 健康检查。
 * 给「用户自启引擎手动重启后角色列表异常」的恢复路径用（ADR-0037 决策 5）。
 */
export async function handleTtsModelRollbackRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: TtsHandlerContext
): Promise<boolean> {
  if (req.url !== MODELS_ROLLBACK_PATH || req.method !== 'POST') {
    return false;
  }
  try {
    const body = await readBody(req, res);
    if (body === null) {
      return true;
    }
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.includes('/') || name.includes('\\') || name.includes('..')) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'name must be a bare .vvm file name' }));
      return true;
    }

    const result = await ctx.rollbackModel(name);
    res.writeHead(200);
    res.end(JSON.stringify(result));
  } catch (error) {
    sendTtsError(res, error, 'TTS model rollback failed');
  }
  return true;
}

/** POST /api/tts/cache/clear：清空合成缓存。 */
export async function handleTtsCacheClearRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: TtsHandlerContext
): Promise<boolean> {
  if (req.url !== CACHE_CLEAR_PATH || req.method !== 'POST') {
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
