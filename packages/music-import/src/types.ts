/**
 * 外部歌单导入的统一模型（design.md §2；字段名是前端契约，逐字一致）。
 */

import type { RemoteLyricState } from '@okashi/core';

export type ImportPlatformId = 'netease' | 'tencent' | 'kuwo' | 'kugou';

/**
 * 取不到主平台音源时的换源顺序（排除原平台后依序撞库）。
 *
 * ADR-0043 决策 3.1：**tencent 已摘除** —— `c.y.qq.com/soso/fcgi-bin/client_search_cp`
 * 对匿名请求返回 HTTP 500 空 body（实测 20/20 全 500，8/8 候选全空、0 次命中），
 * 且每次耗时约 5.2 秒。在 420 首规模的导入里白等约 208 秒，占总耗时约 50%。
 * 摘除**不改变 `sourceFailed` 语义**（本轮它一次都没成功过）。
 */
export const SOURCE_FAILOVER_ORDER: readonly ImportPlatformId[] = ['kuwo', 'kugou'];

/** 平台展示名（用于目录命名与用户可读文案）。 */
export const PLATFORM_LABELS: Record<ImportPlatformId, string> = {
  netease: '网易云',
  tencent: 'QQ音乐',
  kuwo: '酷我',
  kugou: '酷狗'
};

/**
 * 取源失败的**三类成因**（ADR-0043 决策 5）。
 *
 * 合并为单一计数会让「接口腐烂」伪装成「用户没版权」—— 事实 2 里 tencent 端点已死、
 * kuwo 整平台已死，这两个故障长期不可见正源于此。三类的补救手段完全不同：
 * - `platform_marked`：原平台只给试听片段 → 需换**解析通道**（gdstudio）
 * - `no_match`：换源撞库没撞上 → 需修**匹配**或换换源顺序
 * - `no_url`：撞上了但直链为空 → 需登录态/付费态才可能解
 */
export type SourceFailureReason = 'platform_marked' | 'no_match' | 'no_url';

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
  /**
   * 平台侧标记的不可取源原因（**仅当 `playable === false` 时有意义**）。
   *
   * ⚠️ 语义更正（ADR-0043 决策 1）：`vip` **不是「取不到音源」**，而是
   * 「**原平台只能提供试听片段，需要换解析通道**」。实测（2026-10-06）：网易云对 `fee=1`
   * 曲返回 HTTP 200 但恒定 **481,115 字节 / 30.000 秒 / 128kbps** 的试听片段；
   * `fee=0` 曲则返回完整曲目（33 首抽样时长比 0.9998–1.0000）。
   * 与「全部通道都拿不到完整音源」（见 `SourceFailureReason`）是不同的东西，不可合并。
   */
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
  /** `code === 'no_source'` 时携带的失败归类（ADR-0043 决策 5）。 */
  failure?: SourceFailure;

  constructor(code: ImportErrorCode, message?: string, options?: { failure?: SourceFailure }) {
    super(message ?? code);
    this.name = 'ImportError';
    this.code = code;
    if (options?.failure) {
      this.failure = options.failure;
    }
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
  /**
   * 仅 gdstudio 通道填：**判定「url 为空」之前一共尝试了几次**（3 = 三次都返回空 url）。
   *
   * 存在的理由（2026-10-07）：空 `url` 既可能是「该 id 真的不可取源」，也可能是
   * 「这一次上游没出 url」。调用方要向上报显式区分这两种情况，前者才是
   * 「换通道也没用」，后者只是「本次运气不好」。
   */
  emptyRetries?: number;
  /**
   * 网易云 v0 url 响应的**试听片段信号**（从 `meting.raw` 的 `data[0]` 读取，
   * meting 的解码输出会把它丢掉）。语义三态：
   * - `{...}` = 服务端明确返回了试听区间 ⇒ **片段**；
   * - `null` = 服务端明确无试听区间 ⇒ 倾向完整；
   * - `undefined` = raw 不可读 / 平台字段不存在 ⇒ 信号未知（退字节指纹，见 completeness.ts）。
   */
  freeTrialInfo?: { start?: number; end?: number } | null;
  /** 网易云 v0 url 响应的逐曲状态码（`data[0].code`，404 = 无版权/下架）。非 netease 通道不填。 */
  sourceCode?: number;
}

/** `resolveTrackSource` 命中结果（携带后续取歌词所需的平台侧 id）。 */
export interface ResolvedTrackSource {
  url: string;
  resolvedFrom: ImportPlatformId;
  sourceId: string;
  lyricId: string;
  /**
   * 实际取源的**解析通道**标识（ADR-0043 决策 2）。
   *
   * 与 `resolvedFrom` 正交：`resolvedFrom` 是**平台**，本字段是**通道**。
   * 例：`resolvedFrom='netease'` + `channel='gdstudio'` =「仍是网易云的曲目，但通过 gdstudio
   * 这条第三方聚合通道取的完整音源」—— 需要它是因为原平台通道只给试听片段。
   *
   * 落库为 `remote_tracks.source_provider`，供UI 标注实际来源（失败必须显式上报，ADR-0011）。
   */
  channel?: SourceChannel;
}

/**
 * 取源通道（ADR-0043「解析通道」词条的实现侧标识；ADR-0045 增 `netease-session`）。
 *
 * - `'platform'`：平台官方接口（经`@meting/core`）
 * - `'gdstudio'`：第三方聚合接口，仅覆盖 netease
 * - `'netease-session'`：**账号登录态**通道（用用户自己的会话 cookie 解析；
 *   会员曲可拿完整音源，非会员仍会返回试听片段 —— 必须过完整性闸门）
 *
 * ⚠️ 不是 `ImportPlatformId` —— 通道 ≠ 平台（见 `ResolvedTrackSource.channel`）。
 */
export type SourceChannel = 'platform' | 'gdstudio' | 'netease-session';

/** `SourceChannel` 的用户可读名（UI 标注实际取源来源）。 */
export const SOURCE_CHANNEL_LABELS: Record<SourceChannel, string> = {
  platform: '平台官方',
  gdstudio: 'GD音乐台',
  'netease-session': '账号登录态'
};

/**
 * 登录态取源的结果（`session-source.ts` 产出；六类区分的内部形状）。
 *
 * `failure` 是**段内归类**（不进 `SourceFailureReason` 枚举——那是整链失败后的对外口径，
 * 由既有三段决定；本段只负责把「为什么没用登录态」说清楚）。
 */
export interface SessionSourceAttempt {
  ok: boolean;
  /** `ok=true` 时的完整音源直链。 */
  url?: string;
  failure?: 'no_entitlement' | 'no_copyright' | 'session_invalid' | 'network' | 'unverified';
  /** 用户可读的段内说明（失败时进整链 attempts 摘要；不含 cookie）。 */
  detail?: string;
}

/**
 * 登录态取源的注入面（Trellis `10-16-netease-account-login` 批 2）。
 *
 * `null` = 当前无会话（该段整体跳过，零网络开销 ⇒ 未登录行为与今天逐字一致）。
 * 实现方（desktop main）负责：拿会话 cookie → 解析 → **完整性判定** →
 * `session_invalid` 时标记会话失效。本包侧（`session-source.ts`）给实现参考。
 */
export interface SessionSourceProvider {
  tryResolveFullSource(track: RemoteTrack): Promise<SessionSourceAttempt | null>;
}

/**
 * 取源失败的显式分类（ADR-0043 决策 5）。
 *
 * 携带在 `ImportError` 上，供调用方按类累计 —— 不可只记一个字符串。
 */
export interface SourceFailure {
  reason: SourceFailureReason;
  /** 用户可读的尝试摘要（哪些通道/平台、各自失败原因）。 */
  detail: string;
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
    /** 实际取源的解析通道（ADR-0043 决策 2）。`platform` 时与 ADR-0043 之前的行为一致。 */
    channel: SourceChannel;
  };
  /** 取源失败的归类（仅 `source` 缺失时填，供 UI 分类计数与明细展示）。 */
  sourceFailure?: SourceFailure;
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
  /**
   * 取源失败**按成因分类**的计数（ADR-0043 决策 5）。
   * 三类之和恒等于 `sourceFailed`；`platform_marked` = 原平台只给试听片段（可换通道救）、
   * `no_match` = 换源撞库没撞上、`no_url` = 撞上了但直链为空。
   */
  sourceFailedByReason: Record<SourceFailureReason, number>;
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
