import { parseSongIdFallback as parseCoreSongIdFallback, stripMediaPrefix } from '@okashi/core';

/**
 * songId 兜底展示信息。
 *
 * 委托 `@okashi/core` 的 `parseSongIdFallback`（先取 basename 再拆分 `Artist - Title`），
 * 未知歌手沿用前端卡片占位 `'-'`。
 */
export const parseSongIdFallback = (songId: string): { artist: string; title: string } =>
  parseCoreSongIdFallback(songId, { unknownArtist: '-' });

/**
 * 视频条目的展示身份。
 *
 * 视频文件名不是 `Artist - Title`：把整串交给音频兜底解析会把首段（甚至完整文件名）
 * 误当成歌手。视频只取去掉 `video:` 命名空间与目录后的完整 basename，且永远没有歌手。
 * songId 由扫描器去扩展名并统一为 `/`，这里只做结构性拆分，不清洗发布组标签。
 *
 * 本函数接受带或不带 `video:` 的路径，但**不负责判定媒体类型** —— 调用方必须已经从
 * 「当前媒体」得到 video 身份。空 basename 返回空 `title`，占位文案由调用方决定。
 */
export const parseVideoSongIdFallback = (songId: string): { artist: string; title: string } => {
  const mediaPath = stripMediaPrefix(songId);
  const lastSeparator = Math.max(mediaPath.lastIndexOf('/'), mediaPath.lastIndexOf('\\'));

  return {
    artist: '',
    title: mediaPath.slice(lastSeparator + 1)
  };
};
