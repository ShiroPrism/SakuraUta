/**
 * Renderer 侧的媒体 API 载荷类型。
 *
 * 响应结构的事实来源是 `src/main/handlers/mediaHandlers.ts`（`SongMetadata` /
 * `/api/song-lines` 的行结构）。renderer 不能跨层 import main（见 apps/desktop/AGENTS.md
 * 的分层边界），因此在此声明同构类型；两边形状变更时必须同步。
 */

/** `/api/song-lines` 返回的单行歌词（时间轴渲染与分词行同步共用）。 */
export interface SongLine {
  time: number;
  rawText: string;
  rubyText?: string;
  romajiText?: string;
}

/** `/api/song-metadata` 返回的歌曲元数据。 */
export interface SongMetadata {
  songId: string;
  title: string;
  artist: string;
  album: string;
  hasCover: boolean;
}
