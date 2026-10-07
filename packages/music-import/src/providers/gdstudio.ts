/**
 * gdstudio（`https://music-api.gdstudio.xyz/api.php`）取源通道（ADR-0043 决策 2）。
 *
 * **为什么需要它**（实测 2026-10-06）：网易云对 `fee=1`（VIP）曲返回 HTTP 200，但内容恒为
 * **481,115 字节 / 30.000 秒 / 128kbps 的试听片段**（40/40 全量复现，库内时长跨度 146–286 秒而
 * 字节数恒定）。而换源三条腿实测全部失效。故对这批曲，gdstudio 是**唯一能拿到完整音源的通道**
 * —— 它对同一批曲返回完整 FLAC（两次独立验证 6/6 与 19/19，时长比 1.0000，766–1142 kbps）。
 *
 * **它是「同平台换通道」，不是换源**（ADR-0043「解析通道」词条）：用已有的 netease
 * `external_id` 直接换一个接口取源，**不需要搜索、不需要匹配**。这条性质很重要 ——
 * 换源依赖 `isTrackMatch`，而匹配在日文 Vocaloid 曲上实测不可靠；本通道不依赖匹配。
 *
 * **能力边界（实测，别当常量用）**：
 * 1. **只支持 `source=netease`** —— `kuwo`/`tencent`/`kugou`/`apple`/`spotify`/`ytmusic`/
 *    `tidal` 等一律400。⇒ 它**替代不了换源**，只补netease 一条腿。
 * 2. **约 15% 随机 503**（60 次 url 采样 15.0%、12 次 search 采样 16.7%），散落分布、
 *    提高请求密度后比率不上升 ⇒ **不是限流，是上游随机故障**。故须**有上限重试**。
 * 3. **不存在限流**：全程 100+ 次请求 0 个 `X-RateLimit-*` / `Retry-After` 头、0 次 429。
 *    第三方文档里的「5 分钟 50 次」非服务方发布（同批文档另有写 60 的）。
 * 4. 单次约 1.6s（`@meting/core` 约 0.07s）—— 慢约 20 倍，故**只在原平台不可播时才走**。
 * 5. ⚠️ **`Content-Type` 会撒谎**：FLAC 报 `audio/mpeg`、404 报 `image/jpg` 而 body 是 JSON。
 *    不可据其判格式，须看魔数（`resolveUrl` 因此只看 `url` 非空，不据 content-type 判类型）。
 * 6. ⚠️ `pic` 必须用 `search` 返回的 `pic_id`，用 song id 会拿到「404 伪装成图片」。
 * 7. ⚠️ **空 `url` 必须走完重试再判不可取源**（2026-10-07 修）：本通道曾对空 `url` 立即
 *    `return`，而 503 却走重试 —— 两者若同源于上游瞬时空响应，则「这一���没出 url」会被
 *    永久误判成「该 id 不可取源」。实测（2026-10-07）确有 id 稳定返回空（HTTP 200、无
 *    `detail`），故**空 ≠ 一定不可取源**；只能「重试耗尽后仍空」才下那个结论。
 *
 * **可依赖性**：主体为个人自建（PHP + nginx + Cloudflare）。服务方声明「严禁下载、传播或商用」，
 * 且建独立域名的动因是「有 repo 未经本人许可调用我站API」。故本通道**失败必须显式上报**，
 * 不得静默降级（ADR-0011）。
 */

import { ImportError } from '../types.js';
import type { MetingUrlResult } from '../types.js';

/** gdstudio 聚合接口基址（`music-api` 域；另一域 `music.gdstudio.xyz` 实测 TLS 握手失败）。 */
export const GDSTUDIO_API_BASE = 'https://music-api.gdstudio.xyz/api.php';

/** 音质档位（仅 netease 生效）。实测返回 FLAC，与 musicdl 的用法一致。 */
const GDSTUDIO_BR = 999;

/** 单次请求超时（毫秒）。实测单次约 1.6s、偶发数秒；留足余量。 */
const REQUEST_TIMEOUT_MS = 12_000;

/** 单次调用内的最大尝试次数（含首次）。实测 503 率约 15%，两次足够覆盖。 */
export const GDSTUDIO_MAX_ATTEMPTS = 3;

export interface GdstudioClient {
  /**
   * netease 曲目 id → 音频直链。
   *
   * 失败显式抛 `ImportError`（`no_source` / `network`），**绝不吞成空结果**（ADR-0011）。
   *
   * `url` 为空 = **重试耗尽后仍取不到**（不是首次即空，见类注释）；此时带
   * `emptyRetries = GDSTUDIO_MAX_ATTEMPTS`，供调用方在尝试摘要里显式区分
   * 「真的不可取源」与「这次没出 url」。由调用方降级。
   */
  url(externalId: string): Promise<MetingUrlResult>;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * gdstudio 的 503 是**随机上游故障**而非限流（实测：散落分布、提高密度后比率不变、
 * 无任何限流响应头、0 次 429）。故重试是正确应对，控频不是。
 * 短暂退避 + 少量尝试，避免在故障时放大请求量。
 *
 * ⚠️ **空 `url` 与 503 走同一套重试**（2026-10-07 修）：原实现对空 `url` 立即 `return`，
 * 于是「这一次没出 url」与「该 id 不可取源」被混为一谈 —— 上游若偶发空响应（本通道
 * 确有HTTP 200 + 空 body 的返回），瞬时故障会被永久误判成不可播。
 * 现在的契约：**只有重试耗尽后仍为空，才让调用方降级**。
 */
class DefaultGdstudioClient implements GdstudioClient {
  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async url(externalId: string): Promise<MetingUrlResult> {
    if (!externalId) {
      throw new ImportError('bad_input', 'gdstudio：曲目 id 为空');
    }

    const url = `${GDSTUDIO_API_BASE}?types=url&source=netease&id=${encodeURIComponent(externalId)}&br=${GDSTUDIO_BR}`;
    let lastError = '未知错误';
    /** 已返回空 url 的次数（= 判定不可取源前的尝试数；3 次尝试全空则记3）。 */
    let emptyCount = 0;

    for (let attempt = 1; attempt <= GDSTUDIO_MAX_ATTEMPTS; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      try {
        const response = await this.fetchImpl(url, {
          signal: controller.signal,
          headers: { accept: 'application/json' }
        });

        // 503 = 随机上游故障（可重试）；其余状态视为通道不可用。
        if (response.status === 503) {
          lastError = '上游随机故障（503）';
          if (attempt < GDSTUDIO_MAX_ATTEMPTS) {
            await delay(attempt * 250);
            continue;
          }
          throw new ImportError('network', `gdstudio：重试 ${GDSTUDIO_MAX_ATTEMPTS} 次后仍为上游故障（503）`);
        }

        if (!response.ok) {
          throw new ImportError('network', `gdstudio：HTTP ${response.status}`);
        }

        // ⚠️ 不据 Content-Type 判类型（实测 FLAC 报 audio/mpeg、404 报 image/jpg 而 body 是 JSON）。
        const payload = (await response.json()) as Record<string, unknown>;
        const directUrl = asString(payload.url);
        if (directUrl) {
          return { url: directUrl, size: asNumber(payload.size), br: asNumber(payload.br) };
        }

        // 空 url：**重试耗尽后**才判定为该 id 在此通道不可取源（见类注释）。
        // 不抛错 —— 它不是通道故障，交调用方降级。
        emptyCount += 1;
        lastError = '直链为空';
        if (attempt < GDSTUDIO_MAX_ATTEMPTS) {
          await delay(attempt * 250);
          continue;
        }
        return { url: '', emptyRetries: emptyCount };
      } catch (error) {
        if (error instanceof ImportError) throw error;
        lastError = messageOf(error);
        if (attempt < GDSTUDIO_MAX_ATTEMPTS) {
          await delay(attempt * 250);
          continue;
        }
        throw new ImportError('network', `gdstudio：${lastError}`);
      } finally {
        clearTimeout(timer);
      }
    }

    throw new ImportError('network', `gdstudio：${lastError}`);
  }
}

/** 创建 gdstudio 通道客户端（测试中应注入 stub，不走网络）。 */
export function createGdstudioClient(fetchImpl?: typeof fetch): GdstudioClient {
  return new DefaultGdstudioClient(fetchImpl);
}
