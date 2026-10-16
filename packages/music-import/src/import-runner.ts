import fs from 'node:fs/promises';
import path from 'node:path';
import { downloadFile, mapWithConcurrency, resolveAudioExtension } from './downloader.js';
import { mergeTranslation } from './lyrics.js';
import { isTrackMatch } from './match.js';
import { planImport, type PlanEntry } from './planner.js';
import { ImportError, PLATFORM_LABELS, SOURCE_FAILOVER_ORDER } from './types.js';
import type {
  ImportPlatformId,
  ImportProgress,
  RemotePlaylist,
  RemoteTrack,
  ResolvedTrackSource,
  SessionSourceProvider,
  SourceFailureReason,
  TrackResult
} from './types.js';
import type { GdstudioClient } from './providers/gdstudio.js';
import type { LrclibClient } from './providers/lrclib.js';
import type { MetingClient } from './providers/meting.js';

/**
 * 导入编排（design.md §4 / §5 / §6）：取源 → 换源 → 歌词 → 下载 → 落盘。
 *
 * - 取源：主平台 `url()` 成功即返回；否则按 `SOURCE_FAILOVER_ORDER`（排除原平台）
 *   以「标题 + 艺人」撞库（归一化匹配）取源；全失败抛 `no_source`（附尝试摘要，不静默）。
 * - 歌词链：原平台 → 换源命中平台 → LRCLIB；全失败 = `no_lyrics`，该曲失败且**不落盘**。
 * - 逐曲结果进 `results`（按完成序）；任务级失败才置 `state:'failed'`。
 * - 下载并发 2；取消（AbortSignal）时停止调度、中止在飞、清理 `.part`。
 */

export const IMPORT_DOWNLOAD_CONCURRENCY = 2;

export interface ImportRunnerDeps {
  meting: MetingClient;
  /**
   * gdstudio 解析通道（ADR-0043 决策 2）。**可选**：不注入时 `resolveTrackSource` 退化为
   * 「原平台 + 换源」两段（等价于 ADR-0043 之前的行为）。
   */
  gdstudio?: GdstudioClient;
  /** 账号登录态取源段（ADR-0045）；缺省 = 不启用。 */
  session?: SessionSourceProvider;
  lrclib?: LrclibClient;
  audioRoot: string;
  lyricsRoot: string;
  fetch?: typeof fetch;
  now?: () => number;
}

export interface RunImportOptions {
  onProgress?: (progress: ImportProgress) => void;
  signal?: AbortSignal;
}

function messageOf(error: unknown): string {
  return error instanceof ImportError ? error.message : error instanceof Error ? error.message : String(error);
}

/** 解析单曲可下载直链所需的最小依赖面（落盘与在线导入共用，故从 `ImportRunnerDeps` 拆出）。 */
export interface SourceResolutionDeps {
  meting: MetingClient;
  gdstudio?: GdstudioClient;
  /**
   * 账号登录态取源段（ADR-0045；Trellis `10-16-netease-account-login`）。
   * 缺省 = 不启用（行为与今天逐字一致）；有会话时插在**所有既有段之前**。
   */
  session?: SessionSourceProvider;
}

/**
 * 解析单曲可下载直链（含解析通道降级 + 换源）。
 * 命中返回 `{url, resolvedFrom, sourceId, lyricId, channel}`；全失败抛 `ImportError('no_source')`，
 * 其上带 `failure` 字段标明**失败类别**（ADR-0043 决策 5）。
 *
 * 三段顺序（顺序本身是决策，见 ADR-0043 决策 2）：
 * 1. **原平台直试**（`playable` 时）—— 命中即返回，通道 `platform`。
 * 2. **gdstudio 通道**（仅原平台不可播且为 netease）—— 同平台换接口，用已有 `external_id`，
 *    **不需搜索与匹配**。放在换源之前，因为它对 `fee=1` 曲实测是唯一能拿到完整音源的路。
 * 3. **换源撞库**（`SOURCE_FAILOVER_ORDER`，已摘除 dead 的 tencent）—— 跨平台找同一首歌。
 *
 * ⚠️ 试听片段**不算**取源成功。原平台直链若为 30 秒试听（实测 `fee=1` 恒定 481,115 字节），
 * 本函数**不校验时长**（导入期无可靠时长信号），而是靠 `playable=false` 的门禁绕开该分支——
 * 详见 ADR-0043 决策 1。
 */
export async function resolveTrackSource(
  track: RemoteTrack,
  client: MetingClient,
  deps?: SourceResolutionDeps
): Promise<ResolvedTrackSource> {
  const gdstudio = deps?.gdstudio;
  const attempts: string[] = [];
  /** 累计的失败类别（用于汇总 `failure.reason`）。 */
  const failureKinds = new Set<SourceFailureReason>();

  // 第 0 段：账号登录态（ADR-0045；仅 netease）。
  // ⚠️ 顺序是决策（用户需求「优先使用登录态解析播放地址」）：排在「原平台直试」之前；
  // 完整性判定由 provider 实现（试听片段不算成功，见 session-source.ts）。
  if (deps?.session && track.platform === 'netease') {
    try {
      const attempt = await deps.session.tryResolveFullSource(track);
      if (attempt?.ok && attempt.url) {
        const sourceId = track.urlId ?? track.id;
        return {
          url: attempt.url,
          resolvedFrom: track.platform,
          sourceId,
          lyricId: track.lyricId ?? track.id,
          channel: 'netease-session'
        };
      }
      if (attempt) {
        attempts.push(attempt.detail ?? '账号登录态：未取到完整音源');
        // 根因归类（ADR-0043 决策 5.1）：平台未向该账号提供完整音源 ⇒ `platform_marked`。
        // 登录失效 / 网络失败 / 信号缺失是本段自身的问题，交给后续段决定最终归类。
        if (attempt.failure === 'no_entitlement' || attempt.failure === 'no_copyright') {
          failureKinds.add('platform_marked');
        }
      }
    } catch (error) {
      // 段内防御：注入实现不应抛错，但抛了也不许炸整链（显式记录，ADR-0011）。
      attempts.push(`账号登录态：${messageOf(error)}`);
    }
  }

  if (track.playable) {
    const sourceId = track.urlId ?? track.id;
    try {
      const result = await client.url(sourceId, track.platform);
      if (result.url) {
        return {
          url: result.url,
          resolvedFrom: track.platform,
          sourceId,
          lyricId: track.lyricId ?? track.id,
          channel: 'platform'
        };
      }
      attempts.push(`${PLATFORM_LABELS[track.platform]}：直链为空`);
      failureKinds.add('no_url');
    } catch (error) {
      attempts.push(`${PLATFORM_LABELS[track.platform]}：${messageOf(error)}`);
      failureKinds.add('no_url');
    }
  } else {
    const reason = track.unplayableReason ? `（${track.unplayableReason}）` : '';
    attempts.push(`${PLATFORM_LABELS[track.platform]}：平台标记不可取源${reason}`);
    failureKinds.add('platform_marked');
  }

  // 第 2 段：gdstudio（同平台换通道）。只覆盖 netease，其他平台走换源。
  if (gdstudio && track.platform === 'netease') {
    const sourceId = track.urlId ?? track.id;
    try {
      const result = await gdstudio.url(sourceId);
      if (result.url) {
        return {
          url: result.url,
          resolvedFrom: track.platform,
          sourceId,
          lyricId: track.lyricId ?? track.id,
          channel: 'gdstudio'
        };
      }
      // ⚠️ 空 url 有两种含义，必须分开记（2026-10-07）：带 `emptyRetries` = 已重试耗尽仍空
      // ⇒ 该 id 在本通道确实取不到；不带 = 首次即空（客户端不会这样返回，但留分支防退化）。
      // 混记成一句「直链为空」会让「换通道也救不了」这个结论看起来像偶发。
      attempts.push(
        result.emptyRetries ? `GD音乐台：尝试 ${result.emptyRetries} 次均无直链（该通道无此曲）` : 'GD音乐台：直链为空'
      );
      failureKinds.add('no_url');
    } catch (error) {
      // 通道故障必须显式记入尝试摘要 —— 不得静默（ADR-0011 / ADR-0043 决策 2.2）。
      attempts.push(`GD音乐台：${messageOf(error)}`);
      failureKinds.add('no_url');
    }
  }

  const keyword = [track.title, ...track.artists].filter(Boolean).join(' ');
  const artistText = track.artists.join('/');

  for (const platform of SOURCE_FAILOVER_ORDER) {
    if (platform === track.platform) continue;

    let candidates: RemoteTrack[];
    try {
      candidates = await client.search(keyword, platform);
    } catch (error) {
      attempts.push(`${PLATFORM_LABELS[platform]}：${messageOf(error)}`);
      failureKinds.add('no_match');
      continue;
    }

    let matched = false;
    for (const candidate of candidates) {
      if (!isTrackMatch(track.title, artistText, candidate.title, candidate.artists.join('/'))) {
        continue;
      }
      matched = true;

      const sourceId = candidate.urlId ?? candidate.id;
      try {
        const result = await client.url(sourceId, platform);
        if (result.url) {
          return {
            url: result.url,
            resolvedFrom: platform,
            sourceId,
            lyricId: candidate.lyricId ?? candidate.id,
            channel: 'platform'
          };
        }
      } catch {
        // 该候选取源失败 → 继续尝试后续候选/平台
      }
    }

    attempts.push(`${PLATFORM_LABELS[platform]}：${matched ? '命中但无可下载直链' : '未命中'}`);
    failureKinds.add(matched ? 'no_url' : 'no_match');
  }

  // 失败归类：`platform_marked` 优先（**根因**），其次 `no_match`（连曲都没找到），
  // 最后 `no_url`（找到了但拿不到直链）。
  //
  // ⚠️ `platform_marked` 必须**优先**而不是垫底（实机验证抓到的设计缺陷）：换源段对每个平台
  // 无条件记 `no_match`/`no_url`，若把它排最后，`platform_marked` 永远被覆盖 → 恒为 0 的死计数，
  // 而它恰是 ADR-0043 新增 gdstudio 通道最该被看见的那一类。
  //
  // 语义上它是**根因**：平台把曲标成 VIP/付费 ⇒ 原平台只给试听片段，换源失败是**后果**而非
  // 另一类原因。补救手段也不同（要登录态 / 更多通道，而非修匹配）。
  const reason: SourceFailureReason = failureKinds.has('platform_marked')
    ? 'platform_marked'
    : failureKinds.has('no_match')
      ? 'no_match'
      : 'no_url';
  const detail = attempts.join('；');
  throw new ImportError('no_source', `无法获取可下载音源（已尝试：${detail}）`, {
    failure: { reason, detail }
  });
}

async function tryPlatformLyric(client: MetingClient, platform: ImportPlatformId, id: string): Promise<string | null> {
  try {
    const payload = await client.lyric(id, platform);
    if (payload.lyric && payload.lyric.trim()) {
      return mergeTranslation(payload.lyric, payload.tlyric ?? '');
    }
  } catch {
    // 该平台歌词失败 → 回落下一环
  }
  return null;
}

/** 歌词链所需依赖的最小面（在线导入无音频/歌词根，故与 `ImportRunnerDeps` 分开）。 */
export interface LyricChainDeps {
  meting: MetingClient;
  lrclib?: LrclibClient;
}

/**
 * 歌词链：原平台 → 换源命中平台 → LRCLIB；全失败抛 `no_lyrics`。
 *
 * `source` 可为 `null`（在线导入的 best-effort 路径：取源失败时仍尽力抓原平台歌词与 LRCLIB，
 * 只是没有「换源命中平台歌词」这一环）——落盘导入永远传非空 source，行为逐字不变。
 */
export async function resolveLyricsForTrack(
  track: RemoteTrack,
  source: ResolvedTrackSource | null,
  deps: LyricChainDeps
): Promise<string> {
  const attempts: string[] = [];

  const original = await tryPlatformLyric(deps.meting, track.platform, track.lyricId ?? track.id);
  if (original) return original;
  attempts.push(PLATFORM_LABELS[track.platform]);

  if (source && source.resolvedFrom !== track.platform) {
    const swapped = await tryPlatformLyric(deps.meting, source.resolvedFrom, source.lyricId);
    if (swapped) return swapped;
    attempts.push(PLATFORM_LABELS[source.resolvedFrom]);
  }

  if (deps.lrclib) {
    try {
      const lrc = await deps.lrclib.findLyrics({
        title: track.title,
        artists: track.artists,
        durationMs: track.durationMs
      });
      if (lrc && lrc.trim()) return lrc;
    } catch {
      // LRCLIB 传输失败 → 视为本环未命中
    }
    attempts.push('LRCLIB');
  }

  throw new ImportError('no_lyrics', `未找到可用歌词（已尝试：${attempts.join('、')}）`);
}

function failedResult(track: RemoteTrack, error: unknown, resolvedFrom?: ImportPlatformId): TrackResult {
  return {
    track,
    outcome: 'failed',
    resolvedFrom,
    reason: messageOf(error)
  };
}

async function processEntry(entry: PlanEntry, deps: ImportRunnerDeps, options: RunImportOptions): Promise<TrackResult> {
  const track = entry.track;

  if (entry.action === 'skip') {
    return { track, outcome: 'skipped' };
  }

  let source: ResolvedTrackSource;
  try {
    // 登录态段随 deps 注入（ADR-0045）；缺省 = 与今天逐字一致。
    source = await resolveTrackSource(track, deps.meting, { meting: deps.meting, session: deps.session });
  } catch (error) {
    return failedResult(track, error);
  }

  let lyricsText: string;
  try {
    lyricsText = await resolveLyricsForTrack(track, source, deps);
  } catch (error) {
    return failedResult(track, error, source.resolvedFrom);
  }

  const ext = resolveAudioExtension(source.url);
  const audioPath = `${entry.audioTargetBase}${ext}`;

  try {
    await downloadFile({ url: source.url, targetPath: audioPath }, { fetch: deps.fetch, signal: options.signal });
    await fs.mkdir(path.dirname(entry.lyricsTarget), { recursive: true });
    await fs.writeFile(entry.lyricsTarget, lyricsText, 'utf8');
  } catch (error) {
    if (error instanceof ImportError && error.code === 'cancelled') throw error;
    return failedResult(track, error, source.resolvedFrom);
  }

  return {
    track,
    outcome: 'imported',
    resolvedFrom: source.resolvedFrom,
    targetPath: audioPath
  };
}

/** 运行整张歌单导入，返回最终 `ImportProgress`。 */
export async function runImport(
  deps: ImportRunnerDeps,
  playlist: RemotePlaylist,
  options: RunImportOptions = {}
): Promise<ImportProgress> {
  const now = deps.now ?? Date.now;
  const entries = planImport(playlist, deps.audioRoot, deps.lyricsRoot);

  const progress: ImportProgress = {
    state: 'running',
    playlist: {
      platform: playlist.platform,
      id: playlist.id,
      name: playlist.name,
      trackCount: playlist.tracks.length
    },
    total: entries.length,
    completed: 0,
    succeeded: 0,
    skipped: 0,
    failed: 0,
    results: [],
    startedAt: now(),
    finishedAt: 0
  };

  const emit = (): void => {
    options.onProgress?.(progress);
  };
  emit();

  const record = (result: TrackResult): void => {
    progress.results.push(result);
    progress.completed += 1;
    if (result.outcome === 'imported') progress.succeeded += 1;
    else if (result.outcome === 'skipped') progress.skipped += 1;
    else progress.failed += 1;
  };

  await mapWithConcurrency(entries, IMPORT_DOWNLOAD_CONCURRENCY, async (entry) => {
    if (options.signal?.aborted) return;

    progress.currentTitle = `${entry.track.artists.join('、') || 'Unknown'} - ${entry.track.title}`;
    emit();

    try {
      const result = await processEntry(entry, deps, options);
      record(result);
      emit();
    } catch (error) {
      if (error instanceof ImportError && error.code === 'cancelled') return;
      throw error;
    }
  });

  progress.state = options.signal?.aborted ? 'cancelled' : 'done';
  progress.finishedAt = now();
  emit();

  return progress;
}
