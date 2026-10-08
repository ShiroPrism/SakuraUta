/**
 * 酷我音乐歌单的**匿名**读取（ADR-0044 决策 1）。
 *
 * ## 匿名可行，但靠的是一个「一次性」的 secret
 *
 * 酷我主域的 `/api/www/*` 接口需要一个请求头 `secret`。它由 cookie 中的一个值派生，
 * 且**算法内含随机数** ⇒ **每次生成的结果都不同**。
 *
 * ⚠️ 这条性质曾让我误判：早期实测「复用页面原值 secret + 原 URL」始终失败，
 * 于是怀疑算法不可复刻。方向从一开始就错了——**它不是静态签名，是一次性令牌**，
 * 每次请求都必须重新生成。
 *
 * ## 算法出处
 *
 * 实现按公开逆向文章给出的 JS 逐行翻译（含 `l = 2^31 - 1`、`o = floor(n.length/5)`
 * 这类具体常量），来源见 ADR-0044 发现 3。
 *
 * ## 端点分流（实测，容易踩）
 *
 * - **主域** `/api/www/*`：**需要** `secret`，歌单接口在此（`playListInfo`）。
 * - `openapi/` 域：**不需要** secret（实测 `code=200`），但**没有歌单端点**
 *   （`/openapi/v1|v2/www/playlist/*` 全 404）。
 *
 * ⇒ 同一个平台两个域的鉴权要求不一致，**不能从一个域外推到另一个**。
 *
 * ⚠️ **匿名状态拿不到 secret 的输入**：`Hm_Iuvt_…` cookie 是访问站点时才下发的，
 * 未访问过则无此 cookie ⇒ 此时显式报错，不静默返回空。
 */

import { ImportError } from '../types.js';
import type { RemoteTrack } from '../types.js';

/** secret 派生所依赖的 cookie 名与盐值（同一个字符串）。 */
const SECRET_COOKIE_NAME = 'Hm_Iuvt_cdb524f42f23cer9b268564v7y735ewrq2324';

const KUWO_ORIGIN = 'https://www.kuwo.cn';
const PLAYLIST_PATH = '/api/www/playlist/playListInfo';

/** 从 cookie 串取指定键的值；缺失返回 `null`。 */
export function cookieValue(cookieStr: string, key: string): string | null {
  const index = cookieStr.indexOf(`${key}=`);
  if (index === -1) return null;
  const start = index + key.length + 1;
  let end = cookieStr.indexOf(';', start);
  if (end === -1) end = cookieStr.length;
  return decodeURIComponent(cookieStr.slice(start, end));
}

/**
 * 生成 `secret` 请求头。
 *
 * @param input cookie 中 `Hm_Iuvt_…` 的值
 * @param salt  同名常量（原文实现里两者是同一个字符串）
 *
 *⚠️ **结果每次不同**（内含 `Math.random()`）⇒ 这是一次性令牌，不能缓存复用。
 */
export function makeSecret(input: string, salt: string): string | null {
  if (!input || salt.length === 0) return null;

  // n = 盐值每个字符的 charCode 顺序拼接
  let n = '';
  for (let i = 0; i < salt.length; i += 1) n += salt.charCodeAt(i).toString();

  const o = Math.floor(n.length / 5);
  const r = Number.parseInt(n.charAt(o) + n.charAt(2 * o) + n.charAt(3 * o) + n.charAt(4 * o) + n.charAt(5 * o), 10);
  const c = Math.ceil(salt.length / 2);
  const l = Math.pow(2, 31) - 1;
  if (r < 2) return null;

  const d = Math.round(1e9 * Math.random()) % 1e8;
  n += d;
  while (n.length > 10) {
    n = (Number.parseInt(n.slice(0, 10), 10) + Number.parseInt(n.slice(10), 10)).toString();
  }
  n = String((r * Number(n) + c) % l);

  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const x = Number.parseInt((input.charCodeAt(i) ^ Math.floor((Number(n) / l) * 255)).toString(), 10);
    out += x < 16 ? `0${x.toString(16)}` : x.toString(16);
    n = String((r * Number(n) + c) % l);
  }
  // 随机量补零到 8 位 hex 后追加。⚠️ 用**新变量名**：`d` 此时仍是数字，
  // 复���它会在下一步 `d.length` 上炸类型错误（实测踩过）。
  let tail = d.toString(16);
  while (tail.length < 8) tail = `0${tail}`;
  return out + tail;
}

/** 从 `Set-Cookie` 头数组拼出 cookie 串。 */
export function joinSetCookies(headers: string[]): string {
  return headers
    .map((header) => header.split(';')[0] ?? '')
    .filter(Boolean)
    .join('; ');
}

export interface KuwoAnonClient {
  /** 读取歌单曲目（元数据）。**不需要登录凭据**，但需先访问站点以取得 csrf cookie。 */
  playlistTracks(pid: string, options?: { limit?: number; page?: number }): Promise<RemoteTrack[]>;
}

/**
 * 酷我匿名歌单读取客户端。
 *
 * @param fetchImpl 注入用（测试）；默认全局 `fetch`。
 */
export function createKuwoAnonClient(fetchImpl: typeof fetch = fetch): KuwoAnonClient {
  /** 访问站点取得匿名 csrf cookie（该cookie 是访问时才下发的）。 */
  async function establishSession(): Promise<string> {
    let response: Response;
    try {
      response = await fetchImpl(`${KUWO_ORIGIN}/`, {
        headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }
      });
    } catch (error) {
      throw new ImportError('network', `酷我站点访问失败：${error instanceof Error ? error.message : String(error)}`);
    }
    const setCookies = response.headers.getSetCookie ? response.headers.getSetCookie() : [];
    const cookieStr = joinSetCookies(setCookies);
    if (!cookieValue(cookieStr, SECRET_COOKIE_NAME)) {
      // ⚠️ 显式失败而非静默返回空：没有 csrf 输入就构造不出secret，
      // 而「空结果」会被上层误读成「歌单是空的」。
      throw new ImportError('playlist_unavailable', `酷我未下发 ${SECRET_COOKIE_NAME}，无法生成 secret`);
    }
    return cookieStr;
  }

  return {
    async playlistTracks(pid, options = {}) {
      const id = pid.trim();
      if (!id) throw new ImportError('bad_input', '酷我歌单 id 为空');
      const limit = options.limit ?? 100;
      const page = options.page ?? 1;

      const cookieStr = await establishSession();
      const input = cookieValue(cookieStr, SECRET_COOKIE_NAME);
      if (input === null) {
        throw new ImportError('playlist_unavailable', '酷我 csrf cookie 缺失，无法生成 secret');
      }
      const secret = makeSecret(input, SECRET_COOKIE_NAME);
      if (secret === null) {
        throw new ImportError('network', '酷我 secret 生成失败');
      }

      const url =
        `${KUWO_ORIGIN}${PLAYLIST_PATH}` +
        `?pid=${encodeURIComponent(id)}&pn=${page}&rn=${limit}&httpsStatus=1&plat=web_www`;
      const response = await fetchImpl(url, {
        headers: {
          secret,
          cookie: cookieStr,
          referer: `${KUWO_ORIGIN}/playlist_detail/${id}`,
          'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
        }
      });
      if (!response.ok) {
        throw new ImportError('network', `酷我 HTTP ${response.status}`);
      }

      const text = await response.text();
      let payload: { code?: number; msg?: string; data?: { name?: string; musicList?: unknown[] } };
      try {
        payload = JSON.parse(text) as typeof payload;
      } catch {
        throw new ImportError('network', '酷我响应不是合法 JSON（协议可能已变更）');
      }
      // ⚠️ 判据是 **`code === 200`**，响应里**没有** `success` 字段。
      // 最初按参考项目的 `success: true` 写，离线 stub 全绿但**真网全部失败**
      // —— 真网验证抓到的（顶层键实测：`code,curTime,data,msg,profileId,reqId,tId`）。
      if (payload.code !== 200) {
        throw new ImportError(
          'playlist_unavailable',
          `酷我歌单不可用：${payload.msg ?? `code=${payload.code ?? '未知'}`}`
        );
      }

      const list = payload.data?.musicList ?? [];
      const tracks: RemoteTrack[] = [];
      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const record = item as Record<string, unknown>;
        const title = typeof record.name === 'string' ? record.name : '';
        const rid = typeof record.rid === 'number' ? String(record.rid) : '';
        if (!title || !rid) continue;

        const artistText = typeof record.artist === 'string' ? record.artist : '';
        const artists = artistText
          ? artistText
              .split('&')
              .map((a) => a.trim())
              .filter(Boolean)
          : [];
        const durationSec = typeof record.duration === 'number' ? record.duration : undefined;

        tracks.push({
          platform: 'kuwo',
          id: rid,
          title,
          artists,
          album: typeof record.album === 'string' && record.album ? record.album : undefined,
          picId: rid,
          durationMs: durationSec !== undefined ? durationSec * 1000 : undefined,
          // ⚠️ 恒为 `false`，理由同 `qq-anon.ts`：置 true 会让取源直试原平台，
          // 而酷我匿名取源实测为 `The request is illegal!`（ADR-0044 发现）。
          playable: false,
          unplayableReason: 'copyright'
        });
      }
      return tracks;
    }
  };
}
