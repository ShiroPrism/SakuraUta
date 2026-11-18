import { XMLParser } from 'fast-xml-parser';
import { normalizeWebDavBaseUrl, normalizeWebDavRemotePath, type WebDavConnection } from '@okashi/core';

export type WebDavErrorCode =
  | 'auth'
  | 'not_found'
  | 'timeout'
  | 'cancelled'
  | 'protocol'
  | 'redirect_origin'
  | 'range_ignored'
  | 'range_not_satisfiable'
  | 'server';

export class WebDavError extends Error {
  constructor(
    readonly code: WebDavErrorCode,
    message: string,
    readonly status?: number
  ) {
    super(message);
    this.name = 'WebDavError';
  }
}

export interface WebDavEntry {
  path: string;
  name: string;
  isDirectory: boolean;
  etag: string | null;
  lastModified: string | null;
  sizeBytes: number | null;
  contentType: string | null;
}

export interface WebDavRange {
  start: number;
  end: number;
}

export interface WebDavRangeResponse {
  status: 206;
  contentRange: string;
  contentLength: number;
  acceptRanges: string | null;
  etag: string | null;
  lastModified: string | null;
  body: ReadableStream<Uint8Array>;
}

export interface WebDavClientOptions {
  baseUrl: string;
  username?: string;
  password?: string;
  requestTimeoutMs?: number;
}

interface PropfindContext {
  depth: 0 | 1;
  signal?: AbortSignal;
}

interface ParsedPropstat {
  prop?: Record<string, unknown>;
  status?: unknown;
}

interface ParsedResponse {
  href?: unknown;
  propstat?: ParsedPropstat | ParsedPropstat[];
}

interface ParsedMultistatus {
  multistatus?: {
    response?: ParsedResponse | ParsedResponse[];
  };
}

const parser = new XMLParser({
  removeNSPrefix: true,
  ignoreAttributes: true,
  parseTagValue: false,
  trimValues: true,
  isArray: (name) => name === 'response' || name === 'propstat'
});

const PROPFIND_BODY = `<?xml version="1.0" encoding="utf-8"?>
<D:propfind xmlns:D="DAV:">
  <D:prop>
    <D:resourcetype/>
    <D:getetag/>
    <D:getlastmodified/>
    <D:getcontentlength/>
    <D:getcontenttype/>
  </D:prop>
</D:propfind>`;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 5;
const MAX_PROPFIND_BYTES = 8 * 1024 * 1024;

function errorForResponse(response: Response, action: string): WebDavError {
  if (response.status === 401 || response.status === 403) {
    return new WebDavError('auth', `WebDAV ${action} authentication failed`, response.status);
  }
  if (response.status === 404) {
    return new WebDavError('not_found', `WebDAV ${action} path not found`, response.status);
  }
  return new WebDavError('server', `WebDAV ${action} failed with HTTP ${response.status}`, response.status);
}

function translateFetchError(
  error: unknown,
  parentSignal: AbortSignal | undefined,
  headerTimedOut: boolean
): WebDavError {
  if (parentSignal?.aborted) {
    return new WebDavError('cancelled', 'WebDAV request cancelled');
  }
  if (headerTimedOut || (error instanceof DOMException && error.name === 'TimeoutError')) {
    return new WebDavError('timeout', 'WebDAV request timed out');
  }
  return new WebDavError('server', error instanceof Error ? error.message : String(error));
}

async function responseTextWithTimeout(response: Response, timeoutMs: number, maxBytes: number): Promise<string> {
  const contentLength = optionalHeaderNumber(response.headers.get('content-length'));
  if (contentLength !== null && contentLength > maxBytes) {
    await response.body?.cancel();
    throw new WebDavError('protocol', `WebDAV metadata response exceeds ${maxBytes} bytes`);
  }
  let timer: NodeJS.Timeout | undefined;
  try {
    const text = await Promise.race([
      response.text(),
      new Promise<string>((_, reject) => {
        timer = setTimeout(() => {
          void response.body?.cancel();
          reject(new WebDavError('timeout', 'WebDAV metadata response timed out'));
        }, timeoutMs);
      })
    ]);
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new WebDavError('protocol', `WebDAV metadata response exceeds ${maxBytes} bytes`);
    }
    return text;
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

function optionalHeaderNumber(value: string | null): number | null {
  if (!value) {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

async function responseArrayBufferWithTimeout(response: Response, timeoutMs: number): Promise<ArrayBuffer> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      response.arrayBuffer(),
      new Promise<ArrayBuffer>((_, reject) => {
        timer = setTimeout(() => {
          void response.body?.cancel();
          reject(new WebDavError('timeout', 'WebDAV text response timed out'));
        }, timeoutMs);
      })
    ]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

function textValue(value: unknown): string | null {
  if (typeof value === 'string') {
    return value.trim() || null;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return null;
}

function numberValue(value: unknown): number | null {
  const text = textValue(value);
  if (!text) {
    return null;
  }
  const parsed = Number(text);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : null;
}

function hasCollection(value: unknown): boolean {
  return typeof value === 'object' && value !== null && Object.prototype.hasOwnProperty.call(value, 'collection');
}

function normalizeEtag(value: unknown): string | null {
  return textValue(value);
}

export class WebDavClient {
  readonly baseUrl: string;
  private readonly base: URL;
  private readonly basePath: string;
  private readonly authorization: string | null;
  private readonly requestTimeoutMs: number;

  constructor(options: WebDavClientOptions) {
    this.baseUrl = normalizeWebDavBaseUrl(options.baseUrl);
    this.base = new URL(this.baseUrl);
    this.basePath = decodeURIComponent(this.base.pathname).replace(/\/+$/, '');
    const username = options.username ?? '';
    const password = options.password ?? '';
    this.authorization =
      username || password ? `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}` : null;
    this.requestTimeoutMs = Math.max(1, options.requestTimeoutMs ?? 20_000);
  }

  static fromConnection(
    connection: Pick<WebDavConnection, 'baseUrl' | 'username'>,
    password?: string,
    requestTimeoutMs?: number
  ): WebDavClient {
    return new WebDavClient({
      baseUrl: connection.baseUrl,
      username: connection.username,
      password,
      requestTimeoutMs
    });
  }

  async stat(path: string, options?: { signal?: AbortSignal }): Promise<WebDavEntry> {
    const entries = await this.propfind(path, { depth: 0, signal: options?.signal });
    const normalized = normalizeWebDavRemotePath(path);
    const entry = entries.find((item) => item.path === normalized) ?? entries[0];
    if (!entry) {
      throw new WebDavError('protocol', 'WebDAV PROPFIND returned no resource');
    }
    return entry;
  }

  async list(path: string, options?: { signal?: AbortSignal }): Promise<WebDavEntry[]> {
    const normalized = normalizeWebDavRemotePath(path);
    const entries = await this.propfind(normalized, { depth: 1, signal: options?.signal });
    return entries
      .filter((entry) => entry.path !== normalized)
      .sort((left, right) => {
        if (left.isDirectory !== right.isDirectory) {
          return left.isDirectory ? -1 : 1;
        }
        return left.name.localeCompare(right.name, 'zh-Hans-CN');
      });
  }

  async readText(path: string, options?: { signal?: AbortSignal; maxBytes?: number }): Promise<string> {
    const response = await this.request('GET', path, { ...(options?.signal ? { signal: options.signal } : {}) }, false);
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw errorForResponse(response, 'GET');
    }
    const maxBytes = Math.max(1, options?.maxBytes ?? 16 * 1024 * 1024);
    const contentLength = optionalHeaderNumber(response.headers.get('content-length'));
    if (contentLength !== null && contentLength > maxBytes) {
      await response.body.cancel();
      throw new WebDavError('protocol', `WebDAV text file exceeds ${maxBytes} bytes`);
    }
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await responseArrayBufferWithTimeout(response, this.requestTimeoutMs));
    } catch (error) {
      if (error instanceof WebDavError) {
        throw error;
      }
      throw translateFetchError(error, options?.signal, false);
    }
    if (bytes.byteLength > maxBytes) {
      throw new WebDavError('protocol', `WebDAV text file exceeds ${maxBytes} bytes`);
    }
    return new TextDecoder('utf-8').decode(bytes);
  }

  async openRange(path: string, range: WebDavRange, options?: { signal?: AbortSignal }): Promise<WebDavRangeResponse> {
    if (!Number.isInteger(range.start) || !Number.isInteger(range.end) || range.start < 0 || range.end < range.start) {
      throw new RangeError('Invalid WebDAV byte range');
    }
    const response = await this.request(
      'GET',
      path,
      {
        headers: { Range: `bytes=${range.start}-${range.end}` },
        ...(options?.signal ? { signal: options.signal } : {})
      },
      true
    );
    if (response.status === 200) {
      await response.body?.cancel();
      throw new WebDavError('range_ignored', 'WebDAV server ignored Range and returned the full file', 200);
    }
    if (response.status === 416) {
      await response.body?.cancel();
      throw new WebDavError('range_not_satisfiable', 'WebDAV server rejected the requested range', 416);
    }
    if (response.status !== 206 || !response.body) {
      await response.body?.cancel();
      throw response.status === 401 || response.status === 403 || response.status === 404
        ? errorForResponse(response, 'Range GET')
        : new WebDavError('protocol', `WebDAV Range GET returned HTTP ${response.status}`, response.status);
    }
    const contentRange = response.headers.get('content-range');
    if (!contentRange) {
      await response.body.cancel();
      throw new WebDavError('protocol', 'WebDAV Range response is missing Content-Range');
    }
    const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(contentRange.trim());
    if (!match || Number(match[1]) !== range.start || Number(match[2]) !== range.end) {
      await response.body.cancel();
      throw new WebDavError('protocol', `Unexpected WebDAV Content-Range: ${contentRange}`);
    }
    const contentLength = optionalHeaderNumber(response.headers.get('content-length'));
    return {
      status: 206,
      contentRange,
      contentLength: contentLength ?? range.end - range.start + 1,
      acceptRanges: response.headers.get('accept-ranges'),
      etag: normalizeEtag(response.headers.get('etag')),
      lastModified: textValue(response.headers.get('last-modified')),
      body: response.body
    };
  }

  private async propfind(path: string, context: PropfindContext): Promise<WebDavEntry[]> {
    const response = await this.request(
      'PROPFIND',
      path,
      {
        headers: {
          Depth: String(context.depth),
          'Content-Type': 'application/xml; charset=utf-8'
        },
        body: PROPFIND_BODY,
        ...(context.signal ? { signal: context.signal } : {})
      },
      false
    );
    if (response.status !== 207) {
      await response.body?.cancel();
      throw response.status === 401 || response.status === 403 || response.status === 404
        ? errorForResponse(response, 'PROPFIND')
        : new WebDavError('protocol', `WebDAV PROPFIND returned HTTP ${response.status}`, response.status);
    }
    let parsed: ParsedMultistatus;
    try {
      parsed = parser.parse(
        await responseTextWithTimeout(response, this.requestTimeoutMs, MAX_PROPFIND_BYTES)
      ) as ParsedMultistatus;
    } catch (error) {
      if (error instanceof WebDavError) {
        throw error;
      }
      throw new WebDavError('protocol', `WebDAV PROPFIND XML is invalid: ${(error as Error).message}`);
    }
    const rawResponses = parsed.multistatus?.response;
    const responses = Array.isArray(rawResponses) ? rawResponses : rawResponses ? [rawResponses] : [];
    const normalizedRequests = normalizeWebDavRemotePath(path);
    const entries: WebDavEntry[] = [];
    for (const item of responses) {
      const href = textValue(item.href);
      if (!href) {
        continue;
      }
      const prop = mergedSuccessfulProp(item.propstat);
      if (!prop) {
        continue;
      }
      const remotePath = this.remotePathFromHref(href);
      if (context.depth === 1 && remotePath === normalizedRequests) {
        continue;
      }
      entries.push({
        path: remotePath,
        name: remotePath === '/' ? '' : remotePath.slice(remotePath.lastIndexOf('/') + 1),
        isDirectory: hasCollection(prop.resourcetype),
        etag: normalizeEtag(prop.getetag),
        lastModified: textValue(prop.getlastmodified),
        sizeBytes: numberValue(prop.getcontentlength),
        contentType: textValue(prop.getcontenttype)
      });
    }
    return entries;
  }

  private async request(
    method: 'PROPFIND' | 'GET',
    path: string,
    init: RequestInit,
    allowCrossOriginGetRedirect: boolean
  ): Promise<Response> {
    let current = this.requestUrl(path);
    let authorization = this.authorization;
    const signal = init.signal ?? undefined;
    for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount += 1) {
      const headers = new Headers(init.headers);
      if (authorization) {
        headers.set('Authorization', authorization);
      }
      let response: Response;
      const controller = new AbortController();
      let headerTimedOut = false;
      const timer = setTimeout(() => {
        headerTimedOut = true;
        controller.abort();
      }, this.requestTimeoutMs);
      const abortFromParent = () => controller.abort();
      if (signal?.aborted) {
        controller.abort();
      } else {
        signal?.addEventListener('abort', abortFromParent, { once: true });
      }
      try {
        response = await fetch(current, {
          ...init,
          method,
          headers,
          redirect: 'manual',
          signal: controller.signal
        });
      } catch (error) {
        signal?.removeEventListener('abort', abortFromParent);
        throw translateFetchError(error, signal ?? undefined, headerTimedOut);
      } finally {
        clearTimeout(timer);
      }
      if (!REDIRECT_STATUSES.has(response.status)) {
        return response;
      }
      signal?.removeEventListener('abort', abortFromParent);
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (!location) {
        throw new WebDavError('protocol', 'WebDAV redirect is missing Location');
      }
      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        throw new WebDavError('protocol', 'WebDAV redirect Location is invalid');
      }
      if (next.protocol !== 'http:' && next.protocol !== 'https:') {
        throw new WebDavError('redirect_origin', 'WebDAV redirect target must use http or https');
      }
      const sameOrigin = next.origin === current.origin;
      if (!sameOrigin) {
        if (method !== 'GET' || !allowCrossOriginGetRedirect) {
          throw new WebDavError('redirect_origin', 'WebDAV metadata request cannot follow a cross-origin redirect');
        }
        authorization = null;
      }
      current = next;
    }
    throw new WebDavError('protocol', 'WebDAV redirect limit exceeded');
  }

  private requestUrl(path: string): URL {
    const normalized = normalizeWebDavRemotePath(path);
    const url = new URL(this.baseUrl);
    const suffix = normalized === '/' ? '/' : normalized;
    url.pathname = `${this.basePath}${suffix}`.replace(/\/+/g, '/');
    return url;
  }

  private remotePathFromHref(href: string): string {
    let url: URL;
    try {
      url = new URL(href, this.baseUrl.endsWith('/') ? this.baseUrl : `${this.baseUrl}/`);
    } catch {
      throw new WebDavError('protocol', 'WebDAV PROPFIND returned an invalid href');
    }
    if (url.origin !== this.base.origin) {
      throw new WebDavError('protocol', 'WebDAV PROPFIND href points to another origin');
    }
    let pathname: string;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      throw new WebDavError('protocol', 'WebDAV PROPFIND href contains invalid percent-encoding');
    }
    if (pathname === this.basePath || pathname === `${this.basePath}/`) {
      return '/';
    }
    if (!pathname.startsWith(`${this.basePath}/`)) {
      throw new WebDavError('protocol', 'WebDAV PROPFIND href escapes the configured base URL');
    }
    try {
      return normalizeWebDavRemotePath(pathname.slice(this.basePath.length));
    } catch {
      throw new WebDavError('protocol', 'WebDAV PROPFIND href contains an invalid path');
    }
  }
}

function mergedSuccessfulProp(propstat: ParsedPropstat | ParsedPropstat[] | undefined): Record<string, unknown> | null {
  const list = Array.isArray(propstat) ? propstat : propstat ? [propstat] : [];
  const merged: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  let found = false;
  for (const item of list) {
    const status = textValue(item.status);
    if (!status || !/\s2\d\d\s/.test(` ${status} `)) {
      continue;
    }
    if (typeof item.prop === 'object' && item.prop !== null) {
      Object.assign(merged, item.prop);
      found = true;
    }
  }
  return found ? merged : null;
}
