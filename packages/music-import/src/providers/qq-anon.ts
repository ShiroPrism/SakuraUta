/**
 * QQ 音乐歌单的**匿名**读取（ADR-0044 决策 1）。
 *
 * ## 为什么需要加密链路（实测 2026-10-08）
 *
 * QQ 音乐有两套 API 面，能力完全不同：
 *
 * | 路径 | 匿名 | 带登录凭据 | 结论 |
 * | --- | --- | --- | --- |
 * | 老 CGI（`musicu.fcg` 的 `PlayListDetail`） | `code=500003 subcode=860100001` | **同样 `500003`** | 加凭据也无用 |
 * | 加密链路（`musics.fcg` 的 `aiDissInfo`） | **`code=0`，30 首全出** | — | **匿名即可读** |
 *
 * ⚠️ 此前「QQ 歌单需要登录」的判断全部来自第一行。登录态在这里**换不来任何增量**。
 *
 * ## 算法出处
 *
 * `ag-1` 的 AES-GCM 加密、`zzc` SHA-1 签名与响应 XOR 解密，均按公开实现自行编写：
 * 结构与常量取自 `tlyanyu/multiPlatformMusicApi`（MIT，密钥以明文常量形式给出），
 * 歌单接口名（`music.srfDissInfo.aiDissInfo` / `uniform_get_Dissinfo`）来自
 * 社区抓包记录（ADR-0044 发现 2）。
 *
 * ⚠️ **不移植第三方逆向产物**：候选实现 `qq-music-api-Reverse` 无 LICENSE 文件、
 * 且核心是加载 VMP 字节码的 `vm` 沙箱（抓包快照，对方改版即失效）。
 * 本包不引入该依赖，也不引入 execjs / VM 沙箱——`packages/music-import` 的硬约束
 * 是「可在 Node 下直接导入与测试」。
 *
 * ## 能力边界（实测）
 *
 * - **只读元数据，不取播放直链**：QQ 歌单返回的 `vs`（拼 `filename` 所需）**不稳定**
 *   —— 同一次运行 30/30 有，下一次 0/20；按 `CgiGetTrackInfo` 补取则得到
 *   `vs = ["","","",…]`（34 个空字符串），而 `mid` / `name` / `file.size_128mp3` 均正常。
 *   ⇒ `vs` 全空是**平台侧未下发**，非解析问题。**故本 provider 不提供取源能力**，
 *   音源由路由到网易云解决（ADR-0044 决策 1）。
 * - **匿名搜索不可用**（实测 `searchSongs` 返回 0 条）⇒ 不提供搜索能力。
 */

import crypto from 'node:crypto';
import { ImportError } from '../types.js';
import type { RemoteTrack } from '../types.js';

/** `ag-1` 请求加密密钥（AES-128-GCM）。 */
const REQUEST_KEY = Buffer.from('bd305f10d0ff74b6ef54dab835b5e1cf', 'hex');
/** `ag-1` 响应解密密钥（21 字节 XOR 循环）。 */
const RESPONSE_KEY = Buffer.from('7a3f8c1d5e9b2f0a6c4d7e8b1f3a5c9d0e2b6f4a81', 'hex');
const IV_LEN = 12;
const TAG_LEN = 16;

/** `zzc` 签名：两段取位下标（0-based，对 SHA1 的大写 hex 串）。 */
const SIGN_PART1_POSITIONS = [23, 14, 6, 36, 16, 40, 7, 19];
const SIGN_PART2_POSITIONS = [16, 1, 32, 12, 19, 27, 8, 5];
/** SHA1 的 hex 长度（`part1` 取位需做越界守卫）。 */
const SHA1_HEX_LENGTH = 40;
/** `zzc` 签名：前 20 个字节对的 XOR 扰动值。 */
const SIGN_SCRAMBLE = [89, 39, 179, 150, 218, 82, 58, 252, 177, 52, 186, 123, 120, 64, 242, 133, 143, 161, 121, 179];

const MUSIC_API_HOST = 'https://u6.y.qq.com';
const MUSIC_API_PATH = '/cgi-bin/musics.fcg';

/** 匿名请求的固定 `Cookie` 头。缺它服务端按非法请求处理（真网实测）。 */
const ANONYMOUS_COOKIE = 'login_type=1; tmeLoginType=2';

/**
 * 桌面浏览器 UA。QQ 音乐 web 网关会校验 UA 是否为浏览器，缺失/异常⇒ 拒绝。
 *
 * ⚠️ 这是「伪装成官方网页端」的最小必要条件，不涉及任何账号凭据。
 */
const DESKTOP_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/146.0.0.0';

/**
 * `djb2` 变体哈希（QQ 的 `g_tk` 算法），空串返回种子值 5381。
 *
 * 匿名时 `qm_keyst` 为空 ⇒ `g_tk` 恒为 5381，**仍然要带上这两个字段** ——
 * 缺失它们会被判成非法请求（实测漏掉后返回 `500003/860100005`）。
 */
function hash33(text: string, seed = 5381): number {
  let n = seed;
  for (let i = 0; i < text.length; i += 1) n += (n << 5) + text.charCodeAt(i);
  return n & 0x7fffffff;
}

/**
 * `comm` 的公共参数。
 *
 * ⚠️ 三处取值来自真网对照，**不是可以随手改的默认值**：
 * - `cv: 4747474` —— 客户端版本号，`0` 会被拒（实测 `500003/860100005`）。
 * - `inCharset: 'utf-8'` —— 带连字符；`'utf8'` 会被拒。
 * - `g_tk` / `g_tk_new_20200303` —— 缺这两个字段同样被拒。
 *
 * `uin` 匿名时传**空串**（不是 `'0'`），与登录态形态保持同一类型。
 */
function buildComm(uin: string, keyst: string): Record<string, unknown> {
  const gtk = hash33(keyst);
  return {
    ct: 24,
    cv: 4747474,
    uin,
    format: 'json',
    inCharset: 'utf-8',
    outCharset: 'utf-8',
    notice: 0,
    platform: 'yqq.json',
    needNewCode: 1,
    g_tk_new_20200303: gtk,
    g_tk: gtk
  };
}

/** `ag-1` 请求加密：AES-128-GCM，输出 `base64(IV ‖ ciphertext ‖ tag)`。 */
export function encryptRequest(plaintext: string): string {
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv('aes-128-gcm', REQUEST_KEY, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, ciphertext, tag]).toString('base64');
}

/** `ag-1` 请求解密（AES-128-GCM）：`base64(IV ‖ ciphertext ‖ tag)` → 明文。 */
export function decryptRequest(encoded: string): string {
  const buffer = Buffer.from(encoded, 'base64');
  if (buffer.length < IV_LEN + TAG_LEN + 1) {
    throw new ImportError('network', 'ag-1 数据包过短');
  }
  const iv = buffer.subarray(0, IV_LEN);
  const tag = buffer.subarray(buffer.length - TAG_LEN);
  const ciphertext = buffer.subarray(IV_LEN, buffer.length - TAG_LEN);
  const decipher = crypto.createDecipheriv('aes-128-gcm', REQUEST_KEY, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

/** `ag-1` 响应解密：21 字节密钥循环 XOR。 */
export function decryptResponse(data: Buffer): string {
  const out = Buffer.allocUnsafe(data.length);
  for (let i = 0; i < data.length; i += 1) {
    out[i] = data[i] ^ RESPONSE_KEY[i % RESPONSE_KEY.length];
  }
  return out.toString('utf8');
}

/**
 * `zzc` 请求签名：SHA1 → 两段取位 → 前 20 字节对 XOR 扰动 → base64 → 拼装。
 *
 * 产出形如 `zzc` + part1 + base64 片段 + part2（小写），**实测总长 44**。
 * 其中 part1 是 **7** 字符（8 个下标里位置 40 越界被守卫跳过），part2 为 8 字符，
 * 中间base64 段长度随内容变化（去掉了 `/+=`）⇒ **总长不是固定值，只是实测恰为 44**。
 */
export function zzcSign(payload: string): string {
  const hash = crypto.createHash('sha1').update(payload).digest('hex').toUpperCase();

  // ⚠️ `part1` 的下标含 40，而 SHA1 的 hex 串只有 40 个字符（合法下标 0–39）⇒
  // 该位越界。原实现有 `if (i < 40)` 守卫，**必须保留**，否则签名里会出现
  // 字面量 `undefined`（实测踩过：产出 `zzc81619undefinedBB…`）。
  let part1 = '';
  for (const position of SIGN_PART1_POSITIONS) {
    if (position < SHA1_HEX_LENGTH) part1 += hash[position];
  }
  let part2 = '';
  for (const position of SIGN_PART2_POSITIONS) {
    if (position < SHA1_HEX_LENGTH) part2 += hash[position];
  }

  const scrambled = Buffer.allocUnsafe(20);
  for (let i = 0; i < 20; i += 1) {
    const pair = hash.slice(i * 2, i * 2 + 2);
    scrambled[i] = Number.parseInt(pair, 16) ^ SIGN_SCRAMBLE[i];
  }
  const base64Part = scrambled.toString('base64').replace(/[/+=]/g, '');

  return `zzc${part1}${base64Part}${part2}`.toLowerCase();
}

export interface QqAnonClient {
  /** 读取歌单曲目（元数据）。**不需要任何凭据**，`uin` 传空即匿名。 */
  playlistTracks(disstid: string, options?: { limit?: number; offset?: number; uin?: string }): Promise<RemoteTrack[]>;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * QQ 音乐匿名歌单读取客户端。
 *
 * @param fetchImpl 注入用（测试）；默认全局 `fetch`。
 */
export function createQqAnonClient(fetchImpl: typeof fetch = fetch): QqAnonClient {
  async function call(module: string, method: string, param: Record<string, unknown>, uin: string): Promise<unknown> {
    const payload = JSON.stringify({ comm: buildComm(uin, ''), req_1: { module, method, param } });
    const url = `${MUSIC_API_HOST}${MUSIC_API_PATH}?_=${Date.now()}&encoding=ag-1&sign=${zzcSign(payload)}`;

    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'content-type': 'text/plain',
          origin: 'https://y.qq.com',
          referer: 'https://y.qq.com/',
          // ⚠️ 以下三个头缺一即被拒（实测漏掉任一 ⇒ `500003/860100005`）：
          // 匿名也必须带 `Cookie: login_type=1; tmeLoginType=2`，
          // 服务端据此判定「走公开接口通道」，缺失时按非法请求处理。
          cookie: ANONYMOUS_COOKIE,
          accept: 'application/octet-stream',
          'user-agent': DESKTOP_USER_AGENT
        },
        // ⚠️ 密文必须放在**请求体**：抓包实测 `sign` 走查询参数、密文走 body。
        // 漏掉 body 会得到一个「签名正确但无载荷」的请求，服务端返空 `songlist`。
        body: encryptRequest(payload)
      });
    } catch (error) {
      throw new ImportError('network', `QQ音乐请求失败：${error instanceof Error ? error.message : String(error)}`);
    }

    if (!response.ok) {
      throw new ImportError('network', `QQ音乐 HTTP ${response.status}`);
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    let text: string;
    try {
      text = decryptResponse(buffer);
    } catch {
      throw new ImportError('network', 'QQ音乐响应无法解密（协议可能已变更）');
    }

    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new ImportError('network', 'QQ音乐响应不是合法 JSON（协议可能已变更）');
    }
  }

  return {
    async playlistTracks(disstid, options = {}) {
      const id = disstid.trim();
      if (!id) throw new ImportError('bad_input', 'QQ音乐歌单 id 为空');
      const limit = options.limit ?? 100;
      const offset = options.offset ?? 0;

      const response = (await call(
        'music.srfDissInfo.aiDissInfo',
        'uniform_get_Dissinfo',
        { song_begin: offset, song_num: limit, disstid: id, ctx: 1 },
        options.uin ?? ''
      )) as { code?: number; data?: { songlist?: unknown[] } };

      // ⚠️ **顶层 `code` 是网关码（恒为 0），真正的业务码在请求节点内，且曲目在 `req_1.data`**。
      // 只看顶层会让「节点内 500003」被当成成功 → 解析出 0 首却报「读到 0 首」。
      // 这套双层结构是**真机抓包**确认的（网页端用 `req_1..req_13` 批量请求）。
      const node = response as unknown as Record<
        string,
        { code?: number; subcode?: number; data?: { songlist?: unknown[] } } | undefined
      >;
      const business = node.req_1;
      if (business && business.code !== 0) {
        throw new ImportError(
          'playlist_unavailable',
          `QQ音乐歌单不可用（code=${business.code} subcode=${business.subcode ?? '未知'}）`
        );
      }

      const list = business?.data?.songlist ?? [];
      const tracks: RemoteTrack[] = [];
      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const record = item as Record<string, unknown>;
        const title = asString(record.title) || asString(record.name);
        const songMid = asString(record.mid);
        if (!title || !songMid) continue;

        const singers = Array.isArray(record.singer)
          ? record.singer.map((s) => asString((s as Record<string, unknown> | undefined)?.name)).filter(Boolean)
          : [];
        const albumNode = record.album;
        const album =
          albumNode && typeof albumNode === 'object' ? asString((albumNode as Record<string, unknown>).name) : '';

        tracks.push({
          platform: 'tencent',
          // ⚠️ `mid` 是 QQ 的曲目主键；匿名路径下`url_id` 不可靠，故不填。
          id: songMid,
          title,
          artists: singers,
          album: album || undefined,
          picId: undefined,
          durationMs: asNumber(record.interval),
          // ⚠️ **恒为 `false`**：匿名路径不保证能取到完整音源（见文件头「能力边界」）。
          // 置true 会让 `resolveTrackSource` 直试原平台并取到试听片段
          // （ADR-0043 发现 1 的坑）。音源一律路由网易云。
          playable: false,
          unplayableReason: 'copyright'
        });
      }
      return tracks;
    }
  };
}
