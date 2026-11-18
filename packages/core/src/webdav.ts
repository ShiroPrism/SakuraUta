export const WEBDAV_ROOT_ROLES = ['video', 'subtitle'] as const;
export type WebDavRootRole = (typeof WEBDAV_ROOT_ROLES)[number];

export function isWebDavRootRole(value: unknown): value is WebDavRootRole {
  return typeof value === 'string' && (WEBDAV_ROOT_ROLES as readonly string[]).includes(value);
}

export interface WebDavConnectionRoot {
  remotePath: string;
  enabled: boolean;
  roles: WebDavRootRole[];
}

export interface WebDavConnection {
  id: string;
  label: string;
  baseUrl: string;
  username: string;
  roots: WebDavConnectionRoot[];
}

export const WEBDAV_VIDEO_SONG_ID_PREFIX = 'video:webdav:';

const CONNECTION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{7,63}$/;

export function normalizeWebDavConnectionId(value: string): string {
  const trimmed = value.trim();
  if (!CONNECTION_ID_PATTERN.test(trimmed)) {
    throw new Error('WebDAV connection id must be 8-64 letters, digits, underscores or hyphens');
  }
  return trimmed;
}

export function normalizeWebDavBaseUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error('WebDAV URL is invalid');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('WebDAV URL must use http:// or https://');
  }
  if (url.username || url.password) {
    throw new Error('WebDAV URL must not embed username or password');
  }
  if (url.search || url.hash) {
    throw new Error('WebDAV URL must not contain query or fragment');
  }
  url.pathname = url.pathname.replace(/\/+$/, '');
  return url.toString().replace(/\/+$/, '');
}

export function normalizeWebDavRemotePath(value: string): string {
  const normalized = value.trim().normalize('NFC');
  if (!normalized.startsWith('/')) {
    throw new Error('WebDAV remote path must start with /');
  }
  const hasControlCharacter = [...normalized].some((character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return codePoint < 0x20 || codePoint === 0x7f;
  });
  if (normalized.includes('\\') || hasControlCharacter || /[?#]/.test(normalized)) {
    throw new Error('WebDAV remote path contains unsupported characters');
  }
  const segments: string[] = [];
  for (const segment of normalized.split('/')) {
    if (!segment || segment === '.') {
      continue;
    }
    if (segment === '..') {
      throw new Error('WebDAV remote path must not contain ..');
    }
    segments.push(segment);
  }
  return segments.length > 0 ? `/${segments.join('/')}` : '/';
}

export function isWebDavConnection(value: unknown): value is WebDavConnection {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const connection = value as Partial<WebDavConnection>;
  return (
    typeof connection.id === 'string' &&
    CONNECTION_ID_PATTERN.test(connection.id) &&
    typeof connection.label === 'string' &&
    connection.label.trim().length > 0 &&
    typeof connection.baseUrl === 'string' &&
    typeof connection.username === 'string' &&
    Array.isArray(connection.roots) &&
    connection.roots.every(
      (root) =>
        typeof root === 'object' &&
        root !== null &&
        typeof (root as WebDavConnectionRoot).remotePath === 'string' &&
        (root as WebDavConnectionRoot).remotePath.startsWith('/') &&
        typeof (root as WebDavConnectionRoot).enabled === 'boolean' &&
        Array.isArray((root as WebDavConnectionRoot).roles) &&
        (root as WebDavConnectionRoot).roles.length > 0 &&
        (root as WebDavConnectionRoot).roles.every(isWebDavRootRole)
    )
  );
}

/**
 * 连接名称缺省值：URL 主机名；URL 无法解析时回退到 `WebDAV`。
 * 该函数不抛错 —— 名称预填发生在表单提交之前。
 */
export function defaultWebDavConnectionLabel(baseUrl: string): string {
  try {
    return new URL(baseUrl.trim()).hostname || 'WebDAV';
  } catch {
    return 'WebDAV';
  }
}

/**
 * 按规范化后的 `baseUrl + username` 识别重复连接（ADR-0067 决策 5）。
 *
 * 预检（renderer）与服务端守卫共用；非法 URL 返回 `null`，由后续保存校验给出明确错误。
 */
export function findWebDavConnectionByEndpoint<T extends Pick<WebDavConnection, 'id' | 'baseUrl' | 'username'>>(
  connections: readonly T[],
  baseUrl: string,
  username: string
): T | null {
  let normalizedBaseUrl: string;
  try {
    normalizedBaseUrl = normalizeWebDavBaseUrl(baseUrl);
  } catch {
    return null;
  }
  const normalizedUsername = username.trim();
  return (
    connections.find((connection) => {
      let connectionBaseUrl: string;
      try {
        connectionBaseUrl = normalizeWebDavBaseUrl(connection.baseUrl);
      } catch {
        return false;
      }
      return connectionBaseUrl === normalizedBaseUrl && connection.username.trim() === normalizedUsername;
    }) ?? null
  );
}

/** 是否存在至少一个启用的扫描根；零根连接是惰性配置，不参与索引（ADR-0067）。 */
export function hasEnabledWebDavRoots(connections: readonly Pick<WebDavConnection, 'roots'>[]): boolean {
  return connections.some((connection) => connection.roots.some((root) => root.enabled));
}

export function buildWebDavVideoSongId(connectionId: string, baseRelativePath: string): string {
  const normalizedConnectionId = normalizeWebDavConnectionId(connectionId);
  const normalizedPath = normalizeWebDavRemotePath(
    baseRelativePath.startsWith('/') ? baseRelativePath : `/${baseRelativePath}`
  );
  if (normalizedPath === '/') {
    throw new Error('WebDAV video path must not be empty');
  }
  return `${WEBDAV_VIDEO_SONG_ID_PREFIX}${normalizedConnectionId}:${normalizedPath.slice(1)}`;
}

export interface WebDavVideoSongId {
  connectionId: string;
  remotePath: string;
}

export function parseWebDavVideoSongId(songId: string): WebDavVideoSongId | null {
  if (!songId.startsWith(WEBDAV_VIDEO_SONG_ID_PREFIX)) {
    return null;
  }
  const rest = songId.slice(WEBDAV_VIDEO_SONG_ID_PREFIX.length);
  const separator = rest.indexOf(':');
  if (separator <= 0 || separator === rest.length - 1) {
    return null;
  }
  const connectionId = rest.slice(0, separator);
  if (!CONNECTION_ID_PATTERN.test(connectionId)) {
    return null;
  }
  const remotePathPart = rest.slice(separator + 1);
  if (remotePathPart.startsWith('/') || remotePathPart.split('/').some((segment) => !segment || segment === '..')) {
    return null;
  }
  return {
    connectionId,
    remotePath: normalizeWebDavRemotePath(`/${remotePathPart}`)
  };
}

export function isWebDavVideoSongId(songId: string): boolean {
  return parseWebDavVideoSongId(songId) !== null;
}
