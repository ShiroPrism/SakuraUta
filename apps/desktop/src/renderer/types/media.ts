/**
 * Renderer 侧的媒体 API 载荷类型。
 *
 * 响应结构的事实来源是 `src/main/handlers/mediaHandlers.ts`（`SongMetadata` /
 * `/api/song-lines` 的行结构）。renderer 不能跨层 import main（见 apps/desktop/AGENTS.md
 * 的分层边界），因此在此声明同构类型；两边形状变更时必须同步。
 */

import type { SongAudioSourceKind } from '@okashi/core';

export type { SongLine } from '@shared/types/lyrics.js';

/** `/api/song-metadata` 返回的歌曲元数据。 */
export interface SongMetadata {
  songId: string;
  title: string;
  artist: string;
  album: string;
  hasCover: boolean;
  modifiedAt?: number;
  fileSize?: number;
  audioSource?: SongAudioSourceKind;
}
