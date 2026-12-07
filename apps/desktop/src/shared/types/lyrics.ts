import { isAudioLyricSourcePath, isSutaBundlePath } from '@okashi/core';
import type { TokenDetail } from './tokenization.js';
import type { TokenLang } from './tokenize.js';

export function isExternalLrcPath(sourcePath: string | null): boolean {
  return sourcePath !== null && isAudioLyricSourcePath(sourcePath) && !isSutaBundlePath(sourcePath);
}

/**
 * 判定曲目歌词源是否支持简体译文自动转换（覆盖本地 `.lrc`、`.suta` 学习包及在线歌曲；
 * 排除 `.srt` / `.ass` / `.vtt` 等视频字幕）。
 */
export function isConvertibleLyricSource(sourceKind: 'local-file' | 'online', sourcePath: string | null): boolean {
  if (sourceKind === 'online') {
    return true;
  }
  return sourcePath !== null && isAudioLyricSourcePath(sourcePath);
}

/** Raw indexed lines returned by `/api/song-lines`, before same-time grouping. */
export interface SongLine {
  time: number;
  rawText: string;
  /** Seconds. LRC has no authored end time and returns null. */
  endTime: number | null;
  rubyText?: string;
  romajiText?: string;
  isExternalLrc?: true;
}

/** 本地 LRC 源文件中的一个时间戳 token：物理行 + 行内序号。 */
export interface LyricsEditTokenRef {
  lineIndex: number;
  tokenIndex: number;
}

export interface LyricsTimelineLineEdit {
  group: LyricsEditTokenRef[];
  targetTimeMs: number;
}

export interface LyricsTimelineEditRequest {
  songId: string;
  sourceFingerprint: string;
  globalDeltaMs?: number;
  lineEdits?: LyricsTimelineLineEdit[];
}

/** 编辑 `.suta` 学习包 `audioSources` 外链（每行一个网易云 / YouTube 链接或 ID；空数组表示清除该平台）。 */
export interface LyricsAudioSourcesEditRequest {
  songId: string;
  sourceFingerprint: string;
  netease: string[];
  youtube: string[];
}

/**
 * `/api/lyrics-metadata` 与时间轴保存响应的公共歌词元信息形状。
 *
 * `songId` 只在 API 响应层存在；文件读取层不持有它，handler 会补上。
 */
export interface LyricsMetadataPayload {
  songId: string;
  sourcePath: string;
  sourceKind: 'local-file' | 'online';
  tags: Array<{
    key: string;
    label: string;
    value: string;
    rawText: string;
    href?: string;
  }>;
  entries: Array<{
    time: number;
    timestampLabel: string;
    rawText: string;
    language?: TokenLang | null;
    translationText?: string;
    romajiText?: string;
    tokens?: TokenDetail[];
    editGroup?: LyricsEditTokenRef[];
  }>;
  sourceFingerprint?: string;
  editable?: boolean;
}

export interface LyricsTimelineEditResponse {
  songId: string;
  indexQueued: boolean;
  undoAvailable: boolean;
  metadata: LyricsMetadataPayload | null;
}

export interface LyricsAudioSourcesEditResponse {
  songId: string;
  indexQueued: boolean;
  metadata: LyricsMetadataPayload | null;
}

export interface LyricsTimelineUndoResponse {
  songId: string;
  indexQueued: boolean;
  metadata: LyricsMetadataPayload | null;
}
