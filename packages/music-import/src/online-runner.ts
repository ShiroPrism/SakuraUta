/**
 * 在线导入编排（ADR-0042）：仅保存在线模式的逐曲解析。
 *
 * 与落盘导入（`import-runner.ts`）的关键差异：
 * - **取源 best-effort**：失败不使该曲失败 —— 歌词仍尽力抓取、曲目仍进目录（标注不可在线播放）；
 * - **不下载、不落盘**：产物是逐曲 `OnlineTrackResult`（歌词 LRC 文本 + 取源来源 + 状态）；
 *   落库由调用方（desktop worker）经 `onTrack` 回调完成（本包零 DB 依赖，Node 可单测）；
 * - **播放直链不进结果**：`resolveTrackSource` 返回的临时 `url` 在此即弃（运行时重解析）。
 *
 * 逐曲**串行**：单曲内部已是多段网络往返（取源最多3 段 + 歌词最多 3 段），串行下并发收益
 * 远小于请求链本身的延迟（ADR-0043 决策 4：已移除 Meting 的 250ms 串行节流，该节流实测
 * 是网络耗时的 5 倍且平台不限流；`tencent` 死端点已从换源顺序摘除）。
 * 取消（`signal`）在每曲开始前检查 —— 已产出的曲目不受影响（worker 侧已逐曲落库）。
 */

import { buildRemoteSongId } from '@okashi/core';
import { resolveLyricsForTrack, resolveTrackSource } from './import-runner.js';
import { ImportError } from './types.js';
import type { GdstudioClient } from './providers/gdstudio.js';
import type { LrclibClient } from './providers/lrclib.js';
import type { MetingClient } from './providers/meting.js';
import type {
  OnlineImportProgress,
  OnlineTrackResult,
  RemotePlaylist,
  RemoteTrack,
  ResolvedTrackSource,
  SessionSourceProvider,
  SourceFailure
} from './types.js';

export interface OnlineRunnerDeps {
  meting: MetingClient;
  /** gdstudio 解析通道（ADR-0043 决策 2）。可选；不注入则不启用该通道。 */
  gdstudio?: GdstudioClient;
  /** 账号登录态取源段（ADR-0045）；缺省 = 不启用。 */
  session?: SessionSourceProvider;
  lrclib?: LrclibClient;
  now?: () => number;
}

export interface RunOnlineImportOptions {
  /** 逐曲落库回调（worker 注入）。抛错 = 任务级失败（写库是核心产物，不允许静默跳过）。 */
  onTrack?: (result: OnlineTrackResult) => Promise<void> | void;
  onProgress?: (progress: OnlineImportProgress) => void;
  signal?: AbortSignal;
  /**
   * 已有歌词（songId → LRC 文本；同步模式由主进程从 `remote_tracks` 读出后经 workerData 注入）。
   * 命中即**复用、不重抓**（Q11：同步歌词只补缺不覆盖）；取源/元数据照常刷新。
   */
  knownLyrics?: Map<string, string>;
}

/** LRC 时间戳行（`[mm:ss.xx]` / `[m:ss.x]`）：判「有/无时间轴」的窄判定，与解析器同族。 */
const LRC_TIMESTAMP_PATTERN = /\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/;

export function hasTimelineLrc(text: string): boolean {
  return text.split(/\r\n|\n|\r/).some((line) => LRC_TIMESTAMP_PATTERN.test(line));
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function processTrack(
  track: RemoteTrack,
  deps: OnlineRunnerDeps,
  knownLyrics?: Map<string, string>
): Promise<OnlineTrackResult> {
  const reasons: string[] = [];

  // 1) 取源（best-effort；url 即弃，不持久化）。
  let source: ResolvedTrackSource | undefined;
  let sourceFailure: SourceFailure | undefined;
  try {
    source = await resolveTrackSource(track, deps.meting, deps);
  } catch (error) {
    // 取源失败的归类随error 上抛（ADR-0043 决策 5）；无归类时按`no_url` 兜底
    // —— 归类缺失只发生在非 `no_source` 的意外错误（如网络中断）。
    sourceFailure =
      error instanceof ImportError && error.failure ? error.failure : { reason: 'no_url', detail: messageOf(error) };
    reasons.push(`取源：${messageOf(error)}`);
  }

  const sourceField = source
    ? {
        resolvedFrom: source.resolvedFrom,
        sourceId: source.sourceId,
        lyricId: source.lyricId,
        channel: source.channel ?? 'platform'
      }
    : undefined;

  // 2) 歌词：同步模式命中已有歌词即复用（只补缺不覆盖）；否则走完整歌词链。
  const known = knownLyrics?.get(buildRemoteSongId(track.platform, track.id));
  if (known && known.trim().length > 0) {
    return {
      track,
      source: sourceField,
      sourceFailure,
      lyricLrc: known,
      lyricState: 'ok',
      reason: reasons.length > 0 ? reasons.join('；') : undefined
    };
  }

  let lyricLrc: string | undefined;
  let lyricState: OnlineTrackResult['lyricState'] = 'missing';
  try {
    const lrc = await resolveLyricsForTrack(track, source ?? null, deps);
    if (hasTimelineLrc(lrc)) {
      lyricLrc = lrc;
      lyricState = 'ok';
    } else {
      lyricState = 'untimed';
      reasons.push('歌词无时间轴，未收（现有歌词模型的承载形态是带时间戳的 LRC）');
    }
  } catch (error) {
    reasons.push(`歌词：${messageOf(error)}`);
  }

  return {
    track,
    source: sourceField,
    sourceFailure,
    lyricLrc,
    lyricState,
    reason: reasons.length > 0 ? reasons.join('；') : undefined
  };
}

/**
 * 运行一次在线导入；返回最终进度。任务级失败（歌单拉取 / 落库回调抛错）以 `state:'failed'` 收敛，
 * 逐曲降级只进 `results`（ADR-0011：失败显式，不吞）。
 */
export async function runOnlineImport(
  deps: OnlineRunnerDeps,
  playlist: RemotePlaylist,
  options: RunOnlineImportOptions = {}
): Promise<OnlineImportProgress> {
  const now = deps.now ?? Date.now;
  const progress: OnlineImportProgress = {
    state: 'running',
    playlist: {
      platform: playlist.platform,
      id: playlist.id,
      name: playlist.name,
      trackCount: playlist.tracks.length
    },
    total: playlist.tracks.length,
    completed: 0,
    lyricOk: 0,
    lyricMissing: 0,
    sourceFailed: 0,
    sourceFailedByReason: { platform_marked: 0, no_match: 0, no_url: 0 },
    results: [],
    startedAt: now(),
    finishedAt: 0,
    timingsMs: { network: 0, db: 0 }
  };

  const emit = (): void => {
    options.onProgress?.(progress);
  };
  emit();

  try {
    for (const track of playlist.tracks) {
      if (options.signal?.aborted) {
        break;
      }

      progress.currentTitle = `${track.artists.join('、') || 'Unknown'} - ${track.title}`;
      emit();

      let result: OnlineTrackResult;
      const networkStartedAt = now();
      try {
        result = await processTrack(track, deps, options.knownLyrics);
      } catch (error) {
        // 逐曲边界防御：单曲意外失败不使整单失败（外部接口腐烂是常态，ADR-0011 显式记录）。
        result = {
          track,
          lyricState: 'missing',
          reason: `曲目处理失败：${messageOf(error)}`
        };
      }
      progress.timingsMs.network += now() - networkStartedAt;

      progress.results.push(result);
      progress.completed += 1;
      if (result.lyricState === 'ok') {
        progress.lyricOk += 1;
      } else {
        progress.lyricMissing += 1;
      }
      if (!result.source) {
        progress.sourceFailed += 1;
        const kind = result.sourceFailure?.reason ?? 'no_url';
        progress.sourceFailedByReason[kind] += 1;
      }

      const dbStartedAt = now();
      await options.onTrack?.(result);
      progress.timingsMs.db += now() - dbStartedAt;
      emit();
    }

    progress.state = options.signal?.aborted ? 'cancelled' : 'done';
  } catch (error) {
    if (error instanceof ImportError && error.code === 'cancelled') {
      progress.state = 'cancelled';
    } else {
      progress.state = 'failed';
      progress.error = messageOf(error);
    }
  }

  progress.finishedAt = now();
  emit();
  return progress;
}
