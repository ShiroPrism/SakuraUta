/**
 * `@okashi/lyric-parser` —— 带时间戳的文本行 → 结构化行。
 *
 * 0.29.0 起本包同时承载两种方言（C1 design.md §1 / ADR-0029）：
 * - LRC（`./lrc.js`）：既有实现，**纯搬迁**，导出名与签名一字不改；
 * - 字幕 ASS / SRT（`./subtitle/index.js`）：ADR-0027/0029 的新能力。
 *
 * 包名暂时不精确（它现在也解析字幕），保持不改名是为了不打断 `dist` 解析链
 * 与历史恢复链，取舍写进 ADR-0029 的 Consequences。
 */

export {
  extractLrcMediaSource,
  isCreditLine,
  normalizeYoutubeVideoId,
  parseLrc,
  parseLrcLine,
  parseLrcWithStats,
  type LrcExternalMediaSource,
  type LrcMediaSourceParseResult,
  type ParsedLrcResult
} from './lrc.js';
export {
  LrcTimelineEditError,
  applyLrcTimelineEdit,
  scanLrcTimeline,
  type LrcTimelineEditErrorCode,
  type LrcTimelineEditOptions,
  type LrcTimelineLineEdit,
  type LrcTimelineToken,
  type LrcTimelineTokenRef
} from './lrc-timeline-editor.js';

export { decodeSubtitleBuffer, detectSubtitleFormat, parseSubtitle } from './subtitle/index.js';
export type {
  DecodedSubtitle,
  SubtitleEncoding,
  SubtitleFormat,
  SubtitleLanguageHint,
  SubtitleLine,
  SubtitleLineRole,
  SubtitleParseOptions,
  SubtitleParseResult,
  SubtitleRoleSource
} from './subtitle/index.js';
