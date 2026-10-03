/**
 * 播放直链与封面的**运行时解析**（ADR-0042）：在线播放按需调用，结果即用即弃、不持久化。
 *
 * 与导入共用同一个 `MetingClient`（串行 + 250ms 最小间隔）与同一条取源实现
 * （`resolveTrackSource` 的换源撞库），保证「能导入」与「能播放」不会各自漂移。
 */

import { resolveTrackSource } from './import-runner.js';
import { ImportError, PLATFORM_LABELS } from './types.js';
import type { ImportPlatformId, RemoteTrack } from './types.js';
import type { MetingClient } from './providers/meting.js';

/** 播放解析的输入：来自 `remote_tracks` 行（不含任何直链 —— 直链从不落库）。 */
export interface PlaybackSourceInput {
  provider: ImportPlatformId;
  externalId: string;
  title: string;
  artists: string[];
  /** 导入期实际取源命中的平台/id（换源后与 provider 不同）；无则 `null`。 */
  sourceProvider?: ImportPlatformId | null;
  sourceId?: string | null;
  playable: boolean;
}

export interface ResolvedPlaybackUrl {
  url: string;
  /** 实际命中的平台（可能因换源与原平台不同）。 */
  resolvedFrom: ImportPlatformId;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 解析一条远程曲目的播放直链：
 * ① 已存来源（导入期换源命中的平台/id）直试 → ② 原平台（`resolveTrackSource` 内）→
 * ③ 换源撞库（同一实现）。全失败抛 `ImportError('no_source')`（附尝试摘要，不静默）。
 */
export async function resolvePlaybackUrl(
  input: PlaybackSourceInput,
  client: MetingClient
): Promise<ResolvedPlaybackUrl> {
  const attempts: string[] = [];

  const storedProvider = input.sourceProvider ?? null;
  const storedId = input.sourceId ?? null;
  if (storedProvider && storedId) {
    try {
      const result = await client.url(storedId, storedProvider);
      if (result.url) {
        return { url: result.url, resolvedFrom: storedProvider };
      }
      attempts.push(`${PLATFORM_LABELS[storedProvider]}（已存来源）：直链为空`);
    } catch (error) {
      attempts.push(`${PLATFORM_LABELS[storedProvider]}（已存来源）：${messageOf(error)}`);
    }
  }

  const track: RemoteTrack = {
    platform: input.provider,
    id: input.externalId,
    title: input.title,
    artists: input.artists,
    // 原平台直试时沿用导入期使用的 url_id（未换源时它就是平台曲目 id）。
    urlId: storedProvider === input.provider && storedId ? storedId : undefined,
    playable: input.playable
  };

  try {
    const resolved = await resolveTrackSource(track, client);
    return { url: resolved.url, resolvedFrom: resolved.resolvedFrom };
  } catch (error) {
    if (error instanceof ImportError) {
      const summary = attempts.length > 0 ? `${attempts.join('；')}；${error.message}` : error.message;
      throw new ImportError('no_source', `无法解析播放直链（${summary}）`);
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
