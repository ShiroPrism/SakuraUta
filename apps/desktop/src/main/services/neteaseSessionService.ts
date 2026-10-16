/**
 * 网易云账号会话的**唯一所有者**（Trellis `10-16-netease-account-login` 批 1；ADR-0045）。
 *
 * 纪律（design.md D2）：
 * - **凭据只进 Main**：cookie 不出现在任何 HTTP 响应 / 日志 / `settings.json`；
 * - 持久化 = `safeStorage` 加密落 `data/netease-session.bin`；加密不可用 ⇒ **不降级明文**，
 *   会话只在内存（`storage: 'memory'`，UI 明示）；
 * - 登录态校验**惰性**（首次用到 / 显式刷新）；失效（301/-201）由使用方经 `markSessionStale` 上报；
 * - **无后台轮询**；`getStatusSnapshot` 是纯本地快照（零网络），网络校验走 `refreshStatus`。
 */

import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';

import { safeStorage } from 'electron';
import qrcode from 'qrcode-generator';

import { NeteaseSessionError, createNeteaseSessionClient } from '@okashi/music-import';
import type { NeteaseAccountInfo, NeteaseSessionClient } from '@okashi/music-import';
import type {
  NeteaseAccountPlaylist,
  NeteaseAccountProfile,
  NeteaseAuthPlaylistsResponse,
  NeteaseAuthQrStatusResponse,
  NeteaseAuthStatusResponse
} from '@shared/types/neteaseAuth.js';

import { parseSessionPayload, serializeSessionPayload } from './neteaseSessionCodec.js';
import { listRemotePlaylists } from './remoteLibraryService.js';

/** 会话文件（`data/` 目录 = 索引库同目录；文件名固定）。 */
const SESSION_FILE_NAME = 'netease-session.bin';
/**
 * 扫码登录的二维码内容（**只在 main 出现**；renderer 只收渲染好的 SVG ——
 * 若把该串交给 renderer，会命中 `renderer-no-external-music-domains` 门禁）。
 */
const QR_CONTENT_PREFIX = 'https://music.163.com/login?codekey=';

/** 未登录时的显式错误（handler 据此回 401）。 */
export class NeteaseAuthRequiredError extends Error {
  constructor(message = '需要登录网易云账号') {
    super(message);
    this.name = 'NeteaseAuthRequiredError';
  }
}

interface SessionState {
  status: 'loggedOut' | 'loggedIn' | 'stale';
  storage: 'persisted' | 'memory';
  profile: NeteaseAccountProfile | null;
  detail?: string;
}

let state: SessionState = { status: 'loggedOut', storage: 'memory', profile: null };
let sessionClient: NeteaseSessionClient | null = null;
let boundDbPath = '';
/** 已尝试加载的会话文件路径（换库时重新加载）。 */
let loadedForPath = '';
const changeListeners: Array<() => void> = [];

function client(): NeteaseSessionClient {
  if (!sessionClient) {
    sessionClient = createNeteaseSessionClient();
  }
  return sessionClient;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function encryptionAvailable(): boolean {
  try {
    return safeStorage.isEncryptionAvailable();
  } catch {
    return false;
  }
}

function storageMode(): 'persisted' | 'memory' {
  return encryptionAvailable() ? 'persisted' : 'memory';
}

function sessionFilePath(): string | null {
  return boundDbPath ? path.join(path.dirname(boundDbPath), SESSION_FILE_NAME) : null;
}

/** 绑定数据目录（= 索引库目录；apiServer 启动与各 handler 调用点都会带）。
 *  未绑定时会话不可持久化（内存态），`getCookie` 仍可用（无文件则无从加载）。 */
export function bindDbPath(dbPath: string): void {
  if (!dbPath) {
    return;
  }
  boundDbPath = dbPath;
  ensureLoaded();
}

function ensureLoaded(): void {
  const file = sessionFilePath();
  if (!file || loadedForPath === file) {
    return;
  }
  loadedForPath = file;
  try {
    if (!fs.existsSync(file)) {
      return;
    }
    if (!encryptionAvailable()) {
      console.warn('[netease-session] 系统加密不可用，忽略已落盘会话（不读明文、不降级）');
      return;
    }
    const payload = parseSessionPayload(safeStorage.decryptString(fs.readFileSync(file)));
    if (!payload) {
      console.warn('[netease-session] 会话文件无效，按未登录处理');
      return;
    }
    client().setCookie(payload.cookie);
    state = { status: 'loggedIn', storage: 'persisted', profile: payload.profile };
  } catch (error) {
    // 文件损坏 / 解密失败：不吞成崩溃，按未登录处理（显式告警）。
    console.warn(`[netease-session] 会话文件读取失败：${messageOf(error)}`);
  }
}

function persist(): void {
  const file = sessionFilePath();
  const cookie = client().getCookie();
  if (!file || !cookie || !state.profile) {
    return;
  }
  if (!encryptionAvailable()) {
    state.storage = 'memory';
    return;
  }
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      safeStorage.encryptString(serializeSessionPayload({ v: 1, cookie, profile: state.profile, savedAt: Date.now() }))
    );
    state.storage = 'persisted';
  } catch (error) {
    state.storage = 'memory';
    console.warn(`[netease-session] 会话落盘失败（降级为仅本次运行）：${messageOf(error)}`);
  }
}

function removePersisted(): void {
  const file = sessionFilePath();
  if (!file) {
    return;
  }
  try {
    fs.rmSync(file, { force: true });
  } catch (error) {
    console.warn(`[netease-session] 会话文件删除失败：${messageOf(error)}`);
  }
}

function notifyChanged(): void {
  for (const listener of changeListeners) {
    try {
      listener();
    } catch (error) {
      console.warn(`[netease-session] 会话变更监听器异常：${messageOf(error)}`);
    }
  }
}

/** 会话变化（登录 / 退出 / 失效）订阅；组合根用它清空直链缓存等。 */
export function onSessionChanged(listener: () => void): void {
  changeListeners.push(listener);
}

/** 纯本地快照（零网络；校验走 `refreshStatus`）。 */
export function getStatusSnapshot(): NeteaseAuthStatusResponse {
  ensureLoaded();
  return {
    status: state.status,
    storage: state.storage,
    profile: state.profile,
    ...(state.detail ? { detail: state.detail } : {})
  };
}

/** 当前会话 cookie；未登录 / 失效返回 null（**调用方不得记录返回值**）。 */
export function getCookie(): string | null {
  ensureLoaded();
  if (state.status !== 'loggedIn') {
    return null;
  }
  return client().getCookie();
}

/** 使用方（播放 / 导入 / 下载的取源段）发现 301 时上报：标记失效，停止继续用登录态。 */
export function markSessionStale(detail: string): void {
  if (state.status !== 'loggedIn') {
    return;
  }
  state = { ...state, status: 'stale', detail };
  notifyChanged();
}

/** 需要登录的操作的门槛（handler 据此回 401）。 */
function requireLoggedInUid(): string {
  ensureLoaded();
  if (state.status !== 'loggedIn' || !client().getCookie() || !state.profile) {
    throw new NeteaseAuthRequiredError();
  }
  return state.profile.uid;
}

function toProfile(info: NeteaseAccountInfo): NeteaseAccountProfile {
  return {
    uid: info.uid,
    nickname: info.nickname,
    avatarUrl: info.avatarUrl,
    ...(info.vipType !== undefined ? { vipType: info.vipType } : {})
  };
}

/**
 * 生成二维码 SVG（带固有 width/height）。
 *
 * ⚠️ **不要**传 `scalable: true`：该选项会省略 width/height、只留 viewBox，
 * 而渲染层把它放进 flex 行时 `width: auto` 的 svg 基尺寸会塌成 0×0 ——
 * 表现为「响应里有完整 path，界面上一片空白」（2026-10-16 实机踩中）。
 * 保留固有尺寸后，任何消费方不设 CSS 也能正常显示；设了 CSS 仍可自由缩放。
 */
function renderQrSvg(content: string): string {
  const qr = qrcode(0, 'M');
  qr.addData(content);
  qr.make();
  return qr.createSvgTag({ cellSize: 5, margin: 4 });
}

// ── 扫码登录 ─────────────────────────────────────────────────────────────────

export async function startQrLogin(): Promise<{ key: string; svg: string }> {
  const key = await client().qrCreate();
  return { key, svg: renderQrSvg(`${QR_CONTENT_PREFIX}${key}`) };
}

/**
 * 轮询扫码状态；803 时：读账号信息 → 落状态 → 持久化 → 广播变更。
 * 轮询由 renderer 驱动（关弹层即停），服务端不做后台轮询。
 */
export async function pollQrLogin(key: string): Promise<NeteaseAuthQrStatusResponse> {
  const result = await client().qrCheck(key);
  if (result.status === 800) {
    return { status: 'expired' };
  }
  if (result.status === 801) {
    return { status: 'waiting' };
  }
  if (result.status === 802) {
    return { status: 'scanned' };
  }

  const info = await client().account();
  if (!info) {
    throw new NeteaseSessionError('protocol', '登录确认后未能读取账号信息');
  }
  state = { status: 'loggedIn', storage: storageMode(), profile: toProfile(info) };
  persist();
  notifyChanged();
  return { status: 'confirmed', profile: state.profile ?? undefined };
}

// ── 校验 / 续期 / 退出 ───────────────────────────────────────────────────────

export async function refreshStatus(): Promise<NeteaseAuthStatusResponse> {
  ensureLoaded();
  if (!client().getCookie()) {
    state = { status: 'loggedOut', storage: storageMode(), profile: null };
    return getStatusSnapshot();
  }
  try {
    const info = await client().account();
    if (!info) {
      state = { status: 'stale', storage: storageMode(), profile: state.profile, detail: '登录态已失效，请重新登录' };
      notifyChanged();
      return getStatusSnapshot();
    }
    state = { status: 'loggedIn', storage: storageMode(), profile: toProfile(info) };
    try {
      const refreshed = await client().refresh();
      if (refreshed.refreshed) {
        persist();
      }
    } catch (error) {
      // 续期失败不致命（账号信息已校验成功）；显式记录。
      console.warn(`[netease-session] 续期失败（不影响本次校验）：${messageOf(error)}`);
    }
    persist();
    return getStatusSnapshot();
  } catch (error) {
    if (error instanceof NeteaseSessionError && error.code === 'session_invalid') {
      state = { status: 'stale', storage: storageMode(), profile: state.profile, detail: '登录态已失效，请重新登录' };
      notifyChanged();
      return getStatusSnapshot();
    }
    throw error;
  }
}

export async function logout(): Promise<void> {
  try {
    await client().logout();
  } catch (error) {
    // 服务端登出失败不阻断本地清除（本地凭据必须清掉）。
    console.warn(`[netease-session] 服务端登出失败（本地仍清除）：${messageOf(error)}`);
  }
  client().setCookie(null);
  state = { status: 'loggedOut', storage: storageMode(), profile: null };
  removePersisted();
  notifyChanged();
}

// ── 个人歌单 ─────────────────────────────────────────────────────────────────

/**
 * 列出账号的歌单（创建 + 收藏）与「我喜欢的音乐」的导入状态。
 * `imported` / `importedRowId` 来自本地 `remote_playlists` 的 `external_playlist_id` 对照（只读）。
 */
export async function listAccountPlaylists(dbPath: string): Promise<NeteaseAuthPlaylistsResponse> {
  const uid = requireLoggedInUid();
  const importedRows = new Map(listRemotePlaylists(dbPath).map((item) => [item.externalPlaylistId, item.rowId]));

  let remote: Awaited<ReturnType<NeteaseSessionClient['userPlaylists']>>;
  try {
    remote = await client().userPlaylists(uid);
  } catch (error) {
    if (error instanceof NeteaseSessionError && error.code === 'session_invalid') {
      markSessionStale('登录态已失效，请重新登录');
      throw new NeteaseAuthRequiredError('登录态已失效，请重新登录');
    }
    throw error;
  }

  const playlists: NeteaseAccountPlaylist[] = remote.map((item) => {
    const rowId = importedRows.get(item.id);
    return {
      id: item.id,
      name: item.name,
      ...(item.coverUrl ? { coverUrl: item.coverUrl } : {}),
      trackCount: item.trackCount,
      subscribed: item.subscribed,
      imported: rowId !== undefined,
      ...(rowId !== undefined ? { importedRowId: rowId } : {})
    };
  });

  const likedRowId = importedRows.get(`likelist:${uid}`);
  return {
    playlists,
    liked: { imported: likedRowId !== undefined, ...(likedRowId !== undefined ? { importedRowId: likedRowId } : {}) }
  };
}

/** 「我喜欢的音乐」的合成歌单 id（`likelist:<uid>`；与 worker / sync 的约定一致）。 */
export function buildLikedPlaylistId(uid: string): string {
  return `likelist:${uid}`;
}

/** 当前登录 uid（未登录抛 `NeteaseAuthRequiredError`）。 */
export function requireUid(): string {
  return requireLoggedInUid();
}

// ── 头像代理（媒体字节例外；renderer 不直连外部域名） ────────────────────────

/**
 * 头像字节流（`/api/netease-auth/avatar` 的数据源）：
 * 头像 URL 由 main 持有（账号资料），按需透传；无头像 / 失败返回 null（handler 给 404）。
 */
export async function openAvatarStream(): Promise<{
  contentType: string;
  contentLength?: number;
  body: Readable;
} | null> {
  ensureLoaded();
  const url = state.profile?.avatarUrl;
  if (!url) {
    return null;
  }
  try {
    const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(15_000) });
    if (!response.ok || !response.body) {
      return null;
    }
    const contentType = response.headers.get('content-type') ?? '';
    const contentLength = response.headers.get('content-length');
    return {
      contentType: contentType.startsWith('image/') ? contentType : 'application/octet-stream',
      ...(contentLength ? { contentLength: Number(contentLength) } : {}),
      body: Readable.fromWeb(response.body as unknown as NodeWebReadableStream<Uint8Array>)
    };
  } catch (error) {
    console.warn(`[netease-session] 头像获取失败：${messageOf(error)}`);
    return null;
  }
}
