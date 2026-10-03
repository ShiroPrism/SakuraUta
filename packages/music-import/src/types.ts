/**
 * 外部歌单导入的统一模型（design.md §2；字段名是前端契约，逐字一致）。
 */

export type ImportPlatformId = 'netease' | 'tencent' | 'kuwo' | 'kugou';

/** 取不到主平台音源时的换源顺序（排除原平台后依序撞库）。 */
export const SOURCE_FAILOVER_ORDER: readonly ImportPlatformId[] = ['kuwo', 'tencent', 'kugou'];

/** 平台展示名（用于目录命名与用户可读文案）。 */
export const PLATFORM_LABELS: Record<ImportPlatformId, string> = {
  netease: '网易云',
  tencent: 'QQ音乐',
  kuwo: '酷我',
  kugou: '酷狗'
};

/** 本包显式白名单（不依赖 Meting 对未知平台的静默回落）。 */
export const SUPPORTED_PLATFORMS: readonly ImportPlatformId[] = ['netease', 'tencent', 'kuwo', 'kugou'];

export interface RemoteTrack {
  /** 歌单所属平台（MVP 恒为 netease）。 */
  platform: ImportPlatformId;
  /** 平台曲目 id。 */
  id: string;
  /** Meting 格式化输出里的 url_id（缺省用 id）。 */
  urlId?: string;
  /** lyric_id（缺省用 id）。 */
  lyricId?: string;
  title: string;
  /** 展示用多艺人。 */
  artists: string[];
  album?: string;
  /** 可选：Meting 格式化输出不含时长，MVP 预览不展示。 */
  durationMs?: number;
  /** 平台侧可取源标记（置灰不算错误）。 */
  playable: boolean;
  unplayableReason?: 'vip' | 'copyright' | 'paid' | 'unknown';
}

export interface RemotePlaylist {
  platform: ImportPlatformId;
  id: string;
  name: string;
  coverUrl?: string;
  sourceUrl?: string;
  tracks: RemoteTrack[];
}

export type TrackOutcome = 'imported' | 'skipped' | 'failed';

export interface TrackResult {
  track: RemoteTrack;
  outcome: TrackOutcome;
  /** 换源命中平台（未换源不填）。 */
  resolvedFrom?: ImportPlatformId;
  /** failed 的显式原因（用户可读）。 */
  reason?: string;
  /** imported 的音频最终路径。 */
  targetPath?: string;
}

export interface ImportProgress {
  state: 'idle' | 'running' | 'done' | 'cancelled' | 'failed';
  playlist?: { platform: ImportPlatformId; id: string; name: string; trackCount: number };
  total: number;
  completed: number;
  succeeded: number;
  skipped: number;
  failed: number;
  currentTitle?: string;
  /** 已完成曲目（含失败原因），按完成序。 */
  results: TrackResult[];
  startedAt: number;
  finishedAt: number;
  /** 任务级错误（如歌单拉取失败）。 */
  error?: string;
}

export type ImportErrorCode =
  'bad_input' | 'playlist_unavailable' | 'network' | 'no_source' | 'no_lyrics' | 'write_failed' | 'cancelled';

export class ImportError extends Error {
  code: ImportErrorCode;

  constructor(code: ImportErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'ImportError';
    this.code = code;
    Object.setPrototypeOf(this, ImportError.prototype);
  }
}

/** 平台歌词载荷（netease/tencent 的 tlyric 可为译文行）。 */
export interface LyricPayload {
  lyric: string;
  tlyric: string;
}

/** Meting `url()` 的可下载直链结果（`url` 为空 = 不可取源）。 */
export interface MetingUrlResult {
  url: string;
  size?: number;
  br?: number;
}

/** `resolveTrackSource` 命中结果（携带后续取歌词所需的平台侧 id）。 */
export interface ResolvedTrackSource {
  url: string;
  resolvedFrom: ImportPlatformId;
  sourceId: string;
  lyricId: string;
}
