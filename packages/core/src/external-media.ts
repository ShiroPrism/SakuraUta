/**
 * 外链音源曲目（Linked-Source Track）的跨进程契约（ADR-0077 / ADR-0080）。
 *
 * 与 `remote:` 在线歌单曲目不同，外链音源曲目归属于本地 `song_state`：
 * - `song_id` 沿用基于歌词扫描根的相对路径；
 * - `source_id` 为受控来源标识：`'external:youtube' | 'external:netease' | 'external:multi'`；
 * - `media_path` 存放 `;` 分隔的平台引用段，例如 `'netease:123,456;youtube:dQw4w9WgXcQ'`。
 */

export const YOUTUBE_EXTERNAL_SOURCE_ID = 'external:youtube' as const;
export const NETEASE_EXTERNAL_SOURCE_ID = 'external:netease' as const;
export const MULTI_EXTERNAL_SOURCE_ID = 'external:multi' as const;
export const EXTERNAL_AUDIO_SOURCE_IDS = [
  YOUTUBE_EXTERNAL_SOURCE_ID,
  NETEASE_EXTERNAL_SOURCE_ID,
  MULTI_EXTERNAL_SOURCE_ID
] as const;

export const YOUTUBE_MEDIA_REF_PREFIX = 'youtube:' as const;
export const NETEASE_MEDIA_REF_PREFIX = 'netease:' as const;

export type ExternalAudioPlatform = 'netease' | 'youtube';
export type ExternalAudioPreference = ExternalAudioPlatform;
export type SongAudioSourceKind = 'local' | 'youtube' | 'netease' | 'external';

export interface ExternalAudioSourceRef {
  netease: string[];
  youtube: string[];
}

const YOUTUBE_VIDEO_ID_REGEX = /^[A-Za-z0-9_-]{11}$/;
const NETEASE_SONG_ID_REGEX = /^[1-9]\d*$/;
const ALLOWED_NETEASE_HOSTS = new Set(['music.163.com', 'y.music.163.com']);
const SCHEMELESS_NETEASE_PREFIX = /^(?:y\.)?music\.163\.com\//i;

/** `song_state.source_id` 是否属于外链音源（非本地磁盘媒体，也非 WebDAV 连接）。 */
export function isExternalAudioSourceId(sourceId: string | null | undefined): boolean {
  return (
    sourceId === YOUTUBE_EXTERNAL_SOURCE_ID ||
    sourceId === NETEASE_EXTERNAL_SOURCE_ID ||
    sourceId === MULTI_EXTERNAL_SOURCE_ID
  );
}

/** 将 `song_state.source_id` 映射为渲染层展示与标识用的音源类型。 */
export function audioSourceKindFromSourceId(sourceId: string | null | undefined): SongAudioSourceKind {
  switch (sourceId) {
    case YOUTUBE_EXTERNAL_SOURCE_ID:
      return 'youtube';
    case NETEASE_EXTERNAL_SOURCE_ID:
      return 'netease';
    case MULTI_EXTERNAL_SOURCE_ID:
      return 'external';
    default:
      return 'local';
  }
}

/** 根据已解析的多平台外链 ID 列表计算受控 `song_state.source_id`。 */
export function externalSourceIdFromRef(
  ref: ExternalAudioSourceRef
): typeof YOUTUBE_EXTERNAL_SOURCE_ID | typeof NETEASE_EXTERNAL_SOURCE_ID | typeof MULTI_EXTERNAL_SOURCE_ID | null {
  const hasNetease = ref.netease.length > 0;
  const hasYoutube = ref.youtube.length > 0;
  if (hasNetease && hasYoutube) {
    return MULTI_EXTERNAL_SOURCE_ID;
  }
  if (hasNetease) {
    return NETEASE_EXTERNAL_SOURCE_ID;
  }
  if (hasYoutube) {
    return YOUTUBE_EXTERNAL_SOURCE_ID;
  }
  return null;
}

/**
 * 将网易云单曲链接或裸数字 ID 归一化为正整数字符串 ID（ADR-0080）。
 * 兼容 `music.163.com/song?id=`、`music.163.com/#/song?id=`、`music.163.com/m/song?id=`、
 * `y.music.163.com/m/song?id=`、`y.music.163.com/m/song/<id>` 及裸数字 ID。
 */
export function normalizeNeteaseSongId(raw: string): string | null {
  let trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  if (NETEASE_SONG_ID_REGEX.test(trimmed)) {
    return trimmed;
  }

  const candidateUrl = SCHEMELESS_NETEASE_PREFIX.test(trimmed) ? `https://${trimmed}` : trimmed;
  let parsed: URL;
  try {
    parsed = new URL(candidateUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_NETEASE_HOSTS.has(host)) {
    return null;
  }

  // 处理 hash 路由（如 `https://music.163.com/#/song?id=123`）
  let effectivePath = parsed.pathname;
  let effectiveParams = parsed.searchParams;
  if (parsed.hash.startsWith('#/')) {
    try {
      const hashUrl = new URL(`https://music.163.com${parsed.hash.slice(1)}`);
      effectivePath = hashUrl.pathname;
      effectiveParams = hashUrl.searchParams;
    } catch {
      return null;
    }
  }

  const segments = effectivePath.split('/').filter(Boolean);
  let songId: string | null = null;
  if (segments.length === 1 && segments[0] === 'song') {
    songId = effectiveParams.get('id');
  } else if (segments.length === 2 && segments[0] === 'm' && segments[1] === 'song') {
    songId = effectiveParams.get('id');
  } else if (segments.length === 3 && segments[0] === 'm' && segments[1] === 'song') {
    songId = segments[2] ?? null;
  } else if (segments.length === 2 && segments[0] === 'song') {
    songId = segments[1] ?? null;
  }

  if (!songId || !NETEASE_SONG_ID_REGEX.test(songId)) {
    return null;
  }
  return songId;
}

/** 构造规范的网易云单曲 URL（ADR-0080）。 */
export function formatCanonicalNeteaseSongUrl(songId: string): string {
  if (!NETEASE_SONG_ID_REGEX.test(songId)) {
    throw new Error(`Invalid NetEase song ID: ${songId}`);
  }
  return `https://music.163.com/song?id=${songId}`;
}

/** 构造规范的 YouTube 短链接 URL（ADR-0079 / ADR-0080）。 */
export function formatCanonicalYoutubeUrl(videoId: string): string {
  if (!YOUTUBE_VIDEO_ID_REGEX.test(videoId)) {
    throw new Error(`Invalid YouTube video ID: ${videoId}`);
  }
  return `https://youtu.be/${videoId}`;
}

function dedupePreserveOrder(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of values) {
    if (!seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

/** 构造存入 `song_state.media_path` 的多平台外链引用字符串（ADR-0080）。 */
export function formatExternalMediaRef(ref: ExternalAudioSourceRef): string {
  const neteaseIds = dedupePreserveOrder(ref.netease);
  const youtubeIds = dedupePreserveOrder(ref.youtube);

  for (const id of neteaseIds) {
    if (!NETEASE_SONG_ID_REGEX.test(id)) {
      throw new Error(`Invalid NetEase song ID: ${id}`);
    }
  }
  for (const id of youtubeIds) {
    if (!YOUTUBE_VIDEO_ID_REGEX.test(id)) {
      throw new Error(`Invalid YouTube video ID: ${id}`);
    }
  }

  const segments: string[] = [];
  if (neteaseIds.length > 0) {
    segments.push(`${NETEASE_MEDIA_REF_PREFIX}${neteaseIds.join(',')}`);
  }
  if (youtubeIds.length > 0) {
    segments.push(`${YOUTUBE_MEDIA_REF_PREFIX}${youtubeIds.join(',')}`);
  }
  if (segments.length === 0) {
    throw new Error('ExternalAudioSourceRef must contain at least one valid source ID');
  }
  return segments.join(';');
}

/** 从 `song_state.media_path` 解析多平台外链引用；无合法条目返回 `null`。 */
export function parseExternalMediaRef(mediaPath: string | null | undefined): ExternalAudioSourceRef | null {
  if (typeof mediaPath !== 'string' || mediaPath.trim().length === 0) {
    return null;
  }

  const netease: string[] = [];
  const youtube: string[] = [];
  const seenNetease = new Set<string>();
  const seenYoutube = new Set<string>();

  for (const rawSegment of mediaPath.split(';')) {
    const segment = rawSegment.trim();
    if (!segment) {
      continue;
    }
    if (segment.startsWith(NETEASE_MEDIA_REF_PREFIX)) {
      const rest = segment.slice(NETEASE_MEDIA_REF_PREFIX.length);
      for (const rawId of rest.split(',')) {
        const id = rawId.trim();
        if (NETEASE_SONG_ID_REGEX.test(id) && !seenNetease.has(id)) {
          seenNetease.add(id);
          netease.push(id);
        } else if (id.length > 0 && !NETEASE_SONG_ID_REGEX.test(id)) {
          return null;
        }
      }
    } else if (segment.startsWith(YOUTUBE_MEDIA_REF_PREFIX)) {
      const rest = segment.slice(YOUTUBE_MEDIA_REF_PREFIX.length);
      for (const rawId of rest.split(',')) {
        const id = rawId.trim();
        if (YOUTUBE_VIDEO_ID_REGEX.test(id) && !seenYoutube.has(id)) {
          seenYoutube.add(id);
          youtube.push(id);
        } else if (id.length > 0 && !YOUTUBE_VIDEO_ID_REGEX.test(id)) {
          return null;
        }
      }
    } else {
      return null;
    }
  }

  if (netease.length === 0 && youtube.length === 0) {
    return null;
  }
  return { netease, youtube };
}

/** 构造存入 `song_state.media_path` 的单条 YouTube 引用字符串。 */
export function formatYoutubeMediaRef(videoId: string): string {
  if (!YOUTUBE_VIDEO_ID_REGEX.test(videoId)) {
    throw new Error(`Invalid YouTube video ID: ${videoId}`);
  }
  return `${YOUTUBE_MEDIA_REF_PREFIX}${videoId}`;
}

/** 从 `song_state.media_path` 解析首条 YouTube Video ID；非法或不存在返回 `null`。 */
export function parseYoutubeMediaRef(mediaPath: string | null | undefined): string | null {
  const parsed = parseExternalMediaRef(mediaPath);
  return parsed?.youtube[0] ?? null;
}

/**
 * 外链曲目的播放缓存键（ADR-0077 / ADR-0080）。
 *
 * 绑定 `songId + platform + trackId`，确保切换平台或更新 `.suta` 链接后缓存互不污染；
 * 播放读取、Anki 切音与启动孤儿清理必须共用同一函数。
 */
export function externalAudioCacheKey(songId: string, platform: ExternalAudioPlatform, trackId: string): string {
  return platform === 'youtube' ? `${songId}::yt:${trackId}` : `${songId}::ncm:${trackId}`;
}

/** YouTube 外链曲目的播放缓存键（`externalAudioCacheKey` 的快捷包装）。 */
export function youtubeAudioCacheKey(songId: string, videoId: string): string {
  return externalAudioCacheKey(songId, 'youtube', videoId);
}

/**
 * 按操作系统语言计算「首选外链音源」初始值（ADR-0080）：
 * `zh-CN` / `zh-Hans-CN` 默认 `'netease'`，其余地区（含 `zh-TW`/`zh-HK`/海外语言）默认 `'youtube'`。
 */
export function resolveDefaultExternalAudioPreference(locale: string | null | undefined): ExternalAudioPreference {
  if (typeof locale !== 'string') {
    return 'youtube';
  }
  const normalized = locale.trim().replaceAll('_', '-').toLowerCase();
  if (
    normalized === 'zh-cn' ||
    normalized.startsWith('zh-cn-') ||
    normalized === 'zh-hans-cn' ||
    normalized.startsWith('zh-hans-cn-')
  ) {
    return 'netease';
  }
  return 'youtube';
}
