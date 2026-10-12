/**
 * 酷狗音乐歌单的**匿名**读取（ADR-0044 修订记录 2026-10-08 #2）。
 *
 * ## 链路（实测 2026-10-08，Node 侧零签名、零凭据）
 *
 * 1. 歌单页 `https://m.kugou.com/songlist/gcid_xxx/` **服务端直出**（Node `fetch` 带移动 UA
 *    即可，实测 31,839 字节 HTML），内联数据里含 **`specialid`（纯数字）** ——
 *    映射就在页面源码里，「gcid 无匿名映射」的旧结论作废。
 *    ⚠️ **2026-10-08 同日翻转的取页路径**：`www.kugou.com` 的同一页面先是 SSR（52,715B，
 *    含 `window.nData`），数小时内变为 16,879B 的 JS 壳（四种请求头组合 + 带 Set-Cookie
 *    复访实测全壳、无 Set-Cookie），而 `m.kugou.com` 移动页仍为 SSR。
 *    ⇒ **主候选走移动页，www 页仅作回退**。这是「协议腐烂是常态」的现场样本。
 * 2. `https://mobiles.kugou.com/api/v3/special/song?specialid=…&page=&pagesize=100&version=8000&plat=0`
 *    **零签名**匿名返回全量曲目（实测 31/31；133 首歌单分页正常，以 `total` 为准）。
 * 3. 元数据形态：`filename` = 「艺人 - 歌名」（多艺人用 `、` 分隔，标题可能带括号译文），
 *    `duration` 为**秒**。
 *
 * ⚠️ **为什么不需要签名**：网页版列表页**只展示部分内容**（明示「请移步客户端」），
 * 其 `webcollects` 签名（公式现已公开：排序按整串 `key=value`、拼请求体、
 * 盐 `NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt`）在本链路**根本用不到** ——
 * 此前「签名复现不出 ⇒ 酷狗不可行」是找错了入口（教训见 ADR-0044 修订记录）。
 *
 * ## 能力边界
 *
 * - **只读元数据，不取播放直链**：`playable` 恒为 `false`，音源由路由到网易云解决
 *   （ADR-0044 决策 1）。酷狗自身取源需签名与登录/VIP，非本包职责。
 * - `mobiles` 属**老旧未签名端点**，腐烂风险与其它逆向接口同级 —— 失败必须显式上报。
 * - `filename` 拆分是**启发式**：按首个 ` - ` 分段；无分隔符时整串作标题、艺人为空。
 */

import { ImportError } from '../types.js';
import type { RemoteTrack } from '../types.js';

const KUGOU_WWW_ORIGIN = 'https://www.kugou.com';
const KUGOU_MOBILE_API = 'https://mobiles.kugou.com/api/v3/special/song';

/** 页面地址候选（顺序即尝试顺序）：移动页为 2026-10-08 实测可用的 SSR 路径。 */
const MOBILE_PAGE_BASE = 'https://m.kugou.com/songlist/';
const WWW_PAGE_BASE = `${KUGOU_WWW_ORIGIN}/songlist/`;

/**
 * 页面与端点统一使用移动端 UA：
 * - 移动页 SSR 实测用 iPhone UA 拿到（desktop www 页同日已翻为 JS 壳）；
 * - `mobiles` 端点对 UA 不敏感，移动 UA 与其形态一致。
 */
const MOBILE_USER_AGENT =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1';

/** 单页曲目数（实测 100 有效，`total` 驱动翻页）。 */
const PAGE_SIZE = 100;

/** 翻页安全上限 —— 防止 `total` 异常导致的无限请求。 */
const MAX_PAGES = 50;

/** 从歌单页 HTML 提取 `specialid`（数字串）；找不到返回 `null`。 */
export function extractSpecialId(html: string): string | null {
  const match = /"specialid"\s*:\s*"?(\d+)"?/.exec(html);
  return match?.[1] ?? null;
}

/**
 * 拆分 `filename`（「艺人 - 歌名」，多艺人 `、` 分隔）。
 *
 * 无 ` - ` 分隔符时整串作标题、艺人为空（启发式；真网实测 100/100 均有分隔符）。
 */
export function splitKugouFilename(filename: string): { artists: string[]; title: string } {
  const index = filename.indexOf(' - ');
  if (index === -1) {
    return { artists: [], title: filename.trim() };
  }
  const left = filename.slice(0, index).trim();
  const right = filename.slice(index + 3).trim();
  const artists = left
    .split('、')
    .map((artist) => artist.trim())
    .filter(Boolean);
  return { artists, title: right || left };
}

export interface KugouAnonClient {
  /** 读取歌单曲目（元数据）。接受 gcid（`gcid_xxx`）/ 歌单页 URL / 纯数字 `specialid`。 */
  playlistTracks(input: string, options?: { limit?: number }): Promise<RemoteTrack[]>;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 输入归一：纯数字直接用；含 gcid 的输入生成「移动页 → www 页」候选；其余 http URL 原样尝试。 */
function resolvePageCandidates(raw: string): string[] {
  const gcid = /^gcid_[\w]+$/.test(raw) ? raw : /gcid_[\w]+/.exec(raw)?.[0];
  if (gcid) {
    return [`${MOBILE_PAGE_BASE}${gcid}/`, `${WWW_PAGE_BASE}${gcid}/`];
  }
  if (/^https?:\/\//i.test(raw)) return [raw];
  throw new ImportError('bad_input', `无法识别的酷狗歌单输入：${raw}`);
}

/**
 * 酷狗匿名歌单读取客户端。
 *
 * @param fetchImpl 注入用（测试）；默认全局 `fetch`。
 */
export function createKugouAnonClient(fetchImpl: typeof fetch = fetch): KugouAnonClient {
  /** 依候选顺序抓歌单页并提取 `specialid`。全部失败 = 显式报错（不静默返回空）。 */
  async function fetchSpecialId(candidates: string[]): Promise<string> {
    const failures: string[] = [];
    let sawResponse = false;
    for (const pageUrl of candidates) {
      let response: Response;
      try {
        response = await fetchImpl(pageUrl, {
          headers: { 'user-agent': MOBILE_USER_AGENT },
          redirect: 'follow'
        });
      } catch (error) {
        failures.push(`${pageUrl}：${messageOf(error)}`);
        continue;
      }
      sawResponse = true;
      if (!response.ok) {
        failures.push(`${pageUrl}：HTTP ${response.status}`);
        continue;
      }
      const html = await response.text();
      const specialId = extractSpecialId(html);
      if (specialId !== null) return specialId;
      failures.push(`${pageUrl}：页面未找到 specialid`);
    }
    // 区分「网络不通」（一次响应都没有）与「页面结构变更」（有响应但无 id）——补救手段不同。
    if (!sawResponse) {
      throw new ImportError('network', `酷狗歌单页抓取失败：${failures.join('；')}`);
    }
    throw new ImportError('playlist_unavailable', `酷狗歌单页未找到 specialid（${failures.join('；')}）`);
  }

  /** 取某一页曲目（`errcode !== 0` 显式抛错）。 */
  async function fetchPage(specialId: string, page: number): Promise<{ info: unknown[]; total: number }> {
    const url =
      `${KUGOU_MOBILE_API}?specialid=${encodeURIComponent(specialId)}` +
      `&page=${page}&pagesize=${PAGE_SIZE}&version=8000&plat=0`;

    let response: Response;
    try {
      response = await fetchImpl(url, { headers: { 'user-agent': MOBILE_USER_AGENT } });
    } catch (error) {
      throw new ImportError('network', `酷狗歌单请求失败：${messageOf(error)}`);
    }
    if (!response.ok) {
      throw new ImportError('network', `酷狗 HTTP ${response.status}`);
    }

    const text = await response.text();
    let payload: { errcode?: number; status?: number; error?: string; data?: { total?: number; info?: unknown[] } };
    try {
      payload = JSON.parse(text) as typeof payload;
    } catch {
      throw new ImportError('network', '酷狗响应不是合法 JSON（协议可能已变更）');
    }
    // ⚠️ 判据是 `errcode === 0`（成功时 `status: 1`）。真网失败形态为
    // `{"error":"...","status":0}` 之类 —— 必须显式抛错，不吞成空结果。
    if (payload.errcode !== 0) {
      throw new ImportError(
        'playlist_unavailable',
        `酷狗歌单不可用：${payload.error || `errcode=${payload.errcode ?? '未知'}`}`
      );
    }
    return {
      info: Array.isArray(payload.data?.info) ? payload.data.info : [],
      total: typeof payload.data?.total === 'number' ? payload.data.total : 0
    };
  }

  return {
    async playlistTracks(input, options = {}) {
      const raw = (input ?? '').trim();
      if (!raw) throw new ImportError('bad_input', '酷狗歌单输入为空');

      const specialId = /^\d+$/.test(raw) ? raw : await fetchSpecialId(resolvePageCandidates(raw));

      const tracks: RemoteTrack[] = [];
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        const { info, total } = await fetchPage(specialId, page);
        if (page === 1 && info.length === 0 && total > 0) {
          // `total` 说有曲但接口不给 —— 协议异常，显式上报（不静默返回空）。
          throw new ImportError('playlist_unavailable', `酷狗接口返回空曲目列表（total=${total}）`);
        }

        for (const item of info) {
          if (!item || typeof item !== 'object') continue;
          const record = item as Record<string, unknown>;
          const filename = typeof record.filename === 'string' ? record.filename : '';
          const hash = typeof record.hash === 'string' ? record.hash : '';
          if (!filename || !hash) continue;

          const { artists, title } = splitKugouFilename(filename);
          const durationSec = typeof record.duration === 'number' ? record.duration : undefined;
          tracks.push({
            platform: 'kugou',
            // `hash` 是酷狗的曲目文件主键（`specialid` 是歌单 id，别混用）。
            id: hash,
            title,
            artists,
            durationMs: durationSec !== undefined ? durationSec * 1000 : undefined,
            // ⚠️ 恒为 `false`，理由同 `qq-anon.ts` / `kuwo-anon.ts`：置 true 会让取源直试原平台，
            // 而酷狗自身取源需签名与登录态。音源一律路由网易云（ADR-0044 决策 1）。
            playable: false,
            unplayableReason: 'copyright'
          });
        }

        if (info.length === 0 || tracks.length >= total) break;
        if (options.limit !== undefined && tracks.length >= options.limit) break;
      }

      return options.limit !== undefined ? tracks.slice(0, options.limit) : tracks;
    }
  };
}
