import type { IncomingMessage, ServerResponse } from 'node:http';

import { ImportError } from '@okashi/music-import';
import type { ImportProgress } from '@okashi/music-import';

import type { ImportPreviewResult } from '../services/importService.js';
import { PayloadTooLargeError, parseJsonBody } from './httpBody.js';

/**
 * 外部歌单导入的 4 条 HTTP 端点（design.md §7）——**纯 transport**：
 * 只做形状校验 / 状态码 / 写响应，任务生命周期在 `services/importService.ts`。
 *
 * | 方法/路径 | 请求 | 成功 | 失败 |
 * | --- | --- | --- | --- |
 * | `POST /api/import/preview` | `{url}` | 200 `ImportPreviewResult` | 400 坏输入 / 502 拉取失败 / 409 有任务在跑 |
 * | `POST /api/import/start` | 无 body | 200 `{started:true}` | 400 无预览 / 409 运行中 |
 * | `GET /api/import/status` | — | 200 `ImportProgress` | — |
 * | `POST /api/import/cancel` | — | 200 `{cancelled:boolean}` | — |
 *
 * 失败响应体一律 `{error}`。逐曲失败只进 progress.results（由 service 承载），本层不感知。
 */

const IMPORT_PREVIEW_MAX_BODY_BYTES = 4 * 1024;

export interface ImportHandlerContext {
  isRunning: () => boolean;
  hasPreview: () => boolean;
  preview: (url: string) => Promise<ImportPreviewResult>;
  start: () => void;
  getStatus: () => ImportProgress;
  cancel: () => boolean;
}

function writeJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  res.writeHead(statusCode);
  res.end(JSON.stringify(payload));
}

export async function handleImportPreviewRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ImportHandlerContext
): Promise<boolean> {
  if (req.url !== '/api/import/preview' || req.method !== 'POST') {
    return false;
  }

  if (ctx.isRunning()) {
    writeJson(res, 409, { error: '已有导入任务正在运行' });
    return true;
  }

  try {
    const body = await parseJsonBody(req, IMPORT_PREVIEW_MAX_BODY_BYTES);
    const url = typeof body.url === 'string' ? body.url.trim() : '';
    if (!url) {
      writeJson(res, 400, { error: '缺少歌单链接或 ID' });
      return true;
    }

    const result = await ctx.preview(url);
    writeJson(res, 200, result);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      writeJson(res, 413, { error: error.message });
      return true;
    }
    if (error instanceof SyntaxError) {
      writeJson(res, 400, { error: 'malformed JSON body' });
      return true;
    }
    if (error instanceof ImportError && error.code === 'bad_input') {
      writeJson(res, 400, { error: error.message });
      return true;
    }
    console.error('Import preview error:', error);
    writeJson(res, 502, { error: error instanceof Error ? error.message : '歌单拉取失败' });
  }

  return true;
}

export async function handleImportStartRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ImportHandlerContext
): Promise<boolean> {
  if (req.url !== '/api/import/start' || req.method !== 'POST') {
    return false;
  }

  if (ctx.isRunning()) {
    writeJson(res, 409, { error: '已有导入任务正在运行' });
    return true;
  }
  if (!ctx.hasPreview()) {
    writeJson(res, 400, { error: '请先预览歌单' });
    return true;
  }

  ctx.start();
  writeJson(res, 200, { started: true });
  return true;
}

export async function handleImportStatusRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ImportHandlerContext
): Promise<boolean> {
  if (req.url !== '/api/import/status' || req.method !== 'GET') {
    return false;
  }

  writeJson(res, 200, ctx.getStatus());
  return true;
}

export async function handleImportCancelRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ImportHandlerContext
): Promise<boolean> {
  if (req.url !== '/api/import/cancel' || req.method !== 'POST') {
    return false;
  }

  writeJson(res, 200, { cancelled: ctx.cancel() });
  return true;
}
