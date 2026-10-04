/**
 * 外部歌单导入的统一模型（design.md §2；字段名是前端契约，逐字一致）。
 */

import type { RemoteLyricState } from '@okashi/core';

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
  /** 封面身份（Meting 格式化输出的 `pic_id`）：封面按独立资源**运行时解析**，不存图片 URL。 */
  picId?: string;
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

/**
 * 在线导入的逐曲结果（ADR-0042）。
 *
 * 与落盘导入的关键差异：**取源是 best-effort** —— 取源失败不使该曲失败（歌词仍尽力抓取，
 * 曲目仍进目录，只是「不可在线播放」）。`source` 只携带平台与 id：**播放直链是运行时临时值，
 * 不进结果也不落库**（`url` 在 `resolveTrackSource` 返回后即弃）。
 */
export interface OnlineTrackResult {
  track: RemoteTrack;
  /** 取源命中（换源后 `resolvedFrom` 与原平台不同）；失败时为 undefined。 */
  source?: {
    resolvedFrom: ImportPlatformId;
    sourceId: string;
    lyricId: string;
  };
  /** 合并译文后的 LRC 文本（`lyricState === 'ok'` 时非空）。 */
  lyricLrc?: string;
  lyricState: RemoteLyricState;
  /** 降级 / 失败的显式原因（取源失败、歌词无时间轴……），用户可读；全成功时不填。 */
  reason?: string;
}

/** 在线导入的进度快照（worker 进度事件与 UI 共用形状）。 */
export interface OnlineImportProgress {
  /** `idle` = 尚无在线导入（状态端点初始快照）。 */
  state: 'idle' | 'running' | 'done' | 'cancelled' | 'failed';
  playlist?: { platform: ImportPlatformId; id: string; name: string; trackCount: number };
  total: number;
  completed: number;
  /** 歌词已收（时间轴）的曲目数。 */
  lyricOk: number;
  /** 无歌词曲目数（missing + untimed）：显式计入，不伪装成完整在线歌曲。 */
  lyricMissing: number;
  /** 取源失败的曲目数（曲目仍进目录，标注不可在线播放）。 */
  sourceFailed: number;
  currentTitle?: string;
  results: OnlineTrackResult[];
  startedAt: number;
  finishedAt: number;
  /**
   * 逐阶段累计耗时（毫秒）：`network` = 取源 + 歌词链的网络段；`db` = `onTrack` 落库段。
   * 供导入提速决策量化（任务级细分，不逐曲上报）。
   */
  timingsMs: { network: number; db: number };
  /** 任务级错误（如歌单拉取失败 / 落库失败）。 */
  error?: string;
}
