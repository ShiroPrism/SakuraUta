/**
 * 网易云**账号会话**的最小客户端（Trellis `10-16-netease-account-login` 批 1）。
 *
 * ## 职责边界
 *
 * 只做「账号 / 会话 / 个人数据」这一组**新端点**，全部为只读或会话管理：
 * - 扫码登录：`login/qrcode/unikey` + `login/qrcode/client/login`（四态 800/801/802/803）
 * - 登录态：`w/nuser/account/get`（注意 `anonimous` 匿名壳 ⇒ 未登录）
 * - 续期：`login/token/refresh`；登出：`logout`
 * - 个人数据：`user/playlist`（含 `subscribed` 标记）、`song/like/get`（只有 id）、
 *   `v3/song/detail`（批量元数据，补 likelist 的曲目信息）
 *
 * 播放地址与歌单曲目列表**不在这里**：前者复用 `MetingClient.url`（cookie 注入见 meting.ts），
 * 后者复用 `MetingClient.playlist`。本文件**不得 import `@meting/core`**
 * （架构门禁 `import-provider-single-implementation`）。
 *
 * ## 协议出处（自实现，不复制任何第三方代码）
 *
 * eapi 请求形状（AES-128-ECB 摘要加密、`/api/` → `/eapi/`、设备 Cookie 族字段）按
 * **公开的网易云 web/客户端协议**自行实现 —— 与本仓 `@meting/core` 的 netease provider
 * 同方案（`providers/meting.ts` 是唯一对照实现），端点参数与状态码语义参照公开实现
 * （如 `NeteaseCloudMusicApi`，MIT）与 SPlayer-Next 的**行为记录**（仅作流程验证参考，
 * ⚠️ SPlayer-Next 为 AGPL-3.0，**禁止逐行移植其代码**）。
 *
 * ## 纪律
 *
 * - **cookie 值绝不落日志 / 错误消息**（错误消息只含状态码与操作名）；
 * - `set-cookie` 一律抽取 `name=value` 对合并回会话，**保留服务端下发的全部字段**
 *   （`MUSIC_U` 是身份、`__csrf` 是 weapi 所需；NMTID 等按现状透传）；
 * - 失败显式抛 `NeteaseSessionError`（`session_invalid` / `network` / `protocol`），
 *   绝不吞成空结果（ADR-0011）。
 */

import crypto from 'node:crypto';

import type { RemoteTrack } from '../types.js';

// ── 常量 ─────────────────────────────────────────────────────────────────────

/** 客户端 eapi 加密接口专用域（路径 `/api/` → `/eapi/`）。 */
const EAPI_DOMAIN = 'https://interfacepc.music.163.com';
/** eapi 摘要加密密钥（AES-128-ECB；与 `@meting/core` 现行为一致）。 */
const EAPI_KEY = 'e82ckenh8dichen8';
/** eapi 摘要分隔串（协议固定值）。 */
const EAPI_SEPARATOR = '-36cd479b6b5-';
/** eapi 请求使用的 PC 客户端 UA。 */
const UA_PC =
  'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Safari/537.36 Chrome/91.0.4472.164 NeteaseMusicDesktop/3.1.29.205117';
/** 与 PC UA 配套的设备指纹；header 与 Cookie 共用这组值。 */
const PC_DEVICE_PROFILE = {
  os: 'pc',
  osver: 'Microsoft-Windows-10-Professional-build-19045-64bit',
  appver: '3.1.29.205117',
  channel: 'netease'
} as const;
const DEVICE_ID_PATTERN = /^[0-9A-F]{52}$/;
/** 扫码登录的 `type`（3 = PC 扫码；与 SPlayer-Next 的行为记录一致）。 */
const QR_TYPE = 3;
/** 单请求超时。 */
const REQUEST_TIMEOUT_MS = 15_000;
/** 「需要登录」类响应码（301 = 常规；-201 = 部分端点形态）。 */
const SESSION_INVALID_CODES = new Set([301, -201]);

export type NeteaseSessionErrorCode = 'session_invalid' | 'network' | 'protocol';

/** 会话客户端显式错误。`session_invalid` = 服务端要求重新登录（调用方应标记会话失效）。 */
export class NeteaseSessionError extends Error {
  readonly code: NeteaseSessionErrorCode;

  constructor(code: NeteaseSessionErrorCode, message: string) {
    super(message);
    this.name = 'NeteaseSessionError';
    this.code = code;
  }
}

// ── 公共形状 ─────────────────────────────────────────────────────────────────

/** 扫码四态（netease 语义：800 已过期 / 801 待扫码 / 802 已扫码待确认 / 803 已确认）。 */
export type NeteaseQrStatus = 800 | 801 | 802 | 803;

export interface NeteaseQrCheckResult {
  status: NeteaseQrStatus;
  /** 803 时服务端下发的登录 cookie（`name=value` 拼接串）；其余状态为 `undefined`。 */
  cookie?: string;
}

/** 已登录账号的展示信息（非敏感；敏感 cookie 不经这里返回）。 */
export interface NeteaseAccountInfo {
  uid: string;
  nickname: string;
  avatarUrl: string;
  /** 会员类型原值（11 = 黑胶 VIP；21 = 黑胶 SVIP；0/undefined = 无；映射在展示层）。 */
  vipType?: number;
}

export interface NeteasePlaylistSummary {
  id: string;
  name: string;
  coverUrl?: string;
  trackCount: number;
  /** true = 收藏的歌单；false = 自己创建（对齐 user/playlist 的 `subscribed`）。 */
  subscribed: boolean;
}

export interface NeteaseRefreshResult {
  /** 服务端是否实际下发了新的登录 cookie（含 `MUSIC_U=` 才算）。 */
  refreshed: boolean;
}

export interface NeteaseSessionClientOptions {
  /** 注入 fetch（测试用）；缺省 `globalThis.fetch`。 */
  fetch?: typeof fetch;
  /** 固定设备 ID（测试用）；缺省时每个客户端实例生成一次 52 位大写十六进制值。 */
  deviceId?: string;
}

export interface NeteaseSessionClient {
  /** 当前会话 cookie（`name=value` 拼接串）；无则 null。 */
  getCookie(): string | null;
  /** 直接设置会话 cookie（从持久化恢复 / 清除时传 null）。 */
  setCookie(cookie: string | null): void;

  qrCreate(): Promise<string>;
  qrCheck(key: string): Promise<NeteaseQrCheckResult>;
  /** 登录态探测；未登录返回 null（`anonimous` 壳也按未登录处理）。 */
  account(): Promise<NeteaseAccountInfo | null>;
  refresh(): Promise<NeteaseRefreshResult>;
  logout(): Promise<void>;
  userPlaylists(uid: string): Promise<NeteasePlaylistSummary[]>;
  likedIds(uid: string): Promise<string[]>;
  /** 批量曲目详情（likelist 用）；顺序与入参一致（按响应 id 回填）。 */
  songDetails(ids: readonly string[]): Promise<RemoteTrack[]>;
}

// ── 工具 ─────────────────────────────────────────────────────────────────────

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function randomDeviceId(): string {
  return crypto.randomBytes(26).toString('hex').toUpperCase();
}

function md5Hex(text: string): string {
  return crypto.createHash('md5').update(text).digest('hex');
}

/** eapi 编码：`/api/...` 路径 + JSON body → 摘要加密后的 `{ params }` 形状。 */
export function encodeEapi(path: string, body: unknown): { url: string; params: string } {
  const text = JSON.stringify(body);
  const digestSource = `nobody${path}use${text}md5forencrypt`;
  const message = `${path}${EAPI_SEPARATOR}${text}${EAPI_SEPARATOR}${md5Hex(digestSource)}`;
  const cipher = crypto.createCipheriv('aes-128-ecb', Buffer.from(EAPI_KEY, 'utf8'), null);
  cipher.setAutoPadding(true);
  let hex = cipher.update(message, 'utf8', 'hex');
  hex += cipher.final('hex');
  return { url: `${EAPI_DOMAIN}${path.replace('/api/', '/eapi/')}`, params: hex.toUpperCase() };
}

/** 从 set-cookie 数组抽取 `name=value` 对（丢弃 Path/Expires 等属性）。 */
export function cookiePairsFromSetCookie(setCookies: readonly string[]): string[] {
  const pairs: string[] = [];
  for (const raw of setCookies) {
    const pair = raw.split(';', 1)[0]?.trim() ?? '';
    if (pair && pair.includes('=')) {
      pairs.push(pair);
    }
  }
  return pairs;
}

/** `name=value; name2=value2` → Map（后者覆盖前者）。 */
function cookieToMap(cookie: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const part of cookie.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    map.set(trimmed.slice(0, eq), trimmed.slice(eq + 1));
  }
  return map;
}

function mapToCookie(map: Map<string, string>): string {
  return [...map.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

/**
 * `fee` → 可播性（与 meting.ts 原实现逐字一致，单一来源移到这里）。
 * fee=0/8 = 免费完整；fee=1 = VIP（原平台只给试听片段）；fee=4 = 付费专辑。
 */
export function feeToPlayability(fee: number | undefined): {
  playable: boolean;
  reason?: RemoteTrack['unplayableReason'];
} {
  if (fee === undefined || fee === 0 || fee === 8) return { playable: true };
  if (fee === 1) return { playable: false, reason: 'vip' };
  if (fee === 4) return { playable: false, reason: 'paid' };
  return { playable: false, reason: 'unknown' };
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function asId(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return asString(value);
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** `v3/song/detail` 的单曲 → `RemoteTrack`（字段口径对齐 meting 的 `format`）。 */
export function mapDetailSongToRemoteTrack(song: unknown): RemoteTrack | null {
  const record = asObject(song);
  if (!record) return null;
  const id = asId(record.id);
  const title = asString(record.name);
  if (!id || !title) return null;

  const album = asObject(record.al);
  const artists = Array.isArray(record.ar)
    ? (record.ar as unknown[]).map((item) => asString(asObject(item)?.name)).filter(Boolean)
    : [];

  const picStr = album ? asString(album.pic_str) : '';
  const picUrl = album ? asString(album.picUrl) : '';
  const picMatch = picUrl ? /\/(\d+)\./.exec(picUrl) : null;
  const picId = picStr || (picMatch ? picMatch[1] : '') || undefined;

  const durationMs = typeof record.dt === 'number' && Number.isFinite(record.dt) ? record.dt : undefined;
  const playability = feeToPlayability(typeof record.fee === 'number' ? record.fee : undefined);

  return {
    platform: 'netease',
    id,
    urlId: id,
    lyricId: id,
    title,
    artists,
    album: album ? asString(album.name) || undefined : undefined,
    ...(picId ? { picId } : {}),
    ...(durationMs !== undefined ? { durationMs } : {}),
    playable: playability.playable,
    ...(playability.reason ? { unplayableReason: playability.reason } : {})
  };
}

function toPlaylistSummary(item: unknown): NeteasePlaylistSummary | null {
  const record = asObject(item);
  if (!record) return null;
  const id = asId(record.id);
  const name = asString(record.name);
  if (!id || !name) return null;
  return {
    id,
    name,
    coverUrl: asString(record.coverImgUrl) || undefined,
    trackCount: typeof record.trackCount === 'number' && Number.isFinite(record.trackCount) ? record.trackCount : 0,
    subscribed: record.subscribed === true
  };
}

// ── 客户端实现 ───────────────────────────────────────────────────────────────

class DefaultNeteaseSessionClient implements NeteaseSessionClient {
  private readonly requestFetch: typeof fetch;
  /** 实例级设备身份：同一客户端的二维码创建、轮询及会话请求共享。 */
  private readonly deviceId: string;
  /** 会话 cookie（仅保存服务端下发的凭据字段）。 */
  private sessionCookie: string | null = null;
  /** 最近一次响应的 set-cookie 对（判「本次是否真下发了新 MUSIC_U」用）。 */
  private lastResponseCookiePairs: string[] = [];
  /** 请求级序号，保证同实例内 requestId 不重复。 */
  private requestSequence = 0;

  constructor(options: NeteaseSessionClientOptions = {}) {
    if (options.deviceId !== undefined && !DEVICE_ID_PATTERN.test(options.deviceId)) {
      throw new TypeError('deviceId 必须是 52 位大写十六进制字符串');
    }
    this.deviceId = options.deviceId ?? randomDeviceId();
    this.requestFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  }

  getCookie(): string | null {
    return this.sessionCookie;
  }

  setCookie(cookie: string | null): void {
    this.sessionCookie = cookie && cookie.trim() ? cookie.trim() : null;
  }

  private nextRequestFields(requestId: string): Map<string, string> {
    const fields = this.sessionCookie ? cookieToMap(this.sessionCookie) : new Map<string, string>();
    fields.set('osver', PC_DEVICE_PROFILE.osver);
    fields.set('appver', PC_DEVICE_PROFILE.appver);
    fields.set('os', PC_DEVICE_PROFILE.os);
    fields.set('deviceId', this.deviceId);
    fields.set('channel', PC_DEVICE_PROFILE.channel);
    fields.set('requestId', requestId);
    fields.set('__remember_me', 'true');
    return fields;
  }

  private async request(path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    this.requestSequence += 1;
    const requestId = `${Date.now()}_${String(this.requestSequence).padStart(4, '0')}`;
    const fields = this.nextRequestFields(requestId);
    const header = Object.fromEntries(fields);
    const { url, params } = encodeEapi(path, { ...body, header });
    const cookieHeader = mapToCookie(fields);

    let response: Response;
    try {
      response = await this.requestFetch(url, {
        method: 'POST',
        headers: {
          Referer: 'https://music.163.com/',
          Cookie: cookieHeader,
          'User-Agent': UA_PC,
          Accept: '*/*',
          'Accept-Language': 'zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7',
          Connection: 'keep-alive',
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: new URLSearchParams({ params }).toString(),
        redirect: 'follow',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      });
    } catch (error) {
      throw new NeteaseSessionError('network', `账号请求失败（${path.split('/').pop() ?? path}）：${messageOf(error)}`);
    }

    // set-cookie 回写纪律：服务端每次下发的 name=value 对都合并进会话（保留全部字段）。
    const setCookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
    const pairs = cookiePairsFromSetCookie(setCookies);
    this.lastResponseCookiePairs = pairs;
    if (pairs.length > 0) {
      const map = this.sessionCookie ? cookieToMap(this.sessionCookie) : new Map<string, string>();
      for (const pair of pairs) {
        const eq = pair.indexOf('=');
        map.set(pair.slice(0, eq), pair.slice(eq + 1));
      }
      this.sessionCookie = mapToCookie(map);
    }

    let json: unknown;
    try {
      json = JSON.parse(await response.text());
    } catch {
      throw new NeteaseSessionError('protocol', `账号请求响应不可解析（${path.split('/').pop() ?? path}）`);
    }
    const record = asObject(json);
    if (!record) {
      throw new NeteaseSessionError('protocol', `账号请求响应形状异常（${path.split('/').pop() ?? path}）`);
    }

    const code = typeof record.code === 'number' ? record.code : undefined;
    if (code !== undefined && SESSION_INVALID_CODES.has(code)) {
      throw new NeteaseSessionError('session_invalid', `账号请求被拒（需要登录；code=${code}）`);
    }
    return record;
  }

  async qrCreate(): Promise<string> {
    const body = await this.request('/api/login/qrcode/unikey', { type: QR_TYPE });
    const unikey = asString(body.unikey);
    if (body.code !== 200 || !unikey) {
      throw new NeteaseSessionError('protocol', `获取二维码 key 失败（code=${String(body.code ?? '?')}）`);
    }
    return unikey;
  }

  async qrCheck(key: string): Promise<NeteaseQrCheckResult> {
    const body = await this.request('/api/login/qrcode/client/login', { key, type: QR_TYPE });
    const code = typeof body.code === 'number' ? body.code : undefined;
    if (code !== 800 && code !== 801 && code !== 802 && code !== 803) {
      throw new NeteaseSessionError('protocol', `扫码状态响应异常（code=${String(code ?? '?')}）`);
    }
    const result: NeteaseQrCheckResult = { status: code };
    if (code === 803 && this.sessionCookie) {
      result.cookie = this.sessionCookie;
    }
    return result;
  }

  async account(): Promise<NeteaseAccountInfo | null> {
    const body = await this.request('/api/w/nuser/account/get', {});
    if (body.code !== 200) {
      throw new NeteaseSessionError('protocol', `登录态查询失败（code=${String(body.code ?? '?')}）`);
    }
    // 兼容两种嵌套：顶层 `{account, profile}` 或 `{data:{account, profile}}`。
    const root = asObject(body.data) ?? body;
    const account = asObject(root.account);
    const profile = asObject(root.profile);
    if (!account || account.anonimous === true || !profile || !profile.userId) {
      return null;
    }
    return {
      uid: asId(profile.userId),
      nickname: asString(profile.nickname) || asId(profile.userId),
      avatarUrl: asString(profile.avatarUrl),
      ...(typeof profile.vipType === 'number' ? { vipType: profile.vipType } : {})
    };
  }

  async refresh(): Promise<NeteaseRefreshResult> {
    const body = await this.request('/api/login/token/refresh', {});
    if (body.code !== 200) {
      throw new NeteaseSessionError('protocol', `登录态续期失败（code=${String(body.code ?? '?')}）`);
    }
    // 判定依据：**本次响应**的 set-cookie 是否真带 `MUSIC_U=`（SPlayer-Next 同口径）。
    const refreshed = this.lastResponseCookiePairs.some((pair) => pair.startsWith('MUSIC_U='));
    return { refreshed };
  }

  async logout(): Promise<void> {
    await this.request('/api/logout', {});
    this.sessionCookie = null;
  }

  async userPlaylists(uid: string): Promise<NeteasePlaylistSummary[]> {
    const body = await this.request('/api/user/playlist', { uid, limit: 1000, offset: 0, includeVideo: true });
    if (body.code !== 200 || !Array.isArray(body.playlist)) {
      throw new NeteaseSessionError('protocol', `用户歌单读取失败（code=${String(body.code ?? '?')}）`);
    }
    return (body.playlist as unknown[])
      .map(toPlaylistSummary)
      .filter((item): item is NeteasePlaylistSummary => item !== null);
  }

  async likedIds(uid: string): Promise<string[]> {
    const body = await this.request('/api/song/like/get', { uid });
    if (body.code !== 200 || !Array.isArray(body.ids)) {
      throw new NeteaseSessionError('protocol', `喜欢列表读取失败（code=${String(body.code ?? '?')}）`);
    }
    return (body.ids as unknown[]).map(asId).filter((id) => id.length > 0);
  }

  async songDetails(ids: readonly string[]): Promise<RemoteTrack[]> {
    if (ids.length === 0) {
      return [];
    }
    const numericIds = ids.map((id) => Number(id)).filter((id) => Number.isFinite(id));
    const body = await this.request('/api/v3/song/detail', {
      c: JSON.stringify(numericIds.map((id) => ({ id, v: 0 })))
    });
    if (body.code !== 200 || !Array.isArray(body.songs)) {
      throw new NeteaseSessionError('protocol', `曲目详情读取失败（code=${String(body.code ?? '?')}）`);
    }
    // 响应顺序不保证与入参一致：按 id 回填到入参顺序（likelist 的顺序 = 用户的红心顺序）。
    const byId = new Map<string, RemoteTrack>();
    for (const song of body.songs as unknown[]) {
      const mapped = mapDetailSongToRemoteTrack(song);
      if (mapped) {
        byId.set(mapped.id, mapped);
      }
    }
    return ids.map((id) => byId.get(id)).filter((track): track is RemoteTrack => track !== undefined);
  }
}

/** 创建真实会话客户端（测试应注入 `fetch` stub，不走网络）。 */
export function createNeteaseSessionClient(options: NeteaseSessionClientOptions = {}): NeteaseSessionClient {
  return new DefaultNeteaseSessionClient(options);
}
