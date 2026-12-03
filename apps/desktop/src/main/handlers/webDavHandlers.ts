import type { IncomingMessage, ServerResponse } from 'node:http';

import { WebDavError, isIndexWriteLockedError } from '@okashi/indexer';
import type {
  WebDavConnectionRef,
  WebDavConnectionSaveInput,
  WebDavConnectionStatusView,
  WebDavConnectionView,
  WebDavDirectoryInput,
  WebDavDirectoryListing,
  WebDavTestResult
} from '@shared/types/webdav.js';

import { WebDavConflictError, WebDavValidationError } from '../services/webDavValidationError.js';
import { PayloadTooLargeError, parseJsonBody } from './httpBody.js';

const WEBDAV_BODY_LIMIT = 512 * 1024;

export interface WebDavHandlerContext {
  testConnection: (input: WebDavConnectionRef) => Promise<WebDavTestResult>;
  listDirectory: (input: WebDavDirectoryInput) => Promise<WebDavDirectoryListing>;
  preflight: (connectionId: string) => Promise<WebDavConnectionStatusView>;
  saveConnection: (input: WebDavConnectionSaveInput) => Promise<WebDavConnectionView>;
  removeConnection: (connectionId: string) => Promise<void>;
  isIndexBusy: () => boolean;
}

function statusForError(error: unknown): number {
  if (error instanceof WebDavError) {
    if (error.code === 'auth') return 401;
    if (error.code === 'not_found') return 404;
    if (error.code === 'timeout') return 408;
    if (error.code === 'cancelled') return 499;
    if (error.code === 'range_ignored' || error.code === 'range_not_satisfiable') return 416;
  }
  return 502;
}

function codeForWebDavError(error: unknown): string {
  if (error instanceof WebDavError) {
    if (error.code === 'auth') return 'webdav_auth_failed';
    if (error.code === 'not_found') return 'webdav_not_found';
    if (error.code === 'timeout') return 'webdav_timeout';
    if (error.code === 'cancelled') return 'webdav_cancelled';
  }
  return 'webdav_unreachable';
}

function writeJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status).end(JSON.stringify(payload));
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const body = await parseJsonBody(req, WEBDAV_BODY_LIMIT);
  return typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {};
}

function hasConnectionRefShape(body: Record<string, unknown>): boolean {
  const optionalString = (value: unknown) => value === undefined || typeof value === 'string';
  return (
    optionalString(body.connectionId) &&
    optionalString(body.baseUrl) &&
    optionalString(body.username) &&
    optionalString(body.password)
  );
}

function requestUrl(req: IncomingMessage): URL {
  return new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`);
}

function handleBodyError(res: ServerResponse, error: unknown): boolean {
  if (error instanceof PayloadTooLargeError) {
    writeJson(res, 413, { error: error.message });
    return true;
  }
  if (error instanceof SyntaxError) {
    writeJson(res, 400, { error: 'malformed JSON body' });
    return true;
  }
  return false;
}

export async function handleWebDavTestRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WebDavHandlerContext
): Promise<boolean> {
  if (req.url !== '/api/webdav/test' || req.method !== 'POST') {
    return false;
  }
  try {
    const body = await readBody(req);
    if (!hasConnectionRefShape(body)) {
      writeJson(res, 400, { error: 'invalid WebDAV connection payload' });
      return true;
    }
    const result = await ctx.testConnection(body as unknown as WebDavConnectionRef);
    writeJson(res, 200, result);
  } catch (error) {
    if (handleBodyError(res, error)) {
      return true;
    }
    writeJson(res, 500, { error: 'WebDAV test failed' });
  }
  return true;
}

export async function handleWebDavListRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WebDavHandlerContext
): Promise<boolean> {
  if (req.url !== '/api/webdav/list' || req.method !== 'POST') {
    return false;
  }
  try {
    const body = await readBody(req);
    if (!hasConnectionRefShape(body) || typeof body.path !== 'string') {
      writeJson(res, 400, { error: 'invalid WebDAV directory payload' });
      return true;
    }
    const directory = await ctx.listDirectory(body as unknown as WebDavDirectoryInput);
    writeJson(res, 200, directory);
  } catch (error) {
    if (handleBodyError(res, error)) {
      return true;
    }
    if (error instanceof WebDavValidationError) {
      writeJson(res, 400, { error: error.message, code: 'webdav_validation_failed' });
      return true;
    }
    writeJson(res, statusForError(error), {
      error: error instanceof Error ? error.message : 'WebDAV list failed',
      code: codeForWebDavError(error)
    });
  }
  return true;
}

export async function handleWebDavPreflightRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WebDavHandlerContext
): Promise<boolean> {
  if (req.url !== '/api/webdav/preflight' || req.method !== 'POST') {
    return false;
  }
  try {
    const body = await readBody(req);
    if (typeof body.connectionId !== 'string' || !body.connectionId.trim()) {
      writeJson(res, 400, { error: 'connectionId is required' });
      return true;
    }
    const status = await ctx.preflight(body.connectionId.trim());
    writeJson(res, 200, status);
  } catch (error) {
    if (handleBodyError(res, error)) {
      return true;
    }
    writeJson(res, 500, { error: 'WebDAV preflight failed' });
  }
  return true;
}

export async function handleWebDavConnectionSaveRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WebDavHandlerContext
): Promise<boolean> {
  if (req.url !== '/api/webdav/connections' || req.method !== 'POST') {
    return false;
  }
  if (ctx.isIndexBusy()) {
    writeJson(res, 409, { error: '索引进行中，无法保存 WebDAV 连接', code: 'webdav_blocked_by_index' });
    return true;
  }
  try {
    const body = await readBody(req);
    if (
      (body.id !== undefined && typeof body.id !== 'string') ||
      (body.label !== undefined && typeof body.label !== 'string') ||
      typeof body.baseUrl !== 'string' ||
      typeof body.username !== 'string' ||
      (body.password !== undefined && typeof body.password !== 'string')
    ) {
      writeJson(res, 400, { error: 'invalid WebDAV connection payload' });
      return true;
    }
    const connection = await ctx.saveConnection(body as unknown as WebDavConnectionSaveInput);
    writeJson(res, 200, { connection });
  } catch (error) {
    if (handleBodyError(res, error)) {
      return true;
    }
    if (error instanceof WebDavConflictError) {
      writeJson(res, 409, { error: error.message, code: 'webdav_conflict' });
      return true;
    }
    if (error instanceof WebDavValidationError) {
      writeJson(res, 400, { error: error.message, code: 'webdav_validation_failed' });
      return true;
    }
    if (isIndexWriteLockedError(error)) {
      writeJson(res, 409, { error: error.message, code: 'index_write_locked' });
      return true;
    }
    console.error('WebDAV connection save error:', error);
    writeJson(res, 500, {
      error: error instanceof Error ? error.message : '保存 WebDAV 连接失败',
      code: 'webdav_unreachable'
    });
  }
  return true;
}

export async function handleWebDavConnectionDeleteRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WebDavHandlerContext
): Promise<boolean> {
  const url = requestUrl(req);
  if (url.pathname !== '/api/webdav/connections' || req.method !== 'DELETE') {
    return false;
  }
  if (ctx.isIndexBusy()) {
    writeJson(res, 409, { error: '索引进行中，无法删除 WebDAV 连接', code: 'webdav_blocked_by_index' });
    return true;
  }
  const connectionId = url.searchParams.get('id')?.trim() ?? '';
  if (!connectionId) {
    writeJson(res, 400, { error: 'connection id is required', code: 'webdav_validation_failed' });
    return true;
  }
  try {
    await ctx.removeConnection(connectionId);
    writeJson(res, 200, { success: true });
  } catch (error) {
    if (isIndexWriteLockedError(error)) {
      writeJson(res, 409, { error: error.message, code: 'index_write_locked' });
      return true;
    }
    if (error instanceof WebDavConflictError) {
      writeJson(res, 409, { error: error.message, code: 'webdav_conflict' });
      return true;
    }
    console.error('WebDAV connection delete error:', error);
    writeJson(res, 500, {
      error: error instanceof Error ? error.message : '删除 WebDAV 连接失败',
      code: 'webdav_unreachable'
    });
  }
  return true;
}
