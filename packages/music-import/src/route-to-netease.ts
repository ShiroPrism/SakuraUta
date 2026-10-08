/**
 * 曲单路由（ADR-0044 决策 1）：把**外部平台歌单的元数据**转成**网易云的完整音源直链**。
 *
 * ## 为什么是「路由」而不是「换源」
 *
 * 换源（`resolveTrackSource` 第3 段）是**补救**：原平台取不到音时才去别处找同一首歌。
 * 路由是**首选路径**：外部平台从一开始就不指望它提供音源——它只当曲目清单的来源，
 * 音频统一由网易云侧解析（搜索 → 校验 → gdstudio）。
 *
 * ## 与既有链路的关系
 *
 * 本模块**不新增取源通道**，只复用既有的两个能力：
 * - `MetingClient.search(keyword, 'netease')`：网易云搜索；
 * - `GdstudioClient.url(neteaseId)`：取完整音源（绕过 `fee=1` 的 30 秒试听片段，ADR-0043 决策 2）。
 *
 * ⚠️ `resolveTrackSource` **一字未改** —— 它服务的是「原平台 netease 的曲」，
 * 其换源路径的假阳性防线（ADR-0043 决策 3.3）不因本模块而松动。
 *
 * ## 失败分类（ADR-0044 决策 4，显式不静默）
 *
 * - `no_match`：网易云找不到同曲（实测 n=100 时 16%）；
 * - `no_url`：命中但取不到直链（实测 n=100 时 2%）；
 * - `no_lyrics`：路由成功但网易云无歌词 —— **不影响播放**，歌词可后续单独补。
 */

import { matchTrackIdentity } from './track-identity.js';
import { ImportError, PLATFORM_LABELS } from './types.js';
import type { RemoteTrack, SourceFailure, SourceFailureReason } from './types.js';
import type { GdstudioClient } from './providers/gdstudio.js';
import type { MetingClient } from './providers/meting.js';

/** 逐曲路由的结果。 */
export interface RoutedTrack {
  /** 原始曲目（元数据出处 = 外部平台）。 */
  track: RemoteTrack;
  /**
   * **重写为网易云身份**的曲目 —— 这是可直接落库 / 交给 `runOnlineImport` 的形状。
   *
   * ⚠️ **不能直接用 `track`**：它的 `platform` 仍是外部平台（kuwo/tencent），
   * 而落库与播放期取源都按 `platform` 走 ⇒ 那样会回外部平台取源，
   * 拿不到路由阶段已解析好的完整音源（`url` 被丢弃）。
   * 歌单 ID 仍沿用外部平台 id（它标识「这张歌单从哪来」），
   * 但曲目身份必须是网易云的（`platform` + `id` + `lyricId`）。
   */
  neteaseTrack: RemoteTrack;
  /** 命中的网易云曲目 id。 */
  neteaseId: string;
  /** 完整音源直链。 */
  url: string;
  /** 命中的网易云曲名/艺人（供日志与诊断，用户界面不展示）。 */
  matchedName: string;
}

export interface RouteDeps {
  meting: MetingClient;
  /** gdstudio 取源通道。**必填** —— 网易云 VIP 曲只有它能给完整音源。 */
  gdstudio: GdstudioClient;
}

/**
 * 单曲路由：外部元数据 → 网易云完整音源。
 *
 * ⚠️ 候选数量由 `MetingClient.search` 内部固定（`@meting/core` 的 `search(keyword)`
 * 无 limit 参数），**本模块不能控制候选数**。这决定了两件事：
 * - `no_match` 是**不可放宽**的失败（拿不到更多候选就换不了判定口径）；
 * - 提高命中率的正确方向是**改进匹配口径**（见 `matchTrackIdentity`）或**换搜索通道**，
 *   而不是加参数。
 *
 * @throws ImportError `no_source`（带 `failure.reason` = `no_match` / `no_url`）
 */
export async function routeTrack(track: RemoteTrack, deps: RouteDeps): Promise<RoutedTrack> {
  const sourceDurationSec = (track.durationMs ?? 0) / 1000;
  const artistPrimary = track.artists[0] ?? '';
  const keyword = [track.title, artistPrimary].filter(Boolean).join(' ');

  let candidates;
  try {
    candidates = await deps.meting.search(keyword, 'netease');
  } catch (error) {
    throw new ImportError('no_source', `网易云搜索失败：${error instanceof Error ? error.message : String(error)}`, {
      failure: { reason: 'no_match', detail: '网易云搜索请求失败' }
    });
  }

  // ⚠️ 判定用 `matchTrackIdentity`（Vocal 异名 + 艺人集合 + 时长闸门），
  // 不是 `isTrackMatch` —— 后者的艺人整串口径在本场景下过严（实测仅 33% 命中）。
  const hit = candidates.find((candidate) =>
    matchTrackIdentity(
      { title: track.title, artists: track.artists, durationSec: sourceDurationSec },
      { title: candidate.title, artists: candidate.artists, durationMs: candidate.durationMs ?? 0 }
    )
  );

  if (!hit) {
    const detail =
      `网易云无同曲（候选 ${candidates.length} 首，` + `标题「${track.title}」/ 艺人「${track.artists.join('/')}」）`;
    throw new ImportError('no_source', `路由失败：${detail}`, {
      failure: { reason: 'no_match', detail }
    });
  }

  const neteaseId = hit.id;
  let url: string;
  try {
    const result = await deps.gdstudio.url(neteaseId);
    url = result.url;
  } catch (error) {
    const detail = `gdstudio 取源失败：${error instanceof Error ? error.message : String(error)}`;
    throw new ImportError('no_source', `路由失败：${detail}`, { failure: { reason: 'no_url', detail } });
  }

  if (!url) {
    const detail = `命中网易云 ${neteaseId} 但 gdstudio 无直链（该曲在此通道取不到）`;
    throw new ImportError('no_source', `路由失败：${detail}`, { failure: { reason: 'no_url', detail } });
  }

  // ⚠️ 命中的网易云曲名/艺人**覆盖**原曲的展示字段：既然身份已是网易云，
  // 就该展示网易云的写法（原文可能是「奏 (かなで)」这类带中文翻译的标题）。
  // 保留原值无价值——它已被 `track` 字段留住。
  const neteaseTrack: RemoteTrack = {
    ...track,
    platform: 'netease',
    id: neteaseId,
    lyricId: neteaseId,
    title: hit.title,
    artists: [...hit.artists],
    durationMs: hit.durationMs
  };

  return { track, neteaseTrack, neteaseId, url, matchedName: `${hit.title} / ${hit.artists.join('/')}` };
}

/**
 * 批量路由：逐曲处理，失败**显式收集**而不中断整批。
 *
 * 与 `resolveTrackSource` 的差异：那条链失败会抛错中断调用方（换源是补救，失败即该曲失败）；
 * 而路由是**导入主路径**，一张歌单里十几首匹配不上是常态（实测 n=100 时整体失败 18%），
 * 不该因此让整张歌单导入失败。
 *
 * @returns 成功列表 + 逐曲失败归类（供 UI 分类计数）
 */
export async function routeTracks(
  tracks: readonly RemoteTrack[],
  deps: RouteDeps
): Promise<{ routed: RoutedTrack[]; failures: { track: RemoteTrack; failure: SourceFailure }[] }> {
  const routed: RoutedTrack[] = [];
  const failures: { track: RemoteTrack; failure: SourceFailure }[] = [];

  for (const track of tracks) {
    try {
      routed.push(await routeTrack(track, deps));
    } catch (error) {
      const failure: SourceFailure =
        error instanceof ImportError && error.failure
          ? error.failure
          : {
              reason: 'no_url' as SourceFailureReason,
              detail: `路由异常：${error instanceof Error ? error.message : String(error)}`
            };
      failures.push({ track, failure });
    }
  }

  return { routed, failures };
}

/** 路由失败的归类计数（供 UI 的分类计数展示，与 ADR-0043 决策 5 同口径）。 */
export function countFailuresByReason(
  failures: readonly { failure: SourceFailure }[]
): Record<SourceFailureReason, number> {
  const counts: Record<SourceFailureReason, number> = { platform_marked: 0, no_match: 0, no_url: 0 };
  for (const item of failures) counts[item.failure.reason] += 1;
  return counts;
}

/** 路由的诊断摘要（写日志用；不含任何凭据）。 */
export function describeRoute(routed: RoutedTrack, originPlatform: RemoteTrack['platform']): string {
  return (
    `${PLATFORM_LABELS[originPlatform]}「${routed.track.title}」` +
    ` → 网易云 ${routed.neteaseId}（${routed.matchedName}）`
  );
}
