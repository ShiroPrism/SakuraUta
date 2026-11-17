export const WEBDAV_ROOT_ROLES = ['video', 'subtitle'] as const;
export type WebDavRootRole = (typeof WEBDAV_ROOT_ROLES)[number];

export function isWebDavRootRole(value: unknown): value is WebDavRootRole {
  return typeof value === 'string' && (WEBDAV_ROOT_ROLES as readonly string[]).includes(value);
}

export interface WebDavSourceRoot {
  remotePath: string;
  enabled: boolean;
  roles: WebDavRootRole[];
}

export interface WebDavSource {
  id: string;
  label: string;
  baseUrl: string;
  username: string;
  roots: WebDavSourceRoot[];
}

export const WEBDAV_VIDEO_SONG_ID_PREFIX = 'video:webdav:';

const SOURCE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{7,63}$/;

export function normalizeWebDavSourceId(value: string): string {
  const trimmed = value.trim();
  if (!SOURCE_ID_PATTERN.test(trimmed)) {
    throw new Error('WebDAV source id must be 8-64 letters, digits, underscores or hyphens');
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

export function isWebDavSource(value: unknown): value is WebDavSource {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const source = value as Partial<WebDavSource>;
  return (
    typeof source.id === 'string' &&
    SOURCE_ID_PATTERN.test(source.id) &&
    typeof source.label === 'string' &&
    source.label.trim().length > 0 &&
    typeof source.baseUrl === 'string' &&
    typeof source.username === 'string' &&
    Array.isArray(source.roots) &&
    source.roots.every(
      (root) =>
        typeof root === 'object' &&
        root !== null &&
        typeof (root as WebDavSourceRoot).remotePath === 'string' &&
        (root as WebDavSourceRoot).remotePath.startsWith('/') &&
        typeof (root as WebDavSourceRoot).enabled === 'boolean' &&
        Array.isArray((root as WebDavSourceRoot).roles) &&
        (root as WebDavSourceRoot).roles.length > 0 &&
        (root as WebDavSourceRoot).roles.every(isWebDavRootRole)
    )
  );
}

export function buildWebDavVideoSongId(sourceId: string, sourceRelativePath: string): string {
  const normalizedSourceId = normalizeWebDavSourceId(sourceId);
  const normalizedPath = normalizeWebDavRemotePath(
    sourceRelativePath.startsWith('/') ? sourceRelativePath : `/${sourceRelativePath}`
  );
  if (normalizedPath === '/') {
    throw new Error('WebDAV video path must not be empty');
  }
  return `${WEBDAV_VIDEO_SONG_ID_PREFIX}${normalizedSourceId}:${normalizedPath.slice(1)}`;
}

export interface WebDavVideoSongId {
  sourceId: string;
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
  const sourceId = rest.slice(0, separator);
  if (!SOURCE_ID_PATTERN.test(sourceId)) {
    return null;
  }
  const remotePathPart = rest.slice(separator + 1);
  if (remotePathPart.startsWith('/') || remotePathPart.split('/').some((segment) => !segment || segment === '..')) {
    return null;
  }
  return {
    sourceId,
    remotePath: normalizeWebDavRemotePath(`/${remotePathPart}`)
  };
}

export function isWebDavVideoSongId(songId: string): boolean {
  return parseWebDavVideoSongId(songId) !== null;
}
