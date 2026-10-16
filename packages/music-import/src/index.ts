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

// 曲单路由（ADR-0044）：跨平台同曲判定的新口径（Vocal 异名 + 艺人集合 + 时长闸门）。
// ⚠️ 与 `isTrackMatch` **并存不替换** —— 后者是 ADR-0043 决策 3.3 的假阳性修复产物，
// 服务换源路径；本模块服务路由场景，两者的「同��」取舍不同。
export { DURATION_TOLERANCE, matchTrackIdentity, msToSec } from './track-identity.js';
export type { IdentityCandidate, IdentitySource } from './track-identity.js';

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

// 曲单路由（ADR-0044）：外部平台歌单**匿名**读元数据 → 网易云解析完整音源。
// 全程零凭据；不经原平台取源，故 `platform_marked` 归类在本路径下不适用。
export { countFailuresByReason, describeRoute, routeTrack, routeTracks } from './route-to-netease.js';
export type { RouteDeps, RoutedTrack } from './route-to-netease.js';

// 账号会话与登录态取源（ADR-0045；Trellis 10-16-netease-account-login）：
// QR 登录 / 登录态 / 个人歌单 id 与详情 / 完整性闸门 / 登录态取源段。
export {
  NeteaseSessionError,
  cookiePairsFromSetCookie,
  createNeteaseSessionClient,
  encodeEapi,
  feeToPlayability,
  mapDetailSongToRemoteTrack
} from './providers/netease-session.js';
export type {
  NeteaseAccountInfo,
  NeteasePlaylistSummary,
  NeteaseQrCheckResult,
  NeteaseQrStatus,
  NeteaseRefreshResult,
  NeteaseSessionClient,
  NeteaseSessionClientOptions,
  NeteaseSessionErrorCode
} from './providers/netease-session.js';
export { TRIAL_CLIP_BYTES, judgeSourceCompleteness } from './completeness.js';
export type { CompletenessInput, CompletenessVerdict } from './completeness.js';
export { createMetingSessionSource } from './session-source.js';
export type { MetingSessionSourceDeps } from './session-source.js';
export { createQqAnonClient } from './providers/qq-anon.js';
export type { QqAnonClient } from './providers/qq-anon.js';
export { createKuwoAnonClient, makeSecret } from './providers/kuwo-anon.js';
export type { KuwoAnonClient } from './providers/kuwo-anon.js';
// 酷狗（ADR-0044 修订记录 2026-10-08 #2）：gcid 页提取 specialid → `mobiles` 端点零签名读全量。
export { createKugouAnonClient, extractSpecialId, splitKugouFilename } from './providers/kugou-anon.js';
export type { KugouAnonClient } from './providers/kugou-anon.js';
