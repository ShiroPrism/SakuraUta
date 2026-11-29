/**
 * 播放直链与封面的**运行时解析**（ADR-0042）：在线播放按需调用，结果即用即弃、不持久化。
 *
 * 与导入共用同一个 `MetingClient` 与同一条取源实现（`resolveTrackSource`），
 * 保证「能导入」与「能播放」不会各自漂移。
 *
 * ⚠️ **必须一并透传 gdstudio 通道**（ADR-0043 决策 2）：导入期靠该通道拿到的完整音源，
 * 播放期若不走同一条链，就会退回到「网易云直链 = 30 秒试听片段」的老路上 ——
 * 即导入显示成功、播放只播 30 秒。
 */

import { judgeSourceCompleteness } from './completeness.js';
import { resolveTrackSource } from './import-runner.js';
import { ImportError, PLATFORM_LABELS } from './types.js';
import type { ImportPlatformId, RemoteTrack, SessionSourceProvider, SourceChannel } from './types.js';
import type { GdstudioClient } from './providers/gdstudio.js';
import type { MetingClient } from './providers/meting.js';

/** 播放解析的输入：来自 `remote_tracks` 行（不含任何直链 —— 直链从不落库）。 */
export interface PlaybackSourceInput {
  provider: ImportPlatformId;
  externalId: string;
  title: string;
  artists: string[];
  /** 导入期落库的时长（完整性判定用；ADR-0045）。旧行可能为 0/缺失。 */
  durationMs?: number | null;
  /** 导入期实际取源命中的平台/id（换源后与 provider 不同）；无则 `null`。 */
  sourceProvider?: ImportPlatformId | null;
  sourceId?: string | null;
  /**
   * 导入期实际取源的**解析通道**（ADR-0043 决策 2.2）。
   * `gdstudio` 时播放期必须仍走该通道，否则会退回到只给试听片段的平台直链；
   * `netease-session`（ADR-0045）时优先重走登录态，失败落全链。
   */
  channel?: SourceChannel | null;
  playable: boolean;
}

export interface ResolvedPlaybackUrl {
  url: string;
  /** 实际命中的平台（可能因换源与原平台不同）。 */
  resolvedFrom: ImportPlatformId;
  /** 实际命中的解析通道。 */
  channel: SourceChannel;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 解析一条远程曲目的播放直链：
 * ① **已存通道**（`sourceProvider` + `channel`）直试 → ② `resolveTrackSource` 全链
 * （原平台 → gdstudio → 换源）。
 *
 * ⚠️ 第① 段必须认 `channel`（ADR-0043 决策 2.2）：若导入期是经 gdstudio 拿到完整 FLAC，
 * 播放期必须仍走 gdstudio —— 平台直链只给 30 秒试听，会造成「导入显示成功、播放 30 秒即断」。
 *
 * 全失败抛 `ImportError('no_source')`（附尝试摘要，不静默）。
 */
export async function resolvePlaybackUrl(
  input: PlaybackSourceInput,
  client: MetingClient,
  gdstudio?: GdstudioClient,
  session?: SessionSourceProvider
): Promise<ResolvedPlaybackUrl> {
  const attempts: string[] = [];

  const storedProvider = input.sourceProvider ?? null;
  const storedId = input.sourceId ?? null;
  const storedChannel = input.channel ?? null;

  if (storedProvider && storedId) {
    // 导入期用的是 gdstudio → 直试该通道，不退回平台直链。
    if (storedChannel === 'gdstudio') {
      if (gdstudio) {
        try {
          const result = await gdstudio.url(storedId);
          if (result.url) {
            return { url: result.url, resolvedFrom: storedProvider, channel: 'gdstudio' };
          }
          // 与导入侧同一口径：区分「重试耗尽仍空」（该通道无此曲）与「首次即空」。
          attempts.push(
            result.emptyRetries
              ? `GD音乐台（已存来源）：尝试 ${result.emptyRetries} 次均无直链`
              : 'GD音乐台（已存来源）：直链为空'
          );
        } catch (error) {
          attempts.push(`GD音乐台（已存来源）：${messageOf(error)}`);
        }
      } else {
        // 存来源是 gdstudio 但本次未注入该通道 → 不做任何平台直试（那必然是试听片段）。
        attempts.push('GD音乐台（已存来源）：通道未启用');
      }
    } else if (storedChannel === 'netease-session') {
      // ADR-0045：导入期走的是账号登录态 → 播放期优先重走登录态；未登录 / 失效则落全链。
      if (session && storedProvider === 'netease') {
        const sessionTrack: RemoteTrack = {
          platform: 'netease',
          id: storedId,
          urlId: storedId,
          title: input.title,
          artists: input.artists,
          ...(input.durationMs != null ? { durationMs: input.durationMs } : {}),
          playable: input.playable
        };
        try {
          const attempt = await session.tryResolveFullSource(sessionTrack);
          if (attempt?.ok && attempt.url) {
            return { url: attempt.url, resolvedFrom: 'netease', channel: 'netease-session' };
          }
          attempts.push(`账号登录态（已存来源）：${attempt?.detail ?? '未取到完整音源'}`);
        } catch (error) {
          attempts.push(`账号登录态（已存来源）：${messageOf(error)}`);
        }
      } else {
        attempts.push('账号登录态（已存来源）：会话不可用');
      }
    } else {
      try {
        const result = await client.url(storedId, storedProvider);
        if (result.url) {
          return { url: result.url, resolvedFrom: storedProvider, channel: 'platform' };
        }
        attempts.push(`${PLATFORM_LABELS[storedProvider]}（已存来源）：直链为空`);
      } catch (error) {
        attempts.push(`${PLATFORM_LABELS[storedProvider]}（已存来源）：${messageOf(error)}`);
      }
    }
  }

  const track: RemoteTrack = {
    platform: input.provider,
    id: input.externalId,
    title: input.title,
    artists: input.artists,
    ...(input.durationMs != null ? { durationMs: input.durationMs } : {}),
    // 原平台直试时沿用导入期使用的 url_id（未换源时它就是平台曲目 id）。
    urlId: storedProvider === input.provider && storedId && storedChannel !== 'gdstudio' ? storedId : undefined,
    playable: input.playable
  };

  try {
    const resolved = await resolveTrackSource(track, client, { meting: client, gdstudio, session });
    return {
      url: resolved.url,
      resolvedFrom: resolved.resolvedFrom,
      channel: resolved.channel ?? 'platform'
    };
  } catch (error) {
    if (error instanceof ImportError) {
      const summary = attempts.length > 0 ? `${attempts.join('；')}；${error.message}` : error.message;
      throw new ImportError('no_source', `无法解析播放直链（${summary}）`, { failure: error.failure });
    }
    throw error;
  }
}

/**
 * 封面解析：`pic_id` → 图片 URL（Meting 格式化输出 `{"url": ...}`）。
 * 无 `pic_id` 返回 `null`（调用方给占位图）；传输失败由调用方按「封面失败不阻断展示」处理。
 */
export async function resolveCoverUrl(
  input: { provider: ImportPlatformId; picId: string | null | undefined },
  client: MetingClient
): Promise<string | null> {
  if (!input.picId) {
    return null;
  }
  const result = await client.pic(input.picId, input.provider);
  return result.url || null;
}

/**
 * 解析 `.suta` 网易云外链单曲的播放直链（ADR-0080）：
 * ① `netease-session`（已登录，过完整性闸门）→
 * ② `platform` 匿名（`client.url(songId, 'netease')`，过完整性闸门拒绝 30s 试听片段）→
 * ③ `gdstudio` 兜底。
 *
 * 不走酷我跨平台搜歌换源（`.suta` 已由 `audioSources.youtube` 提供精准回退）。
 * 全部失败抛 `ImportError('no_source')`（附各通道尝试摘要）。
 */
export async function resolveNeteaseExternalPlaybackUrl(
  songId: string,
  client: MetingClient,
  gdstudio?: GdstudioClient,
  session?: SessionSourceProvider,
  options?: { durationMs?: number | null }
): Promise<ResolvedPlaybackUrl> {
  const attempts: string[] = [];
  const durationMs = options?.durationMs ?? null;

  if (session) {
    const track: RemoteTrack = {
      platform: 'netease',
      id: songId,
      urlId: songId,
      title: songId,
      artists: [],
      ...(durationMs != null && durationMs > 0 ? { durationMs } : {}),
      playable: true
    };
    try {
      const attempt = await session.tryResolveFullSource(track);
      if (attempt?.ok && attempt.url) {
        return { url: attempt.url, resolvedFrom: 'netease', channel: 'netease-session' };
      }
      attempts.push(`账号登录态：${attempt?.detail ?? '未取到完整音源'}`);
    } catch (error) {
      attempts.push(`账号登录态：${messageOf(error)}`);
    }
  }

  try {
    const result = await client.url(songId, 'netease');
    if (result.sourceCode === 404) {
      attempts.push('网易云官方：版权受限或已下架（404）');
    } else if (!result.url) {
      attempts.push('网易云官方：直链为空');
    } else {
      const verdict = judgeSourceCompleteness({
        url: result.url,
        size: result.size,
        freeTrialInfo: result.freeTrialInfo,
        durationMs
      });
      if (verdict === 'full') {
        return { url: result.url, resolvedFrom: 'netease', channel: 'platform' };
      }
      attempts.push(verdict === 'trial' ? '网易云官方：仅返回试听片段' : '网易云官方：完整度信号缺失');
    }
  } catch (error) {
    attempts.push(`网易云官方：${messageOf(error)}`);
  }

  if (gdstudio) {
    try {
      const result = await gdstudio.url(songId);
      if (result.url) {
        return { url: result.url, resolvedFrom: 'netease', channel: 'gdstudio' };
      }
      attempts.push(result.emptyRetries ? `GD音乐台：尝试 ${result.emptyRetries} 次均无直链` : 'GD音乐台：直链为空');
    } catch (error) {
      attempts.push(`GD音乐台：${messageOf(error)}`);
    }
  }

  const detail = attempts.join('；');
  throw new ImportError('no_source', `无法解析网易云外链播放直链（${detail}）`, {
    failure: { reason: 'no_url', detail }
  });
}
