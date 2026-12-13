/**
 * 本地音频条目稳定根作用域前缀（ADR-0086）。
 * 形如 `root:<8位hex>/<相对路径>`，保持浏览器安全（不依赖 Node 内置模块）。
 */
export const LOCAL_AUDIO_ROOT_SONG_ID_PREFIX = 'root:';

const SCOPED_AUDIO_SONG_ID_REGEX = /^root:[0-9a-f]{8}\//;

export function isScopedAudioSongId(songId: string): boolean {
  return SCOPED_AUDIO_SONG_ID_REGEX.test(songId);
}

export function buildScopedAudioSongId(rootHash: string, relativePath: string): string {
  return `${LOCAL_AUDIO_ROOT_SONG_ID_PREFIX}${rootHash}/${relativePath}`;
}

export function stripAudioRootPrefix(songId: string): string {
  return songId.replace(SCOPED_AUDIO_SONG_ID_REGEX, '');
}

/**
 * songId 兜底展示解析（@okashi/core 浏览器安全单点实现）。
 *
 * songId 约定为 `Artist - Title`（标题自身可能包含 ` - `，因此仅首段是歌手）。
 * 目录前缀（含 `root:<8位hex>/` 与子目录路径）在拆分前统一剥离，只取 basename。
 */
export interface ParseSongIdFallbackOptions {
  unknownArtist?: string;
}

export function parseSongIdFallback(
  songId: string,
  options?: ParseSongIdFallbackOptions
): { artist: string; title: string } {
  const unknownArtist = options?.unknownArtist ?? 'Unknown Artist';
  const stripped = stripAudioRootPrefix(songId);
  const lastSeparator = Math.max(stripped.lastIndexOf('/'), stripped.lastIndexOf('\\'));
  const base = lastSeparator >= 0 ? stripped.slice(lastSeparator + 1) : stripped;
  const source = base || stripped;
  const parts = source.split(' - ');
  if (parts.length >= 2) {
    return {
      artist: parts[0] || unknownArtist,
      title: parts.slice(1).join(' - ') || source
    };
  }
  return {
    artist: unknownArtist,
    title: source
  };
}
