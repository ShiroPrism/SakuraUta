/**
 * 在线歌单与远程曲目的跨层类型（ADR-0042）。
 *
 * main 侧的读面（`remoteLibraryService`）组装这些形状，`/api/remote-playlists*` 原样返回，
 * renderer（`useRemotePlaylists` / `PlaylistView`）消费同一份声明 —— 跨层契约只此一处。
 */

import type { RemoteLyricState } from '@okashi/core';

export interface RemotePlaylistSummary {
  /** 本地行 id（详情端点与封面端点用它的 `playlistId`）。 */
  rowId: number;
  /** 来源平台（批 1 恒为 'netease'）。 */
  provider: string;
  externalPlaylistId: string;
  name: string;
  coverUrl: string | null;
  /** 上次同步时间（毫秒时间戳；导入即一次同步）。 */
  lastSyncedAt: number;
  createdAt: number;
  trackCount: number;
}

export interface RemotePlaylistDetailInfo extends RemotePlaylistSummary {
  description: string | null;
  sourceUrl: string | null;
}

export interface RemotePlaylistDetailTrack {
  /** `remote:<provider>:<externalId>`（播放/封面/歌词查询的键）。 */
  songId: string;
  title: string;
  artists: string[];
  album: string | null;
  durationMs: number;
  /** 歌词状态：ok = 已收时间轴歌词（可搜）；missing / untimed = 显式「✗」。 */
  lyricState: RemoteLyricState;
  /**
   * 导入期的平台受限标记（false = 平台未向匿名态提供完整音源）。
   * 不是播放期绝对不可播判据；运行时取源结果才是最终裁决。
   */
  playable: boolean;
  unplayableReason: string | null;
  /** 已下载为本地后的本地 songId（未下载为 null）——详情页据此显示「本地」。 */
  localSongId: string | null;
  /** 封面身份（`pic_id`）；封面按独立资源经 `/api/cover-file?songId=` 运行时解析。 */
  coverPicId: string | null;
  /** 播放缓存状态（ADR-0042）：none = 未缓存；caching = 抓取中；cached = 已缓存。 */
  cacheState: 'none' | 'caching' | 'cached';
}

export interface RemotePlaylistDetail {
  playlist: RemotePlaylistDetailInfo;
  tracks: RemotePlaylistDetailTrack[];
}

export interface RemotePlaylistsResponse {
  playlists: RemotePlaylistSummary[];
}

/** 下载为本地任务的进度快照（ADR-0042；main 侧服务与 renderer 共用形状）。 */
export interface RemoteDownloadStatus {
  state: 'idle' | 'running' | 'done' | 'cancelled' | 'failed';
  total: number;
  completed: number;
  failed: number;
  currentTitle?: string;
  error?: string;
  startedAt: number;
  finishedAt: number;
}
