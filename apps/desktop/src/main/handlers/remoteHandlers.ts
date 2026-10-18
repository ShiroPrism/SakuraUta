import type { IncomingMessage, ServerResponse } from 'node:http';

import type { RemoteDownloadStatus } from '@shared/types/remote.js';

import type { RemotePlaylistDetail, RemotePlaylistSummary } from '../services/remoteLibraryService.js';
import type { SyncStartResult } from '../services/importService.js';
import type { DeleteRemotePlaylistOutcome } from '../services/remotePlaylistService.js';
import { PayloadTooLargeError, parseJsonBody } from './httpBody.js';

/**
 * 远程目录的 HTTP 端点（ADR-0042）——**纯 transport**：
 * 只做参数校验 / 状态码 / 写响应；取数与任务生命周期在 services。
 *
 * | 方法/路径 | 成功 | 失败 |
 * | --- | --- | --- |
 * | `GET /api/remote-playlists` | 200 `{playlists}` | — |
 * | `GET /api/remote-playlists/detail?id=<rowId>` | 200 `RemotePlaylistDetail` | 400 非法 id / 404 不存在 |
 * | `DELETE /api/remote-playlists?id=<rowId>` | 200 `{deleted,removedTracks,retainedTracks}` | 400 / 404 / 409 忙 / 423 写锁被占 / 500 |
 * | `POST /api/remote-playlists/sync` `{id}` | 200 `{started:true}` | 400 / 404 不存在 / 409 忙 |
 * | `POST /api/remote-playlists/download` `{playlistId,songIds?}` | 200 `{started:true,total}` | 400 / 404 / 409 |
 * | `GET /api/remote-playlists/download-status` | 200 `RemoteDownloadStatus` | — |
 * | `POST /api/remote-playlists/download-cancel` | 200 `{cancelled:boolean}` | — |
 */

const REMOTE_BODY_MAX_BYTES = 8 * 1024;

export interface RemotePlaylistHandlerContext {
  listPlaylists: () => RemotePlaylistSummary[];
  getPlaylistDetail: (playlistId: number) => RemotePlaylistDetail | null;
  deletePlaylist: (playlistId: number) => Promise<DeleteRemotePlaylistOutcome>;
  syncPlaylist: (playlistId: number) => SyncStartResult;
  startDownload: (input: {
    playlistId: number;
    songIds?: string[];
  }) => Promise<
    { ok: true; total: number } | { ok: false; code: 'not_found' | 'busy' | 'empty' | 'failed'; message: string }
  >;
  getDownloadStatus: () => RemoteDownloadStatus;
  cancelDownload: () => boolean;
}

function writeJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  res.writeHead(statusCode);
  res.end(JSON.stringify(payload));
}

export async function handleRemotePlaylistsRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: RemotePlaylistHandlerContext
): Promise<boolean> {
  if (req.url !== '/api/remote-playlists' || req.method !== 'GET') {
    return false;
  }

  try {
    writeJson(res, 200, { playlists: ctx.listPlaylists() });
  } catch (error) {
    console.error('Remote playlists error:', error);
    writeJson(res, 500, { error: '远程歌单列表读取失败' });
  }

  return true;
}

export async function handleRemotePlaylistDetailRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: RemotePlaylistHandlerContext
): Promise<boolean> {
  if (!req.url?.startsWith('/api/remote-playlists/detail') || req.method !== 'GET') {
    return false;
  }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const playlistId = Number(url.searchParams.get('id') ?? '');
  if (!Number.isInteger(playlistId) || playlistId <= 0) {
    writeJson(res, 400, { error: '缺少合法的 id 参数' });
    return true;
  }

  try {
    const detail = ctx.getPlaylistDetail(playlistId);
    if (!detail) {
      writeJson(res, 404, { error: '在线歌单不存在' });
      return true;
    }
    writeJson(res, 200, detail);
  } catch (error) {
    console.error('Remote playlist detail error:', error);
    writeJson(res, 500, { error: '在线歌单详情读取失败' });
  }

  return true;
}

/** `DELETE /api/remote-playlists?id=<rowId>`：删除在线歌单记录（不删本地文件）。 */
export async function handleRemotePlaylistDeleteRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: RemotePlaylistHandlerContext
): Promise<boolean> {
  const url = new URL(req.url ?? '', `http://${req.headers.host ?? '127.0.0.1'}`);
  if (url.pathname !== '/api/remote-playlists' || req.method !== 'DELETE') {
    return false;
  }

  const playlistId = Number(url.searchParams.get('id') ?? '');
  if (!Number.isInteger(playlistId) || playlistId <= 0) {
    writeJson(res, 400, { error: '缺少合法的 id 参数' });
    return true;
  }

  let result: DeleteRemotePlaylistOutcome;
  try {
    result = await ctx.deletePlaylist(playlistId);
  } catch (error) {
    console.error('Remote playlist delete handler error:', error);
    writeJson(res, 500, { error: error instanceof Error ? error.message : '删除在线歌单失败' });
    return true;
  }
  if (!result.ok) {
    const status =
      result.code === 'not_found' ? 404 : result.code === 'busy' ? 409 : result.code === 'locked' ? 423 : 500;
    writeJson(res, status, { error: result.message });
    return true;
  }

  writeJson(res, 200, {
    deleted: true,
    removedTracks: result.removedTracks,
    retainedTracks: result.retainedTracks
  });
  return true;
}

async function readBodyOrFail(
  req: IncomingMessage,
  res: ServerResponse
): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false }> {
  try {
    const body = await parseJsonBody(req, REMOTE_BODY_MAX_BYTES);
    return { ok: true, body };
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      writeJson(res, 413, { error: error.message });
      return { ok: false };
    }
    if (error instanceof SyntaxError) {
      writeJson(res, 400, { error: 'malformed JSON body' });
      return { ok: false };
    }
    throw error;
  }
}

/** `POST /api/remote-playlists/sync` `{id}`：手动同步入口（批 2）。 */
export async function handleRemotePlaylistSyncRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: RemotePlaylistHandlerContext
): Promise<boolean> {
  if (req.url !== '/api/remote-playlists/sync' || req.method !== 'POST') {
    return false;
  }

  const parsed = await readBodyOrFail(req, res);
  if (!parsed.ok) {
    return true;
  }
  const playlistId = Number(parsed.body.id);
  if (!Number.isInteger(playlistId) || playlistId <= 0) {
    writeJson(res, 400, { error: '缺少合法的 id 参数' });
    return true;
  }

  const result = ctx.syncPlaylist(playlistId);
  if (!result.ok) {
    const status = result.code === 'busy' ? 409 : result.code === 'needs_login' ? 401 : 404;
    writeJson(res, status, { error: result.message });
    return true;
  }
  writeJson(res, 200, { started: true });
  return true;
}

/** `POST /api/remote-playlists/download` `{playlistId,songIds?}`：单曲 / 整单下载（批 2）。 */
export async function handleRemotePlaylistDownloadRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: RemotePlaylistHandlerContext
): Promise<boolean> {
  if (req.url !== '/api/remote-playlists/download' || req.method !== 'POST') {
    return false;
  }

  const parsed = await readBodyOrFail(req, res);
  if (!parsed.ok) {
    return true;
  }
  const playlistId = Number(parsed.body.playlistId);
  if (!Number.isInteger(playlistId) || playlistId <= 0) {
    writeJson(res, 400, { error: '缺少合法的 playlistId 参数' });
    return true;
  }
  const rawSongIds = parsed.body.songIds;
  let songIds: string[] | undefined;
  if (rawSongIds !== undefined) {
    if (!Array.isArray(rawSongIds) || rawSongIds.some((value) => typeof value !== 'string')) {
      writeJson(res, 400, { error: 'songIds 必须是字符串数组' });
      return true;
    }
    songIds = rawSongIds as string[];
  }

  const result = await ctx.startDownload({ playlistId, songIds });
  if (!result.ok) {
    const status = result.code === 'busy' ? 409 : result.code === 'not_found' ? 404 : 400;
    writeJson(res, status, { error: result.message });
    return true;
  }
  writeJson(res, 200, { started: true, total: result.total });
  return true;
}

/** `GET /api/remote-playlists/download-status`：下载进度轮询（批 2）。 */
export async function handleRemoteDownloadStatusRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: RemotePlaylistHandlerContext
): Promise<boolean> {
  if (req.url !== '/api/remote-playlists/download-status' || req.method !== 'GET') {
    return false;
  }

  writeJson(res, 200, ctx.getDownloadStatus());
  return true;
}

/** `POST /api/remote-playlists/download-cancel`：取消在飞下载（批 2）。 */
export async function handleRemoteDownloadCancelRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: RemotePlaylistHandlerContext
): Promise<boolean> {
  if (req.url !== '/api/remote-playlists/download-cancel' || req.method !== 'POST') {
    return false;
  }

  writeJson(res, 200, { cancelled: ctx.cancelDownload() });
  return true;
}
