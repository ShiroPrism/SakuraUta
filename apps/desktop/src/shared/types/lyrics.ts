import type { TokenDetail } from './tokenization.js';
import type { TokenLang } from './tokenize.js';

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

export interface LyricsTimelineSidecarResult {
  status: 'retimed' | 'skipped' | 'failed';
  reason?: string;
  message?: string;
}

/**
 * `/api/lyrics-metadata` 与时间轴保存响应的公共歌词元信息形状。
 *
 * `songId` 只在 API 响应层存在；文件读取层不持有它，handler 会补上。
 */
export interface LyricsMetadataPayload {
  songId: string;
  sourcePath: string;
  tags: Array<{
    key: string;
    label: string;
    value: string;
    rawText: string;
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
  sidecar: LyricsTimelineSidecarResult;
  indexQueued: boolean;
  undoAvailable: boolean;
  metadata: LyricsMetadataPayload | null;
}

export interface LyricsTimelineUndoResponse {
  songId: string;
  indexQueued: boolean;
  metadata: LyricsMetadataPayload | null;
}
