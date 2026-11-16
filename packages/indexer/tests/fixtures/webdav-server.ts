import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

const BASE_PATH = '/dav';

export interface RecordedRequest {
  method: string;
  pathname: string;
  headers: IncomingMessage['headers'];
}

interface FixtureEntry {
  kind: 'directory' | 'file';
  data?: Buffer;
  etag?: string;
  lastModified?: string;
  contentType?: string;
  failProp?: string;
}

export interface FixtureWebDavServer {
  baseUrl: string;
  requests: RecordedRequest[];
  setFile(
    remotePath: string,
    data: string | Buffer,
    options?: {
      etag?: string;
      lastModified?: string;
      contentType?: string;
      failProp?: string;
      ignoreRange?: boolean;
    }
  ): void;
  setDirectory(remotePath: string): void;
  redirect(remotePath: string, targetUrl: string): void;
  close(): Promise<void>;
}

function normalizeRemotePath(value: string): string {
  const normalized = `/${value.split('/').filter(Boolean).join('/')}`;
  return normalized === '/' ? '/' : normalized;
}

function xmlEscape(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function hrefFor(remotePath: string, isDirectory: boolean): string {
  const suffix = remotePath
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  const href = `${BASE_PATH}/${suffix}`;
  return isDirectory && !href.endsWith('/') ? `${href}/` : href;
}

function parentOf(remotePath: string): string {
  const segments = remotePath.split('/').filter(Boolean);
  segments.pop();
  return segments.length > 0 ? `/${segments.join('/')}` : '/';
}

function directChildren(entries: Map<string, FixtureEntry>, parent: string): string[] {
  return [...entries.keys()].filter((entryPath) => entryPath !== parent && parentOf(entryPath) === parent).sort();
}

function propstatXml(entryPath: string, entry: FixtureEntry, failed: boolean): string {
  const href = hrefFor(entryPath, entry.kind === 'directory');
  const collection = entry.kind === 'directory' ? '<D:collection/>' : '';
  const props = failed
    ? entry.failProp
      ? `<D:${entry.failProp}/>`
      : ''
    : [
        `<D:resourcetype>${collection}</D:resourcetype>`,
        entry.etag && entry.failProp !== 'getetag' ? `<D:getetag>${xmlEscape(entry.etag)}</D:getetag>` : '',
        entry.lastModified && entry.failProp !== 'getlastmodified'
          ? `<D:getlastmodified>${xmlEscape(entry.lastModified)}</D:getlastmodified>`
          : '',
        entry.kind === 'file' && entry.failProp !== 'getcontentlength'
          ? `<D:getcontentlength>${entry.data?.length ?? 0}</D:getcontentlength>`
          : '',
        entry.kind === 'file' && entry.contentType && entry.failProp !== 'getcontenttype'
          ? `<D:getcontenttype>${xmlEscape(entry.contentType)}</D:getcontenttype>`
          : ''
      ].join('');
  if (!props) {
    return '';
  }
  return `
    <D:response>
      <D:href>${xmlEscape(href)}</D:href>
      <D:propstat>
        <D:prop>${props}</D:prop>
        <D:status>HTTP/1.1 ${failed ? '404 Not Found' : '200 OK'}</D:status>
      </D:propstat>
    </D:response>`;
}

function multistatusXml(entries: Array<{ path: string; entry: FixtureEntry }>): string {
  const responses = entries
    .flatMap(({ path: entryPath, entry }) => {
      const ok = propstatXml(entryPath, entry, false);
      const failed = entry.failProp ? propstatXml(entryPath, entry, true) : '';
      return [ok, failed].filter(Boolean);
    })
    .join('');
  return `<?xml version="1.0" encoding="utf-8"?>
<D:multistatus xmlns:D="DAV:">${responses}</D:multistatus>`;
}

function parseBasicAuth(header: string | undefined): { username: string; password: string } | null {
  if (!header?.startsWith('Basic ')) {
    return null;
  }
  try {
    const decoded = Buffer.from(header.slice('Basic '.length), 'base64').toString('utf8');
    const separator = decoded.indexOf(':');
    if (separator < 0) {
      return null;
    }
    return { username: decoded.slice(0, separator), password: decoded.slice(separator + 1) };
  } catch {
    return null;
  }
}

function parseRange(value: string | undefined, size: number): { start: number; end: number } | null {
  if (!value) {
    return null;
  }
  const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim());
  if (!match) {
    throw new Error('invalid range');
  }
  if (!match[1] && !match[2]) {
    throw new Error('invalid range');
  }
  if (!match[1]) {
    const suffixLength = Number(match[2]);
    if (!Number.isFinite(suffixLength) || suffixLength <= 0) {
      throw new Error('invalid range');
    }
    return { start: Math.max(0, size - suffixLength), end: size - 1 };
  }
  const start = Number(match[1]);
  const requestedEnd = match[2] ? Number(match[2]) : size - 1;
  if (!Number.isFinite(start) || !Number.isFinite(requestedEnd) || start > requestedEnd || start >= size) {
    throw new Error('invalid range');
  }
  return { start, end: Math.min(requestedEnd, size - 1) };
}

export async function startFixtureWebDavServer(options?: {
  username?: string;
  password?: string;
}): Promise<FixtureWebDavServer> {
  const expectedUsername = options?.username ?? 'fixture-user';
  const expectedPassword = options?.password ?? 'fixture-pass';
  const requests: RecordedRequest[] = [];
  const entries = new Map<string, FixtureEntry>();
  const redirects = new Map<string, string>();
  const ignoreRange = new Set<string>();
  const initialTime = 'Wed, 16 Nov 2026 08:00:00 GMT';

  entries.set('/', { kind: 'directory' });
  const setDirectory = (remotePath: string): void => {
    const normalized = normalizeRemotePath(remotePath);
    const segments = normalized.split('/').filter(Boolean);
    entries.set('/', { kind: 'directory' });
    for (let index = 1; index <= segments.length; index += 1) {
      entries.set(`/${segments.slice(0, index).join('/')}`, { kind: 'directory' });
    }
  };
  const setFile: FixtureWebDavServer['setFile'] = (remotePath, data, fileOptions) => {
    const normalized = normalizeRemotePath(remotePath);
    setDirectory(parentOf(normalized));
    if (fileOptions?.ignoreRange) {
      ignoreRange.add(normalized);
    }
    entries.set(normalized, {
      kind: 'file',
      data: Buffer.isBuffer(data) ? data : Buffer.from(data),
      etag: fileOptions?.etag ?? `"fixture-${normalized}"`,
      lastModified: fileOptions?.lastModified ?? initialTime,
      contentType: fileOptions?.contentType ?? 'application/octet-stream',
      failProp: fileOptions?.failProp
    });
  };

  const videoBytes = Buffer.alloc(8192);
  for (let index = 0; index < videoBytes.length; index += 1) {
    videoBytes[index] = index % 251;
  }
  setFile('/动画/Show/01.mkv', videoBytes, { contentType: 'video/x-matroska', etag: '"ep-01-v1"' });
  const assHeader =
    '[Script Info]\nScriptType: v4.00+\nTitle: Fixture\n\n' +
    '[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n' +
    'Style: Default,Arial,20,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,10,10,10,1\n\n' +
    '[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n';
  setFile('/动画/Show/01.ja.ass', `${assHeader}Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,こんにちは\n`, {
    contentType: 'text/x-ssa',
    etag: '"sub-01-ja-v1"'
  });
  setFile('/动画/Show/01.chs.srt', '1\n00:00:01,000 --> 00:00:03,000\n你好\n', {
    contentType: 'application/x-subrip',
    etag: '"sub-01-chs-v1"'
  });
  setFile('/动画/Show/Sub/02.mp4', videoBytes.subarray(0, 4096), {
    contentType: 'video/mp4',
    etag: '"ep-02-v1"'
  });
  setFile('/动画/Show/Sub/02.ja.ass', `${assHeader}Dialogue: 0,0:00:02.00,0:00:04.00,Default,,0,0,0,,二番\n`, {
    etag: '"sub-02-ja-v1"'
  });
  setFile('/资料/動画/03.mkv', videoBytes.subarray(0, 2048), {
    contentType: 'video/x-matroska',
    etag: '"ep-03-v1"',
    failProp: 'getcontentlength'
  });
  setFile('/资料/動画/03.ja.ass', `${assHeader}Dialogue: 0,0:00:03.00,0:00:05.00,Default,,0,0,0,,三番\n`, {
    etag: '"sub-03-ja-v1"'
  });
  redirects.set('/redirect/01.mkv', hrefFor('/动画/Show/01.mkv', false));

  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://fixture.local');
    requests.push({ method: req.method ?? 'GET', pathname: url.pathname, headers: req.headers });

    if (!url.pathname.startsWith(`${BASE_PATH}/`) && url.pathname !== BASE_PATH) {
      res.writeHead(404).end('not found');
      return;
    }

    const credentials = parseBasicAuth(req.headers.authorization);
    if (credentials?.username !== expectedUsername || credentials.password !== expectedPassword) {
      res.writeHead(401, {
        'WWW-Authenticate': 'Basic realm="fixture"',
        'Content-Type': 'text/plain; charset=utf-8'
      });
      res.end('auth required');
      return;
    }

    const relativePath = normalizeRemotePath(decodeURIComponent(url.pathname.slice(BASE_PATH.length) || '/'));
    const redirectTarget = redirects.get(relativePath);
    if (redirectTarget) {
      res.writeHead(302, { Location: redirectTarget });
      res.end();
      return;
    }

    if (req.method === 'PROPFIND') {
      const depth = req.headers.depth ?? '0';
      if (depth !== '0' && depth !== '1') {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('fixture refuses Depth other than 0/1');
        return;
      }
      const entry = entries.get(relativePath);
      if (!entry) {
        res.writeHead(404).end('not found');
        return;
      }
      const selected =
        depth === '1' && entry.kind === 'directory'
          ? [relativePath, ...directChildren(entries, relativePath)].map((entryPath) => ({
              path: entryPath,
              entry: entries.get(entryPath)!
            }))
          : [{ path: relativePath, entry }];
      res.writeHead(207, { 'Content-Type': 'application/xml; charset=utf-8' });
      res.end(multistatusXml(selected));
      return;
    }

    if (req.method === 'HEAD') {
      const entry = entries.get(relativePath);
      if (!entry || entry.kind !== 'file') {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, {
        'Content-Length': String(entry.data?.length ?? 0),
        'Content-Type': entry.contentType ?? 'application/octet-stream',
        'Accept-Ranges': 'bytes',
        ETag: entry.etag ?? ''
      });
      res.end();
      return;
    }

    if (req.method !== 'GET') {
      res.writeHead(405).end('method not allowed');
      return;
    }

    const entry = entries.get(relativePath);
    if (!entry || entry.kind !== 'file' || !entry.data) {
      res.writeHead(404).end('not found');
      return;
    }

    const bytes = entry.data;
    if (ignoreRange.has(relativePath)) {
      res.writeHead(200, {
        'Content-Length': String(bytes.length),
        'Content-Type': entry.contentType ?? 'application/octet-stream',
        'Accept-Ranges': 'none',
        ETag: entry.etag ?? ''
      });
      res.end(bytes);
      return;
    }

    let range: { start: number; end: number } | null;
    try {
      range = parseRange(req.headers.range, bytes.length);
    } catch {
      res.writeHead(416, { 'Content-Range': `bytes */${bytes.length}` });
      res.end();
      return;
    }
    if (!range) {
      res.writeHead(200, {
        'Content-Length': String(bytes.length),
        'Content-Type': entry.contentType ?? 'application/octet-stream',
        'Accept-Ranges': 'bytes',
        ETag: entry.etag ?? ''
      });
      res.end(bytes);
      return;
    }

    const body = bytes.subarray(range.start, range.end + 1);
    res.writeHead(206, {
      'Content-Range': `bytes ${range.start}-${range.end}/${bytes.length}`,
      'Content-Length': String(body.length),
      'Content-Type': entry.contentType ?? 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      ETag: entry.etag ?? ''
    });
    res.end(body);
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${address.port}${BASE_PATH}`,
    requests,
    setFile,
    setDirectory,
    redirect(remotePath, targetUrl) {
      redirects.set(normalizeRemotePath(remotePath), targetUrl);
    },
    async close() {
      await new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  };
}
