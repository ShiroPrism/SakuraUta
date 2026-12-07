/**
 * 网易云账号连接的 HTTP 端点（Trellis `10-16-netease-account-login`；ADR-0045）——**纯 transport**：
 * 只做参数校验 / 状态码 / 写响应；会话与任务逻辑全在 services（ADR-0038 决策 4）。
 *
 * | 方法/路径 | 成功 | 失败 |
 * | --- | --- | --- |
 * | `GET /api/netease-auth/status` | 200 `NeteaseAuthStatusResponse` | — |
 * | `POST /api/netease-auth/qr` | 200 `{key,svg}` | 502 上游失败 |
 * | `GET /api/netease-auth/qr-status?key=` | 200 `{status,profile?}` | 400 缺参 / 502 |
 * | `POST /api/netease-auth/refresh` | 200 `NeteaseAuthStatusResponse` | 502 上游失败 |
 * | `POST /api/netease-auth/logout` | 200 `{ok:true}` | — |
 * | `GET /api/netease-auth/playlists` | 200 `NeteaseAuthPlaylistsResponse` | 401 未登录 / 502 |
 * | `POST /api/netease-auth/import` `{kind,playlistId?,name?}` | 200 `{started:true}` | 400 / 401 / 409 忙 / 502 |
 * | `GET /api/netease-auth/avatar` | 200 图片字节 | 404 无头像 |
 *
 * ⚠️ 响应体**永不含会话 cookie**（凭据只进 Main）。
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Readable } from 'node:stream';

import type {
  NeteaseAuthPlaylistsResponse,
  NeteaseAuthQrStatusResponse,
  NeteaseAuthStatusResponse
} from '@shared/types/neteaseAuth.js';

import { NeteaseAuthRequiredError } from '../services/neteaseSessionService.js';
import { NeteaseSessionError } from '@okashi/music-import';
import { PayloadTooLargeError, parseJsonBody } from './httpBody.js';
import { pipeUpstreamToResponse } from './mediaHandlers.js';

const AUTH_BODY_MAX_BYTES = 8 * 1024;

export interface NeteaseAuthImportInput {
  kind: 'liked' | 'playlist';
  playlistId?: string;
  name?: string;
}

export type NeteaseAuthImportResult =
  { ok: true } | { ok: false; code: 'busy' | 'needs_login' | 'bad_input'; message: string };

export interface NeteaseAuthHandlerContext {
  getStatus: () => NeteaseAuthStatusResponse;
  startQr: () => Promise<{ key: string; svg: string }>;
  pollQr: (key: string) => Promise<NeteaseAuthQrStatusResponse>;
  refresh: () => Promise<NeteaseAuthStatusResponse>;
  logout: () => Promise<void>;
  listPlaylists: () => Promise<NeteaseAuthPlaylistsResponse>;
  startImport: (input: NeteaseAuthImportInput) => NeteaseAuthImportResult;
  openAvatar: () => Promise<{ contentType: string; contentLength?: number; body: Readable } | null>;
}

function writeJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  res.writeHead(statusCode);
  res.end(JSON.stringify(payload));
}

function writeUpstreamError(res: ServerResponse, label: string, error: unknown): void {
  if (error instanceof NeteaseAuthRequiredError) {
    writeJson(res, 401, { error: error.message });
    return;
  }
  if (error instanceof NeteaseSessionError) {
    console.error(`${label}:`, error.message);
    writeJson(res, 502, { error: error.message });
    return;
  }
  console.error(`${label}:`, error);
  writeJson(res, 500, { error: `${label}失败` });
}

export async function handleNeteaseAuthStatusRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: NeteaseAuthHandlerContext
): Promise<boolean> {
  if (req.url !== '/api/netease-auth/status' || req.method !== 'GET') {
    return false;
  }
  writeJson(res, 200, ctx.getStatus());
  return true;
}

export async function handleNeteaseAuthQrRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: NeteaseAuthHandlerContext
): Promise<boolean> {
  if (req.url !== '/api/netease-auth/qr' || req.method !== 'POST') {
    return false;
  }
  try {
    writeJson(res, 200, await ctx.startQr());
  } catch (error) {
    writeUpstreamError(res, '获取登录二维码', error);
  }
  return true;
}

export async function handleNeteaseAuthQrStatusRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: NeteaseAuthHandlerContext
): Promise<boolean> {
  if (!req.url?.startsWith('/api/netease-auth/qr-status') || req.method !== 'GET') {
    return false;
  }
  const url = new URL(req.url, `http://${req.headers.host}`);
  const key = url.searchParams.get('key') ?? '';
  if (!key) {
    writeJson(res, 400, { error: '缺少 key 参数' });
    return true;
  }
  try {
    writeJson(res, 200, await ctx.pollQr(key));
  } catch (error) {
    writeUpstreamError(res, '扫码状态轮询', error);
  }
  return true;
}

export async function handleNeteaseAuthRefreshRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: NeteaseAuthHandlerContext
): Promise<boolean> {
  if (req.url !== '/api/netease-auth/refresh' || req.method !== 'POST') {
    return false;
  }
  try {
    writeJson(res, 200, await ctx.refresh());
  } catch (error) {
    writeUpstreamError(res, '登录态校验', error);
  }
  return true;
}

export async function handleNeteaseAuthLogoutRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: NeteaseAuthHandlerContext
): Promise<boolean> {
  if (req.url !== '/api/netease-auth/logout' || req.method !== 'POST') {
    return false;
  }
  try {
    await ctx.logout();
    writeJson(res, 200, { ok: true });
  } catch (error) {
    writeUpstreamError(res, '退出登录', error);
  }
  return true;
}

export async function handleNeteaseAuthPlaylistsRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: NeteaseAuthHandlerContext
): Promise<boolean> {
  if (req.url !== '/api/netease-auth/playlists' || req.method !== 'GET') {
    return false;
  }
  try {
    writeJson(res, 200, await ctx.listPlaylists());
  } catch (error) {
    writeUpstreamError(res, '账号歌单读取', error);
  }
  return true;
}

export async function handleNeteaseAuthImportRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: NeteaseAuthHandlerContext
): Promise<boolean> {
  if (req.url !== '/api/netease-auth/import' || req.method !== 'POST') {
    return false;
  }

  let body: Record<string, unknown>;
  try {
    body = await parseJsonBody(req, AUTH_BODY_MAX_BYTES);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      writeJson(res, 413, { error: error.message });
      return true;
    }
    if (error instanceof SyntaxError) {
      writeJson(res, 400, { error: 'malformed JSON body' });
      return true;
    }
    throw error;
  }

  const kind = body.kind;
  if (kind !== 'liked' && kind !== 'playlist') {
    writeJson(res, 400, { error: 'kind 必须是 liked 或 playlist' });
    return true;
  }
  const rawPlaylistId = body.playlistId;
  let playlistId: string | undefined;
  if (rawPlaylistId !== undefined) {
    if (typeof rawPlaylistId !== 'string' || !/^\d{1,20}$/.test(rawPlaylistId)) {
      writeJson(res, 400, { error: 'playlistId 必须是数字字符串' });
      return true;
    }
    playlistId = rawPlaylistId;
  }
  if (kind === 'playlist' && !playlistId) {
    writeJson(res, 400, { error: 'playlist 导入需要 playlistId' });
    return true;
  }
  const rawName = body.name;
  let name: string | undefined;
  if (rawName !== undefined) {
    if (typeof rawName !== 'string' || rawName.length > 200) {
      writeJson(res, 400, { error: 'name 非法' });
      return true;
    }
    name = rawName.trim() || undefined;
  }

  const result = ctx.startImport({ kind, ...(playlistId ? { playlistId } : {}), ...(name ? { name } : {}) });
  if (!result.ok) {
    const status = result.code === 'busy' ? 409 : result.code === 'needs_login' ? 401 : 400;
    writeJson(res, status, { error: result.message });
    return true;
  }
  writeJson(res, 200, { started: true });
  return true;
}

export async function handleNeteaseAuthAvatarRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: NeteaseAuthHandlerContext
): Promise<boolean> {
  // Renderer 会在 URL 上带 `v=<uid>` 作为头像缓存键；路径判定必须忽略查询串。
  const pathname = new URL(req.url ?? '', 'http://local').pathname;
  if (pathname !== '/api/netease-auth/avatar' || req.method !== 'GET') {
    return false;
  }
  try {
    const stream = await ctx.openAvatar();
    if (!stream) {
      writeJson(res, 404, { error: '暂无头像' });
      return true;
    }
    pipeUpstreamToResponse(
      { body: stream.body, abort: () => stream.body.destroy() },
      res,
      200,
      {
        'Content-Type': stream.contentType,
        ...(stream.contentLength !== undefined ? { 'Content-Length': String(stream.contentLength) } : {})
      },
      '[netease-auth] 头像响应失败'
    );
  } catch (error) {
    // 头像失败不阻断任何功能（面板给占位）。
    console.warn('[netease-auth] 头像响应失败：', error instanceof Error ? error.message : error);
    if (!res.headersSent) {
      writeJson(res, 404, { error: '暂无头像' });
    } else {
      res.end();
    }
  }
  return true;
}
