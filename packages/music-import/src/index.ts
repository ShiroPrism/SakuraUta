/**
 * `@okashi/music-import` —— 外部歌单导入（网易云歌单 → 取源/换源/歌词 → 落盘并入本地曲库）。
 *
 * Node 可独立导入、可单测；无 Electron 依赖。provider 唯一引用点隔离在
 * `providers/meting.ts`（ADR-0041）。导入产物是普通音频 + 同名 `.lrc`，
 * 后续由既有扫描 / 索引 / 播放 / 词典链路原样接管。
 */

export * from './types.js';

export { parsePlaylistId } from './playlist-url.js';
export { normalizeForMatch, isTrackMatch } from './match.js';

export {
  ARTIST_SEPARATOR,
  AUDIO_EXTENSIONS,
  MAX_EXTENSION_LENGTH,
  MAX_FILE_NAME_LENGTH,
  UNKNOWN_NAME,
  buildPlaylistDirName,
  buildTrackBase,
  buildTrackFileName,
  numberedBase,
  numberedFileName,
  sanitizeSegment,
  truncateFileName,
  truncateText
} from './naming.js';

export { mergeTranslation } from './lyrics.js';

export { createMetingClient, METING_MIN_INTERVAL_MS } from './providers/meting.js';
export type { MetingClient } from './providers/meting.js';

// gdstudio 解析通道（ADR-0043）：VIP 曲的唯一完整音源来源，仅覆盖 netease。
export { createGdstudioClient, GDSTUDIO_API_BASE, GDSTUDIO_MAX_ATTEMPTS } from './providers/gdstudio.js';
export type { GdstudioClient } from './providers/gdstudio.js';

export {
  createLrclibClient,
  LRCLIB_BASE_URL,
  LRCLIB_TIMEOUT_MS,
  LRCLIB_USER_AGENT,
  parseRetryAfter
} from './providers/lrclib.js';
export type { LrclibClient, LrclibClientOptions, LrclibQuery } from './providers/lrclib.js';

export { IMPORT_DIR_NAME, audioExists, planImport } from './planner.js';
export type { PlanEntry, PlanOptions } from './planner.js';

export {
  DEFAULT_DOWNLOAD_CONCURRENCY,
  downloadFile,
  downloadFiles,
  mapWithConcurrency,
  resolveAudioExtension
} from './downloader.js';
export type { DownloadBatchOptions, DownloadOptions, DownloadTask } from './downloader.js';

export { IMPORT_DOWNLOAD_CONCURRENCY, resolveTrackSource, runImport } from './import-runner.js';
export type { ImportRunnerDeps, RunImportOptions, SourceResolutionDeps } from './import-runner.js';

// 在线导入与运行时解析（ADR-0042）：仅保存在线模式与在线播放/封面。
export { hasTimelineLrc, runOnlineImport } from './online-runner.js';
export type { OnlineRunnerDeps, RunOnlineImportOptions } from './online-runner.js';
export { resolveCoverUrl, resolvePlaybackUrl } from './playback.js';
export type { PlaybackSourceInput, ResolvedPlaybackUrl } from './playback.js';
