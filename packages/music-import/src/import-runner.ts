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
  TrackResult
} from './types.js';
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

/**
 * 解析单曲可下载直链（含换源）。
 * 命中返回 `{url, resolvedFrom, sourceId, lyricId}`；全失败抛 `ImportError('no_source')`。
 */
export async function resolveTrackSource(track: RemoteTrack, client: MetingClient): Promise<ResolvedTrackSource> {
  const attempts: string[] = [];

  if (track.playable) {
    const sourceId = track.urlId ?? track.id;
    try {
      const result = await client.url(sourceId, track.platform);
      if (result.url) {
        return {
          url: result.url,
          resolvedFrom: track.platform,
          sourceId,
          lyricId: track.lyricId ?? track.id
        };
      }
      attempts.push(`${PLATFORM_LABELS[track.platform]}：直链为空`);
    } catch (error) {
      attempts.push(`${PLATFORM_LABELS[track.platform]}：${messageOf(error)}`);
    }
  } else {
    const reason = track.unplayableReason ? `（${track.unplayableReason}）` : '';
    attempts.push(`${PLATFORM_LABELS[track.platform]}：平台标记不可取源${reason}`);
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
            lyricId: candidate.lyricId ?? candidate.id
          };
        }
      } catch {
        // 该候选取源失败 → 继续尝试后续候选/平台
      }
    }

    attempts.push(`${PLATFORM_LABELS[platform]}：${matched ? '命中但无可下载直链' : '未命中'}`);
  }

  throw new ImportError('no_source', `无法获取可下载音源（已尝试：${attempts.join('；')}）`);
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
    source = await resolveTrackSource(track, deps.meting);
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
