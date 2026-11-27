/**
 * songId 兜底展示解析（@okashi/core 浏览器安全单点实现）。
 *
 * songId 约定为 `Artist - Title`（标题自身可能包含 ` - `，因此仅首段是歌手）。
 * 若 songId 带目录前缀（如歌单导入或专辑子目录）且 basename 本身含 ` - `，先取 basename 再拆分。
 */
export interface ParseSongIdFallbackOptions {
  unknownArtist?: string;
}

export function parseSongIdFallback(
  songId: string,
  options?: ParseSongIdFallbackOptions
): { artist: string; title: string } {
  const unknownArtist = options?.unknownArtist ?? 'Unknown Artist';
  const base = songId.split('/').pop() ?? songId;
  const source = base.includes(' - ') ? base : songId;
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
