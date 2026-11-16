import type { IncomingMessage, ServerResponse } from 'node:http';

import { WebDavError } from '@okashi/indexer';
import type {
  WebDavConnectionInput,
  WebDavDirectoryInput,
  WebDavDirectoryListing,
  WebDavSourceStatusView,
  WebDavTestResult
} from '@shared/types/webdav.js';

import { PayloadTooLargeError, parseJsonBody } from './httpBody.js';

const WEBDAV_BODY_LIMIT = 512 * 1024;

export interface WebDavHandlerContext {
  testConnection: (input: WebDavConnectionInput) => Promise<WebDavTestResult>;
  listDirectory: (input: WebDavDirectoryInput) => Promise<WebDavDirectoryListing>;
  preflight: (sourceId: string) => Promise<WebDavSourceStatusView>;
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

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const body = await parseJsonBody(req, WEBDAV_BODY_LIMIT);
  return typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {};
}

function hasConnectionShape(body: Record<string, unknown>): boolean {
  return (
    (typeof body.sourceId === 'string' || body.sourceId === undefined) &&
    typeof body.baseUrl === 'string' &&
    typeof body.username === 'string' &&
    (typeof body.password === 'string' || body.password === undefined)
  );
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
    if (!hasConnectionShape(body)) {
      res.writeHead(400).end(JSON.stringify({ error: 'invalid WebDAV connection payload' }));
      return true;
    }
    const result = await ctx.testConnection(body as unknown as WebDavConnectionInput);
    res.writeHead(200);
    res.end(JSON.stringify(result));
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      res.writeHead(413).end(JSON.stringify({ error: error.message }));
      return true;
    }
    if (error instanceof SyntaxError) {
      res.writeHead(400).end(JSON.stringify({ error: 'malformed JSON body' }));
      return true;
    }
    res.writeHead(500).end(JSON.stringify({ error: 'WebDAV test failed' }));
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
    if (!hasConnectionShape(body) || typeof body.path !== 'string') {
      res.writeHead(400).end(JSON.stringify({ error: 'invalid WebDAV directory payload' }));
      return true;
    }
    const directory = await ctx.listDirectory(body as unknown as WebDavDirectoryInput);
    res.writeHead(200);
    res.end(JSON.stringify(directory));
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      res.writeHead(413).end(JSON.stringify({ error: error.message }));
      return true;
    }
    if (error instanceof SyntaxError) {
      res.writeHead(400).end(JSON.stringify({ error: 'malformed JSON body' }));
      return true;
    }
    res
      .writeHead(statusForError(error))
      .end(JSON.stringify({ error: error instanceof Error ? error.message : 'WebDAV list failed' }));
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
    if (typeof body.sourceId !== 'string' || !body.sourceId.trim()) {
      res.writeHead(400).end(JSON.stringify({ error: 'sourceId is required' }));
      return true;
    }
    const status = await ctx.preflight(body.sourceId.trim());
    res.writeHead(200);
    res.end(JSON.stringify(status));
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      res.writeHead(413).end(JSON.stringify({ error: error.message }));
      return true;
    }
    if (error instanceof SyntaxError) {
      res.writeHead(400).end(JSON.stringify({ error: 'malformed JSON body' }));
      return true;
    }
    res.writeHead(500).end(JSON.stringify({ error: 'WebDAV preflight failed' }));
  }
  return true;
}
