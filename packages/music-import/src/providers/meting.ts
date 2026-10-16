import Meting from '@meting/core';
import { ImportError, PLATFORM_LABELS, SUPPORTED_PLATFORMS } from '../types.js';
import { NeteaseSessionError, feeToPlayability } from './netease-session.js';
import type { ImportPlatformId, LyricPayload, MetingUrlResult, RemotePlaylist, RemoteTrack } from '../types.js';

/**
 * `@meting/core` 的**唯一引用点**（ADR-0041 决策 2，架构门禁 `import-provider-single-implementation`）。
 *
 * 收敛职责：
 * - 把 Meting 的「JSON 字符串 + 静默失败」收敛成本包的 `RemoteTrack/RemotePlaylist/LyricPayload`；
 * - 平台 API **串行 + 最小间隔 250ms**（Meting 自带 20s 超时 + 3 次重试，但无并发控制）；
 * - 失败**显式抛 `ImportError`**，绝不吞成空结果（ADR-0011）。
 *
 * 说明：`url()` / `lyric()` 额外接收 `platform`（换源后需在原平台之外取源/取歌词），
 * 这是 design.md §3 接口清单的落地必要参数。
 */

/** 串行队列 + 最小间隔（历史值）：保证平台 API 不并发、两次请求间隔 ≥ minIntervalMs。
 *
 * @deprecated ADR-0043 决策 4.2：**节流已移除**（串行保留，理由见 `SerialGate`）。
 * 原实现用 250ms 串行节流防平台风控，但实测（2026-10-06）平台并不限流 —— 8 路并发 0 拒绝、
 * 20 req/s 高频探测 0 错误且延迟无退化；而 netease 的真实 RTT 仅 48–59 ms，节流是网络耗时的
 * **5 倍**。420 首规模的导入里，该节流对 828 次请求造成约 **167 秒**纯空等（约占总耗时 40%）。
 * 保留此符号仅为让「为什么曾有节流」在代码里可查（其动机在原注释与 `git log` 中均无记录）。
 */
export const METING_MIN_INTERVAL_MS = 250;

export interface MetingClient {
  playlist(id: string): Promise<RemotePlaylist>;
  url(id: string, platform: ImportPlatformId, br?: number): Promise<MetingUrlResult>;
  lyric(id: string, platform: ImportPlatformId): Promise<LyricPayload>;
  search(keyword: string, platform: ImportPlatformId): Promise<RemoteTrack[]>;
  /** 封面身份（pic_id）→ 图片 URL（格式化输出 `{"url": ...}`）。ADR-0042：封面按独立资源运行时解析。 */
  pic(id: string, platform: ImportPlatformId, size?: number): Promise<MetingUrlResult>;
}

/**
 * 从搜索请求的 `raw` 响应里取逐曲时长（**毫秒**，按曲目 id 索引）。
 *
 * ⚠️ **必须从 `raw` 取**：Meting 的格式化输出不含时长（见 `search()` 内注释）。
 * 时长字段随平台而异：netease 用 `duration`、部分端点用 `dt`（实测 `dt=156972` = 157秒，
 * 即**毫秒**）。两者都收，取到即用。
 *
 * 解析失败一律返回空Map —— 时长缺失会让路由的闸门判负，但**不该让整次搜索失败**。
 */
export function parseSearchDurations(raw: string | null): Map<string, number> {
  const durations = new Map<string, number>();
  if (!raw) return durations;

  let root: unknown;
  try {
    root = JSON.parse(raw);
  } catch {
    return durations;
  }
  if (!root || typeof root !== 'object' || Array.isArray(root)) return durations;

  // netease：`result.songs[]`；其他平台：`data.list[]` / `data.info[]`
  const candidates: unknown[] = [];
  const collect = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const item of node) collect(item);
      return;
    }
    if (!node || typeof node !== 'object') return;
    const record = node as Record<string, unknown>;
    if (typeof record.id === 'number' || typeof record.hash === 'string' || typeof record.songmid === 'string') {
      candidates.push(record);
      return;
    }
    for (const key of ['songs', 'list', 'info', 'song', 'result', 'data']) {
      if (key in record) collect(record[key]);
    }
  };
  collect(root);

  for (const item of candidates) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const id =
      typeof record.id === 'number'
        ? String(record.id)
        : typeof record.songmid === 'string'
          ? record.songmid
          : typeof record.hash === 'string'
            ? record.hash
            : '';
    if (!id) continue;
    const duration =
      typeof record.duration === 'number' ? record.duration : typeof record.dt === 'number' ? record.dt : undefined;
    if (duration !== undefined && Number.isFinite(duration) && duration > 0) {
      durations.set(id, duration);
    }
  }
  return durations;
}

/** 创建真实 Meting 客户端（测试中应注入 mock，不走网络）。 */
export interface MetingClientOptions {
  /**
   * 会话 cookie 提供者（Trellis `10-16-netease-account-login`）：非 null 时**合并**进
   * netease 请求的 Cookie 头（每次 `site()` 之后重设 —— `site()` 会重置 header）。
   * 只在 `platform === 'netease'` 时注入；其他平台不碰。
   */
  getCookie?: () => string | null;
}

export function createMetingClient(options: MetingClientOptions = {}): MetingClient {
  return new DefaultMetingClient(options);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function wrapError(operation: string, error: unknown): ImportError {
  if (error instanceof ImportError) return error;
  return new ImportError('network', `${operation} 请求失败：${messageOf(error)}`);
}

function assertPlatform(platform: ImportPlatformId): void {
  if (!SUPPORTED_PLATFORMS.includes(platform)) {
    throw new ImportError('bad_input', `不支持的平台：${platform}`);
  }
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * 平台 id 统一成字符串：Meting 格式化输出里 `id` / `url_id` / `lyric_id`
 * **可能是数字也可能是字符串**（netease/kuwo 实测为数字；曾经只认字符串导致
 * 全部曲目被判空丢弃——真实网络回归抓到的缺陷，见 meting-mapping.test.ts）。
 */
function asId(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return asString(value);
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * 从 url 请求的 `raw` 响应里读**完整性信号**（Trellis `10-16-netease-account-login` 批 2）：
 * - `freeTrialInfo` 非空 ⇒ 试听片段（最直接的信号）；
 * - `sourceCode`（`data[0].code`）= 404 ⇒ 无版权/下架。
 *
 * 解析失败一律返回空对象 —— 信号缺失时由 `judgeSourceCompleteness` 的字节指纹兜底，
 * **不该让取源失败**。
 */
export function parseNeteaseUrlSignals(raw: string | null): Pick<MetingUrlResult, 'freeTrialInfo' | 'sourceCode'> {
  if (!raw) {
    return {};
  }
  let root: unknown;
  try {
    root = JSON.parse(raw);
  } catch {
    return {};
  }
  const data = (root as { data?: unknown } | null)?.data;
  const first = Array.isArray(data) ? (data[0] as Record<string, unknown> | undefined) : undefined;
  if (!first || typeof first !== 'object') {
    return {};
  }
  const out: Pick<MetingUrlResult, 'freeTrialInfo' | 'sourceCode'> = {};
  const info = first.freeTrialInfo;
  if (info === null) {
    out.freeTrialInfo = null;
  } else if (info && typeof info === 'object') {
    out.freeTrialInfo = info as { start?: number; end?: number };
  }
  if (typeof first.code === 'number') {
    out.sourceCode = first.code;
  }
  return out;
}

function parseJsonArray(text: string, operation: string): unknown[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ImportError('network', `${operation} 返回无法解析`);
  }
  if (!Array.isArray(parsed)) {
    throw new ImportError('network', `${operation} 返回形状异常`);
  }
  return parsed;
}

function parseJsonObject(text: string, operation: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ImportError('network', `${operation} 返回无法解析`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ImportError('network', `${operation} 返回形状异常`);
  }
  return parsed as Record<string, unknown>;
}

/** Meting 格式化输出的曲目元素 → `RemoteTrack`（形状校验，字段缺失即丢弃）。导出以供单测钉住数字 id 路径。 */
export function mapFormattedTrack(item: unknown, platform: ImportPlatformId): RemoteTrack | null {
  if (!item || typeof item !== 'object') return null;
  const record = item as Record<string, unknown>;
  const id = asId(record.id);
  const title = asString(record.name);
  if (!id || !title) return null;

  const artists = Array.isArray(record.artist) ? record.artist.map(asString).filter(Boolean) : [];

  return {
    platform,
    id,
    urlId: asId(record.url_id) || undefined,
    lyricId: asId(record.lyric_id) || undefined,
    title,
    artists,
    album: asString(record.album) || undefined,
    picId: asId(record.pic_id) || undefined,
    playable: true
  };
}

export interface PlaylistMeta {
  name: string;
  coverUrl?: string;
  playability: Map<string, { playable: boolean; reason?: RemoteTrack['unplayableReason'] }>;
  /**
   * 逐曲时长（毫秒），从**原始响应**读取。
   *
   * Meting 的格式化输出**不含时长**（只有 `id / name / artist / album / pic_id / url_id / lyric_id`），
   * 而 netease 原始 `playlist.tracks[].dt` 就是毫秒时长（实测 8208416759：`dt: 249906`）。
   * 故与 `playability` 同源：读同一份 `raw`，不额外发请求。
   */
  durations: Map<string, number>;
}

/**
 * `fee` → 可播性：**单一来源已移到 `netease-session.ts`**（`feeToPlayability`），
 * 本文件经 import 复用（会话客户端也要用同一口径）。
 */

/**
 * 从 Meting 原始响应里取歌单名与逐曲可取源标记。
 *
 * Meting 的格式化输出（`format('playlist.tracks')`）只保留曲目、丢掉歌单名与 `privilege`，
 * 故这里读取同一请求留下的 `raw`（不额外发请求）。
 */
export function parsePlaylistMeta(raw: string | null): PlaylistMeta {
  const empty: PlaylistMeta = { name: '', playability: new Map(), durations: new Map() };
  if (!raw) return empty;

  let root: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return empty;
    root = parsed as Record<string, unknown>;
  } catch {
    return empty;
  }

  const playlistNode = (root.playlist ?? (root.data as Record<string, unknown> | undefined)?.playlist) as
    Record<string, unknown> | undefined;

  const playability = new Map<string, { playable: boolean; reason?: RemoteTrack['unplayableReason'] }>();
  const registerFee = (id: unknown, fee: unknown): void => {
    const key = id === undefined || id === null ? '' : String(id);
    if (!key) return;
    const feeValue = typeof fee === 'number' ? fee : undefined;
    playability.set(key, feeToPlayability(feeValue));
  };

  // 时长与可取源标记同源：都从 `raw` 逐曲读（格式化输出把它们都丢了）。
  const durations = new Map<string, number>();
  const registerDuration = (id: unknown, dt: unknown): void => {
    const key = id === undefined || id === null ? '' : String(id);
    if (!key) return;
    if (typeof dt === 'number' && Number.isFinite(dt) && dt > 0) {
      durations.set(key, dt);
    }
  };

  const privileges = Array.isArray(root.privileges) ? (root.privileges as unknown[]) : [];
  for (const entry of privileges) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    registerFee(record.id, record.fee);
  }

  if (playlistNode && typeof playlistNode === 'object') {
    const tracks = Array.isArray(playlistNode.tracks) ? (playlistNode.tracks as unknown[]) : [];
    for (const entry of tracks) {
      if (!entry || typeof entry !== 'object') continue;
      const record = entry as Record<string, unknown>;
      registerFee(record.id, record.fee);
      registerDuration(record.id, record.dt);
    }
    return {
      name: asString(playlistNode.name),
      coverUrl: asString(playlistNode.coverImgUrl) || undefined,
      playability,
      durations
    };
  }

  return { name: '', playability, durations };
}

/**
 * 串行闸门（ADR-0043 决策 4.2）：**只串行，不再加最小间隔**。
 *
 * 原实现是「串行 + 250ms 最小间隔」。实测（2026-10-06）平台并不限流 —— 8 路并发 0 拒绝、
 * 20 req/s 高频探测 0 错误且延迟无退化；而 netease 真实 RTT 仅 48–59 ms，250 ms 节流是网络
 * 耗时的 **5 倍**。420 首规模的导入里它造成约 **167 秒**纯空等（约占总耗时 40%）。故去掉间隔。
 *
 * ⚠️ **串行本身必须保留**，理由与限流无关：`@meting/core` 的实例持有**共享可变状态**
 * （实测 own keys：`raw` / `error` / `status` / `temp` / `header` / `server`），
 * 而本类的每个操作都是「设置共享字段 → await 网络 → 读共享字段」的三段式
 * （如 `assertNoError` 读 `this.meting.error`、`playlist()` 读 `this.meting.raw`）。
 * 并发进入会让后一请求覆盖前一请求的 `raw`/`error`，导致**静默读错歌单 / 吞掉真实错误**。
 * 真要并发，须改为「每次调用新建 Meting 实例」（未做，见 ADR-0043 遗留）。
 */
class SerialGate {
  private tail: Promise<unknown> = Promise.resolve();

  run<T>(task: () => Promise<T>): Promise<T> {
    const result = this.tail.then(task);
    this.tail = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  }
}

class DefaultMetingClient implements MetingClient {
  private readonly meting = new Meting('netease');
  private readonly gate = new SerialGate();
  private readonly options: MetingClientOptions;

  constructor(options: MetingClientOptions = {}) {
    this.options = options;
  }

  /**
   * 每次请求前的公共配置：`site()` + `format(true)` + **会话 cookie 合并注入**。
   *
   * ⚠️ 两个实现坑（别改回去）：
   * 1. `@meting/core` 的 `site()` 会**重置 header（含 Cookie）** ⇒ 注入必须在 `site()` 之后；
   * 2. `cookie()` 是**整体覆盖**语义 ⇒ 必须与 `site()` 生成的默认设备 Cookie **合并**，
   *    而不是替换（否则丢 deviceId/osver 等默认字段）。
   */
  private configure(platform: ImportPlatformId): void {
    this.meting.site(platform).format(true);
    if (platform !== 'netease') {
      return;
    }
    const session = this.options.getCookie?.() ?? null;
    if (!session) {
      return;
    }
    const base = asString(this.meting.header?.Cookie);
    this.meting.cookie(base ? `${base}; ${session}` : session);
  }

  private assertNoError(operation: string): void {
    if (this.meting.error) {
      throw new ImportError('network', `${operation} 请求失败：${this.meting.status || this.meting.error}`);
    }
  }

  /**
   * 「需要登录」类响应码（301 / -201）→ 抛**可区分**的 `NeteaseSessionError`，
   * 供登录态段识别为「会话失效」（而普通网络错误按 network 归类）。
   * 从 `raw` 读 —— meting 的解码输出不含 `code`。
   */
  private assertSessionValid(operation: string): void {
    const raw = this.meting.raw;
    if (!raw) {
      return;
    }
    let code: unknown;
    try {
      code = (JSON.parse(raw) as { code?: unknown }).code;
    } catch {
      return;
    }
    if (code === 301 || code === -201) {
      throw new NeteaseSessionError('session_invalid', `${operation} 请求被拒（需要登录）`);
    }
  }

  playlist(id: string): Promise<RemotePlaylist> {
    return this.gate.run(async () => {
      assertPlatform('netease');
      this.configure('netease');

      let formatted: string;
      try {
        formatted = await this.meting.playlist(id);
      } catch (error) {
        throw wrapError('playlist', error);
      }
      this.assertNoError('playlist');
      this.assertSessionValid('playlist');

      const tracks = parseJsonArray(formatted, 'playlist')
        .map((item) => mapFormattedTrack(item, 'netease'))
        .filter((track): track is RemoteTrack => track !== null);

      const meta = parsePlaylistMeta(this.meting.raw);
      const mapped = tracks.map((track) => {
        // 时长从 `raw` 补（格式化输出没有）：没有就不写，保留 `undefined`（读侧按 0 显示 `--:--`）。
        const durationMs = meta.durations.get(track.id);
        const playability = meta.playability.get(track.id);
        const withDuration = durationMs !== undefined ? { ...track, durationMs } : track;
        if (!playability || playability.playable) return withDuration;
        return {
          ...withDuration,
          playable: false,
          unplayableReason: playability.reason ?? 'unknown'
        };
      });

      return {
        platform: 'netease',
        id,
        name: meta.name || `${PLATFORM_LABELS.netease}歌单 ${id}`,
        coverUrl: meta.coverUrl,
        tracks: mapped
      };
    });
  }

  url(id: string, platform: ImportPlatformId, br = 320): Promise<MetingUrlResult> {
    return this.gate.run(async () => {
      assertPlatform(platform);
      this.configure(platform);

      let formatted: string;
      try {
        formatted = await this.meting.url(id, br);
      } catch (error) {
        throw wrapError('url', error);
      }
      this.assertNoError('url');
      this.assertSessionValid('url');

      const object = parseJsonObject(formatted, 'url');
      return {
        url: asString(object.url),
        size: asNumber(object.size),
        br: asNumber(object.br),
        // ADR-0045 登录态：v0 url 响应的 `data[0]` 带 `freeTrialInfo` / `code`，
        // meting 的解码输出会丢掉它们，但 `raw` 保留原始 JSON（与 playlist/search 读 raw 同法）。
        ...parseNeteaseUrlSignals(this.meting.raw)
      };
    });
  }

  lyric(id: string, platform: ImportPlatformId): Promise<LyricPayload> {
    return this.gate.run(async () => {
      assertPlatform(platform);
      this.configure(platform);

      let formatted: string;
      try {
        formatted = await this.meting.lyric(id);
      } catch (error) {
        throw wrapError('lyric', error);
      }
      this.assertNoError('lyric');
      this.assertSessionValid('lyric');

      const object = parseJsonObject(formatted, 'lyric');
      return {
        lyric: asString(object.lyric),
        tlyric: asString(object.tlyric)
      };
    });
  }

  search(keyword: string, platform: ImportPlatformId): Promise<RemoteTrack[]> {
    return this.gate.run(async () => {
      assertPlatform(platform);
      this.configure(platform);

      let formatted: string;
      try {
        formatted = await this.meting.search(keyword);
      } catch (error) {
        throw wrapError('search', error);
      }
      this.assertNoError('search');
      this.assertSessionValid('search');

      const tracks = parseJsonArray(formatted, 'search')
        .map((item) => mapFormattedTrack(item, platform))
        .filter((track): track is RemoteTrack => track !== null);

      //⚠️ **时长只能从 `raw` 补**：Meting 的格式化输出（`format('result.songs')`）
      // 只映射 `id/name/artist/album/pic_id/url_id/lyric_id/source`，**不含时长**。
      // 而路由的同曲判定依赖时长闸门（ADR-0044 决策 3）⇒ 缺了会让全部候选判负。
      // 与 `parsePlaylistMeta` 补时长同源（读同一请求留下的 `raw`，不额外发请求）。
      const durations = parseSearchDurations(this.meting.raw);
      return tracks.map((track) => {
        const durationMs = durations.get(track.id);
        return durationMs === undefined ? track : { ...track, durationMs };
      });
    });
  }

  pic(id: string, platform: ImportPlatformId, size = 300): Promise<MetingUrlResult> {
    return this.gate.run(async () => {
      assertPlatform(platform);
      this.configure(platform);

      let formatted: string;
      try {
        formatted = await this.meting.pic(id, size);
      } catch (error) {
        throw wrapError('pic', error);
      }
      this.assertNoError('pic');
      this.assertSessionValid('pic');

      const object = parseJsonObject(formatted, 'pic');
      return {
        url: asString(object.url),
        size: asNumber(object.size),
        br: asNumber(object.br)
      };
    });
  }
}
