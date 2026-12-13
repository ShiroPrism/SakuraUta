/**
 * 封面图的进程内 HTTP 地址。
 *
 * 与 `utils/audioUrl.ts` / `utils/mediaUrl.ts` 并列且**各自唯一**：拼接只在本模块出现一次。
 * 此前这条规则被手抄了三份（`useNowPlaying` 的 `currentCoverUrl`、`SongListPanel` 的
 * `coverUrl`、`useAppearance` 的专辑封面背景），三份各自写死基址 —— 改端口或改绑定地址时
 * 必然漏改，而且 `<img src>` 与 CSS `background-image` 两个消费场景会静默分叉。
 *
 * 端点由 `main/handlers/mediaHandlers.ts` 提供。
 */
import { API_BASE } from './apiBase.js';

/**
 * 根据音频文件修改时间与字节大小构造封面缓存版本串，用于在歌曲文件变更后刷新浏览器封面缓存。
 */
export const buildSongCoverVersion = (modifiedAt?: number, fileSize?: number): string | undefined => {
  const mtime =
    typeof modifiedAt === 'number' && Number.isFinite(modifiedAt) && modifiedAt > 0 ? Math.floor(modifiedAt) : 0;
  const size = typeof fileSize === 'number' && Number.isFinite(fileSize) && fileSize > 0 ? Math.floor(fileSize) : 0;
  if (mtime === 0 && size === 0) {
    return undefined;
  }
  return size > 0 ? `${mtime}-${size}` : String(mtime);
};

export const getSongCoverUrl = (songId: string, version?: number | string | null): string => {
  const base = `${API_BASE}/api/cover-file?songId=${encodeURIComponent(songId)}`;
  if (version === undefined || version === null || version === '' || version === 0) {
    return base;
  }
  return `${base}&v=${encodeURIComponent(String(version))}`;
};

/**
 * 在线歌单封面（ADR-0042）：歌单封面不是曲目属性，用 `playlistId` 参数走同一端点
 * （端点的远程分支在 `mediaHandlers.handleRemoteCoverRequest`）。
 */
export const getPlaylistCoverUrl = (playlistId: number): string =>
  `${API_BASE}/api/cover-file?playlistId=${encodeURIComponent(String(playlistId))}`;
