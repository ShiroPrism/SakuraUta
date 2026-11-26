/**
 * Renderer 侧的媒体 API 载荷类型。
 *
 * 响应结构的事实来源是 `src/main/handlers/mediaHandlers.ts`（`SongMetadata` /
 * `/api/song-lines` 的行结构）。renderer 不能跨层 import main（见 apps/desktop/AGENTS.md
 * 的分层边界），因此在此声明同构类型；两边形状变更时必须同步。
 */

import type { SongAudioSourceKind } from '@okashi/core';

/** `/api/song-lines` 返回的单行歌词（时间轴渲染与分词行同步共用）。 */
export interface SongLine {
  time: number;
  rawText: string;
  /**
   * 该行的**自带结束时间**（秒），来自字幕源文件（ADR-0032）。
   *
   * `null` = 这一行没有自带结束时间：`.lrc` 行**全部**如此（格式里没有结束时间），
   * 消费方须退回既有的"下一行 − 0.2s"推断。因此**不能**把 `null` 当成 0 或当成"没有时限"。
   */
  endTime: number | null;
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
  audioSource?: SongAudioSourceKind;
}
