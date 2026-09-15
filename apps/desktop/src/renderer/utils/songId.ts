/**
 * songId 兜底展示信息。
 *
 * songId 由扫描器规范化为 `Artist - Title`（标题自身可能再含 ` - `，故只有首段是歌手）。
 * 元数据接口（`/api/song-metadata`）不可用或尚未返回时，界面用本函数兜底，
 * 不再出现「只有一串路径」的占位。
 */
export const parseSongIdFallback = (songId: string): { artist: string; title: string } => {
  const [artist = '', ...titleParts] = songId.split(' - ');
  const title = titleParts.join(' - ');

  return {
    artist: artist || '-',
    title: title || songId
  };
};
