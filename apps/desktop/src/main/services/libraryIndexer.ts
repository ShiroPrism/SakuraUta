import path from 'node:path';
import { watch, type FSWatcher } from 'node:fs';
import { access } from 'node:fs/promises';

import type { IndexRunSummary, LibraryChangeCheckResult, WebDavScanConnection } from '@okashi/indexer';
import type { WebDavRootUpdateInput } from '@shared/types/webdav.js';

import { clearPathCaches } from './fileResolver.js';
import { closeIndexReadDbs } from './indexDb.js';
import {
  cancelCurrentIndexTask,
  startIndexTask,
  type IndexTaskHandle,
  type IndexTaskProgress
} from './indexTaskRunner.js';
import { emitLibraryUpdated, hasBackfillChange, hasEnrichChange, hasIndexContentChange } from './libraryEvents.js';
import {
  commitTokenizerDictionaryEffective,
  findWorkspaceRoot,
  getWorkspacePaths,
  hasPendingDictionaryRebuild,
  resolveDesiredJaDictKind,
  resolveDesiredZhDictKind,
  saveSettingsJson,
  setRuntimeLibraryPaths
} from './workspaceConfig.js';
import { initializeServices } from './searchRuntime.js';
import * as webDavConnectionService from './webDavConnectionService.js';

export interface IndexSummaryState {
  scannedSongs: number;
  indexedSongs: number;
  skippedSongs: number;
  removedSongs: number;
  failedSongs: number;
  durationMs: number;
}

export type LibraryApplyMode = 'index' | 'deferred-rebuild';
export type IndexDeferredReason = '' | 'dictionary-rebuild-required';

export interface LibraryApplyResult {
  mode: LibraryApplyMode;
  deferredReason?: 'dictionary-rebuild-required';
}

export interface RebuildProgressState {
  totalSongs: number;
  processedSongs: number;
  failedSongs: number;
  currentSongId: string;
  message: string;
  phase?: 'preparing' | 'indexing' | 'done' | 'failed' | 'cancelled';
  completed: boolean;
  startedAt: number;
  finishedAt: number;
}

let rebuildInProgress = false;
let startupCheckInProgress = false;
let startupCheckInFlight: Promise<void> | null = null;
let autoIndexInProgress = false;
let autoIndexPending = false;
let autoIndexDebounceTimer: NodeJS.Timeout | null = null;
let watcherReady = false;
let watcherError = '';
let watchedPaths: string[] = [];
let lastLibraryChangeAt = 0;
let lastIndexStartedAt = 0;
let lastIndexFinishedAt = 0;
let lastIndexSummary: IndexSummaryState | null = null;
let lastIndexError = '';
let indexDeferredReason: IndexDeferredReason = '';

/** 收尾后台链（reproject 收敛 → [backfill] → enrich）的运行状态：观测面，进 `/api/settings` 快照。 */
export interface BackgroundPhaseState {
  active: boolean;
  /** 当前步（链不在跑时为 null）。 */
  step: 'reproject' | 'backfill' | 'enrich' | null;
  startedAt: number;
  stepStartedAt: number;
  /** 后台富化进度（当前仅 enrich 步填报唯一行文本计数）。 */
  processed: number;
  total: number;
  /** 最近一次非取消失败（`step：原因`）；新一轮链开始时清空。'' = 无错误。 */
  lastError: string;
  lastFinishedAt: number;
}

const backgroundPhaseState: BackgroundPhaseState = {
  active: false,
  step: null,
  startedAt: 0,
  stepStartedAt: 0,
  processed: 0,
  total: 0,
  lastError: '',
  lastFinishedAt: 0
};

const AUTO_INDEX_DEBOUNCE_MS = 2000;
/** 重建的兜底看护：超时即取消 worker（旧实现是 2h 超时 + `child.kill()`，Windows 下杀不掉孙进程）。 */
const REBUILD_SAFETY_TIMEOUT_MS = 2 * 60 * 60 * 1000;
/** 触发自动索引的文件扩展名：歌词/音频 + 视频/字幕（ADR-0027 §4）。 */
const WATCHED_FILE_EXTENSIONS = new Set([
  '.lrc',
  '.suta',
  '.mp3',
  '.flac',
  '.wav',
  '.m4a',
  '.ogg',
  '.aac',
  '.opus',
  '.mkv',
  '.mp4',
  '.ass',
  '.srt',
  '.vtt'
]);
const libraryWatchers: FSWatcher[] = [];
const rebuildProgress: RebuildProgressState = {
  totalSongs: 0,
  processedSongs: 0,
  failedSongs: 0,
  currentSongId: '',
  message: '',
  phase: 'done',
  completed: true,
  startedAt: 0,
  finishedAt: 0
};
const indexProgress: RebuildProgressState = {
  totalSongs: 0,
  processedSongs: 0,
  failedSongs: 0,
  currentSongId: '',
  message: '',
  phase: 'done',
  completed: true,
  startedAt: 0,
  finishedAt: 0
};

function shouldWatchFileChange(fileName: string | Buffer | null): boolean {
  if (!fileName) {
    return true;
  }

  const normalized = fileName.toString().trim();
  if (!normalized) {
    return true;
  }

  const ext = path.extname(normalized).toLowerCase();
  if (!ext) {
    return true;
  }

  return WATCHED_FILE_EXTENSIONS.has(ext);
}

function clearAutoIndexDebounceTimer(): void {
  if (!autoIndexDebounceTimer) {
    return;
  }

  clearTimeout(autoIndexDebounceTimer);
  autoIndexDebounceTimer = null;
}

export function stopLibraryWatchers(): void {
  clearAutoIndexDebounceTimer();
  while (libraryWatchers.length > 0) {
    const watcher = libraryWatchers.pop();
    watcher?.close();
  }
  watchedPaths = [];
  watcherReady = false;
}

/**
 * 视频目录的取数口（ADR-0027 §4）。
 *
 * 调用方（HTTP 接线层 `main/server/apiServer.ts`）显式传值时以它为准；未传时回落到
 * `settings.json` / 运行时路径 —— 这样重建、增量索引与文件监听都会按用户配好的
 * 视频目录工作，而不依赖接线层是否已经把 `videoDirs` 透传进来。
 */
async function resolveVideoDirs(videoDirs?: string[]): Promise<string[]> {
  if (videoDirs) {
    return videoDirs;
  }
  return (await getWorkspacePaths()).videoDirs;
}

async function resolveSubtitleDirs(subtitleDirs?: string[]): Promise<string[]> {
  if (subtitleDirs) {
    return subtitleDirs;
  }
  return (await getWorkspacePaths()).subtitleDirs;
}

/** 并发上限来自 env（ADR-0016）：未设置/非法时交给 indexer 的串行默认值（1）。 */
function readConcurrencyFromEnv(): { scanConcurrency?: number; processConcurrency?: number } {
  const scan = Number(process.env.OKASHI_SCAN_CONCURRENCY);
  const processLimit = Number(process.env.OKASHI_PROCESS_CONCURRENCY);
  return {
    scanConcurrency: Number.isFinite(scan) && scan > 0 ? scan : undefined,
    processConcurrency: Number.isFinite(processLimit) && processLimit > 0 ? processLimit : undefined
  };
}

function readPositiveEnvNumber(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/**
 * 索引族任务的公共入参（ADR-0038 决策 1/5）。
 *
 * dbPath 与查询侧同源（`workspaceConfig.getWorkspacePaths`）：旧链路里 CLI 子进程
 * 自己解析一遍（只认 env + 默认值），主进程再解析一遍，两份真相靠手抄 env 对齐。
 * 词典一律取**期望值**：重建的目的就是把用户选中的词典建成生效值（ADR-0020）。
 */
async function buildIndexTaskRequest(dirs: {
  audioDirs: string[];
  lyricsDirs: string[];
  videoDirs: string[];
  subtitleDirs: string[];
}): Promise<{
  dbPath: string;
  audioDirs: string[];
  lyricsDirs: string[];
  videoDirs: string[];
  subtitleDirs: string[];
  webdavConnections: WebDavScanConnection[];
  jaDictKind: string;
  zhDictKind: string;
  commitEverySongs: number;
  scanConcurrency?: number;
  processConcurrency?: number;
  enrichChunkSize: number;
  backfillChunkSize: number;
}> {
  const { dbPath } = await getWorkspacePaths();
  return {
    dbPath,
    audioDirs: dirs.audioDirs,
    lyricsDirs: dirs.lyricsDirs,
    videoDirs: dirs.videoDirs,
    subtitleDirs: dirs.subtitleDirs,
    webdavConnections: await webDavConnectionService.getConnectionsForIndex(),
    jaDictKind: await resolveDesiredJaDictKind(),
    zhDictKind: await resolveDesiredZhDictKind(),
    commitEverySongs: readPositiveEnvNumber('OKASHI_COMMIT_EVERY_SONGS', 50),
    ...readConcurrencyFromEnv(),
    enrichChunkSize: readPositiveEnvNumber('OKASHI_ENRICH_CHUNK_SIZE', 250),
    backfillChunkSize: 25
  };
}

function applyIndexProgress(progress: IndexTaskProgress): void {
  if (typeof progress.total === 'number') {
    indexProgress.totalSongs = progress.total;
  }
  if (typeof progress.processed === 'number') {
    indexProgress.processedSongs = progress.processed;
  }
  if (typeof progress.failed === 'number') {
    indexProgress.failedSongs = progress.failed;
  }
  if (typeof progress.currentSongId === 'string') {
    indexProgress.currentSongId = progress.currentSongId;
  }
  if (typeof progress.message === 'string') {
    indexProgress.message = progress.message;
  }
  if (typeof progress.completed === 'boolean') {
    indexProgress.completed = progress.completed;
    if (progress.completed) {
      indexProgress.phase = 'done';
    } else if (
      typeof progress.total === 'number' &&
      (progress.total > 0 || (typeof progress.processed === 'number' && progress.message !== '正在扫描媒体目录...'))
    ) {
      indexProgress.phase = 'indexing';
    }
  }
}

async function runIncrementalIndexWithPaths(
  audioDirs: string[],
  lyricsDirs: string[],
  videoDirs?: string[],
  subtitleDirs?: string[]
): Promise<IndexSummaryState> {
  const startedAt = Date.now();
  const resolvedVideoDirs = await resolveVideoDirs(videoDirs);
  const resolvedSubtitleDirs = await resolveSubtitleDirs(subtitleDirs);
  const task = await startIndexTask({
    ...(await buildIndexTaskRequest({
      audioDirs,
      lyricsDirs,
      videoDirs: resolvedVideoDirs,
      subtitleDirs: resolvedSubtitleDirs
    })),
    mode: 'index',
    onProgress: applyIndexProgress
  });

  const result = await task.done;
  if (!result.ok) {
    throw new Error(result.cancelled ? '增量索引已取消' : (result.error ?? '增量索引失败'));
  }

  const summary = (result.summary ?? {}) as Partial<IndexRunSummary>;
  return {
    scannedSongs: Number(summary.scannedSongs ?? 0),
    indexedSongs: Number(summary.indexedSongs ?? 0),
    skippedSongs: Number(summary.skippedSongs ?? 0),
    removedSongs: Number(summary.removedSongs ?? 0),
    failedSongs: Number(summary.failedSongs ?? 0),
    durationMs: Date.now() - startedAt
  };
}

async function triggerAutoIndexNow(): Promise<void> {
  if (autoIndexInProgress || rebuildInProgress || !autoIndexPending) {
    return;
  }

  // 词典待生效时不得用 desired 词典写新 token（查询侧仍按 effective 工作，ADR-0020 / ADR-0068）。
  // 守卫必须在 autoIndexInProgress 置位之前：deferred 不是一次失败的索引。
  if (await hasPendingDictionaryRebuild()) {
    autoIndexPending = true;
    indexDeferredReason = 'dictionary-rebuild-required';
    return;
  }

  indexDeferredReason = '';
  autoIndexPending = false;
  autoIndexInProgress = true;
  lastIndexStartedAt = Date.now();
  lastIndexError = '';
  indexProgress.totalSongs = 0;
  indexProgress.processedSongs = 0;
  indexProgress.failedSongs = 0;
  indexProgress.currentSongId = '';
  indexProgress.message = '正在扫描媒体目录...';
  indexProgress.phase = 'preparing';
  indexProgress.completed = false;
  indexProgress.startedAt = lastIndexStartedAt;
  indexProgress.finishedAt = 0;

  let backgroundDirs: BackgroundPhaseDirs | null = null;
  try {
    const { audioDirs, lyricsDirs, videoDirs, subtitleDirs } = await getWorkspacePaths();
    const summary = await runIncrementalIndexWithPaths(audioDirs, lyricsDirs, videoDirs, subtitleDirs);
    // Clear cached paths — incremental index may have added/removed/changed songs.
    clearPathCaches();
    lastIndexSummary = summary;
    indexProgress.completed = true;
    indexProgress.phase = 'done';
    indexProgress.message = '索引完成';
    indexProgress.finishedAt = Date.now();
    // 曲库数据已变（ADR-0016）：通知 renderer 自动刷新歌曲列表（ADR-0018：带版本号）。
    // ⚠️ 零变化扫描（scanned>0 / indexed=0 / removed=0）必须**零事件、零版本推进**：
    // 实机曾以 1369 scanned / 0 indexed 空转仍广播，让播放面板学习缓存整批闪空。
    if (hasIndexContentChange(summary)) {
      // 查询侧重建只服务「曲库内容真的变了」：零变化轮次重挂 analyzer 没有收益，
      // 而它会 terminate 正在响应 /api/song-lines 的 NLP worker（ADR-0038 修订注记 2026-11-28）。
      await initializeServices();
      emitLibraryUpdated('index');
    }
    backgroundDirs = { audioDirs, lyricsDirs, videoDirs, subtitleDirs, includeBackfill: true };
  } catch (error) {
    lastIndexError = `自动增量索引失败：${error instanceof Error ? error.message : '未知错误'}`;
    indexProgress.completed = true;
    indexProgress.phase = 'failed';
    indexProgress.message = lastIndexError;
    indexProgress.finishedAt = Date.now();
    console.error(lastIndexError);
  } finally {
    autoIndexInProgress = false;
    lastIndexFinishedAt = Date.now();
    // 后台链的忙碌判断包含 autoIndexInProgress；必须在索引状态复位后再调度，
    // 否则新曲库只留下阶段一整句兜底 token，首次启用随包词典也无法立即按词搜索。
    if (backgroundDirs) {
      scheduleBackgroundPhase(backgroundDirs);
    }
    if (autoIndexPending && !rebuildInProgress) {
      scheduleAutoIndex('pending-change');
    }
  }
}

/**
 * Fire-and-forget: 后台补齐 `duration_sec`（ADR-004）。
 *
 * 返回终态，供后台阶段链决定是否继续（被 rebuild 抢占时中止本轮）。
 */
async function runBackfillTask(
  audioDirs: string[],
  lyricsDirs: string[],
  videoDirs: string[],
  subtitleDirs: string[]
): Promise<'ok' | 'cancelled' | 'failed'> {
  backgroundPhaseState.step = 'backfill';
  backgroundPhaseState.stepStartedAt = Date.now();
  try {
    const task = await startIndexTask({
      ...(await buildIndexTaskRequest({ audioDirs, lyricsDirs, videoDirs, subtitleDirs })),
      mode: 'backfill'
    });
    const result = await task.done;
    if (result.ok) {
      // 时长已回填（ADR-0016）：歌曲列表的 duration 列需要刷新。
      // 只有真的写了行才广播（`filled === 0` 的空转不得刷新任何缓存）。
      const summary = (result.summary ?? null) as { filled?: number } | null;
      if (hasBackfillChange(summary)) {
        emitLibraryUpdated('backfill-durations');
      }
      return 'ok';
    }
    const reason = result.cancelled ? 'cancelled' : (result.error ?? 'failed');
    console.error(`[backfill] ${reason}`);
    if (!result.cancelled) {
      backgroundPhaseState.lastError = `backfill：${reason}`;
    }
    return result.cancelled ? 'cancelled' : 'failed';
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[backfill] ${message}`);
    backgroundPhaseState.lastError = `backfill：${message}`;
    return 'failed';
  }
}

/**
 * Fire-and-forget: 两阶段入库的第二阶段（ADR-0007 / ADR-0008）——把兜底 token
 * 换成真实 token；`line_token_cache` 幂等，不需要重建。
 */
async function runEnrichTask(
  audioDirs: string[],
  lyricsDirs: string[],
  videoDirs: string[],
  subtitleDirs: string[]
): Promise<'ok' | 'cancelled' | 'failed'> {
  backgroundPhaseState.step = 'enrich';
  backgroundPhaseState.stepStartedAt = Date.now();
  backgroundPhaseState.processed = 0;
  backgroundPhaseState.total = 0;
  try {
    const task = await startIndexTask({
      ...(await buildIndexTaskRequest({ audioDirs, lyricsDirs, videoDirs, subtitleDirs })),
      mode: 'enrich',
      onProgress: (progress) => {
        if (typeof progress.processed === 'number') {
          backgroundPhaseState.processed = progress.processed;
        }
        if (typeof progress.total === 'number') {
          backgroundPhaseState.total = progress.total;
        }
      }
    });
    const result = await task.done;
    if (result.ok) {
      // ADR-0018：phase-2 把兜底 token 换成真实 token，词频统计口径随之变化
      // （兜底 token 的 pos='unknown' 本就不计入），此前不发事件会让统计页
      // 长时间停留在富化前的口径。此处补齐事件通知。
      // 只有真的富化了行才广播（`enriched === 0` 的空转不得推 token 版本）。
      const summary = (result.summary ?? null) as { enriched?: number } | null;
      if (hasEnrichChange(summary)) {
        emitLibraryUpdated('enrich');
      }
      return 'ok';
    }
    const reason = result.cancelled ? 'cancelled' : (result.error ?? 'failed');
    console.error(`[enrich] ${reason}`);
    if (!result.cancelled) {
      backgroundPhaseState.lastError = `enrich：${reason}`;
    }
    return result.cancelled ? 'cancelled' : 'failed';
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[enrich] ${message}`);
    backgroundPhaseState.lastError = `enrich：${message}`;
    return 'failed';
  }
}

/**
 * Fire-and-forget: 重投影（ADR-0042 决策 7 的 2026-10-05 修订注记）——**收敛式**：只补
 * 「有歌词、未本地化、缺投影」的远程曲目，无缺时空转。**每条收尾链都跑它**，运行在
 * enrich **之前**（否则远程行拿不到真 token）。
 *
 * 为什么要"每次必跑"而不是 rebuild 专属：旧实现靠调用方 flag 只在 rebuild 链挂载，而
 * reproject 是 light 任务、会被紧随重建的自动增量索引取消 —— 链中止后投影永久缺失
 * （2026-10-04 真实事故）。任务自身收敛后，任何链都能补缺，抢占/中断由下一轮链或启动收敛自愈。
 */
async function runReprojectTask(
  audioDirs: string[],
  lyricsDirs: string[],
  videoDirs: string[],
  subtitleDirs: string[]
): Promise<'ok' | 'cancelled' | 'failed'> {
  backgroundPhaseState.step = 'reproject';
  backgroundPhaseState.stepStartedAt = Date.now();
  try {
    const task = await startIndexTask({
      ...(await buildIndexTaskRequest({ audioDirs, lyricsDirs, videoDirs, subtitleDirs })),
      mode: 'reproject'
    });
    const result = await task.done;
    if (result.ok) {
      const projected = (result.summary as { projected?: number } | undefined)?.projected ?? 0;
      // 只在真的补了投影时推进曲库版本（ADR-0018）：无缺空转不得推 revision。
      if (projected > 0) {
        emitLibraryUpdated('remote-reproject');
      }
      return 'ok';
    }
    const reason = result.cancelled ? 'cancelled' : (result.error ?? 'failed');
    console.error(`[reproject] ${reason}`);
    if (!result.cancelled) {
      backgroundPhaseState.lastError = `reproject：${reason}`;
    }
    return result.cancelled ? 'cancelled' : 'failed';
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[reproject] ${message}`);
    backgroundPhaseState.lastError = `reproject：${message}`;
    return 'failed';
  }
}

interface BackgroundPhaseDirs {
  audioDirs: string[];
  lyricsDirs: string[];
  videoDirs: string[];
  subtitleDirs: string[];
  /** 增量索引路径为 true；rebuild 与启动收敛为 false（不为它们触发全量音频解码）。 */
  includeBackfill: boolean;
}

let backgroundPhaseInFlight: Promise<void> | null = null;
let backgroundPhasePending: BackgroundPhaseDirs | null = null;

/**
 * 索引完成后的后台阶段：**reproject（收敛，无缺空转）→（可选 backfill）→ enrich 串行**
 * （ADR-0042 修订注记 / ADR-0004 / ADR-0007）。
 *
 * 为什么串行并合并而不是各起一个任务：索引族同一时刻只允许一个任务（ADR-0038 决策 5），
 * 而它们都要写同一个库 —— 并发起会让后者被运行器拒掉（实测富化被静默跳过，
 * 兜底 token 留在库里）。连续多轮索引（watcher 抖动）也不叠加 N 条链，只保留最后一轮的目标。
 *
 * 被 index/rebuild 抢占（task cancelled）时中止本轮：抢占者完成后会自带一条新链，
 * 且同样先跑 reproject 收敛 —— 本轮的半成品（事务级回滚）由它补上。
 */
async function runBackgroundPhase(initial: BackgroundPhaseDirs): Promise<void> {
  if (startupCheckInFlight) {
    await startupCheckInFlight.catch(() => undefined);
  }
  if (
    autoIndexInProgress ||
    rebuildInProgress ||
    (autoIndexPending && indexDeferredReason !== 'dictionary-rebuild-required')
  ) {
    backgroundPhasePending = null;
    return;
  }

  backgroundPhaseState.active = true;
  backgroundPhaseState.startedAt = Date.now();
  backgroundPhaseState.processed = 0;
  backgroundPhaseState.total = 0;
  backgroundPhaseState.lastError = '';
  let dirs: BackgroundPhaseDirs | null = initial;
  try {
    while (dirs) {
      const current: BackgroundPhaseDirs = dirs;
      let reprojectResult = await runReprojectTask(
        current.audioDirs,
        current.lyricsDirs,
        current.videoDirs,
        current.subtitleDirs
      );
      if (reprojectResult === 'failed') {
        // 一次有界重试：瞬时写者（实测：rebuild 后 renderer 触发的元数据补全逐行写库十余秒，
        // 与重建收尾同窗口）可能让取锁等满 busy 窗口仍失败。等一个短间隔再试一次，
        // 避免为一次瞬时冲突把补投影拖到下一轮链/重启（收敛承诺是"当前链内达成"）。
        await new Promise((resolve) => setTimeout(resolve, 2000));
        reprojectResult = await runReprojectTask(
          current.audioDirs,
          current.lyricsDirs,
          current.videoDirs,
          current.subtitleDirs
        );
      }
      if (reprojectResult === 'cancelled') {
        backgroundPhasePending = null;
        return;
      }
      if (current.includeBackfill) {
        const backfillResult = await runBackfillTask(
          current.audioDirs,
          current.lyricsDirs,
          current.videoDirs,
          current.subtitleDirs
        );
        if (backfillResult === 'cancelled') {
          backgroundPhasePending = null;
          return;
        }
      }
      const enrichResult = await runEnrichTask(
        current.audioDirs,
        current.lyricsDirs,
        current.videoDirs,
        current.subtitleDirs
      );
      if (enrichResult === 'cancelled') {
        backgroundPhasePending = null;
        return;
      }
      dirs = backgroundPhasePending;
      backgroundPhasePending = null;
    }
  } finally {
    backgroundPhaseState.active = false;
    backgroundPhaseState.step = null;
    backgroundPhaseState.processed = 0;
    backgroundPhaseState.total = 0;
    backgroundPhaseState.lastFinishedAt = Date.now();
  }
}

/** 排队后台阶段：已有链在跑时只覆盖目标（合并），不并发、不叠加。 */
function scheduleBackgroundPhase(dirs: BackgroundPhaseDirs): void {
  if (backgroundPhaseInFlight) {
    backgroundPhasePending = dirs;
    return;
  }
  backgroundPhaseInFlight = runBackgroundPhase(dirs).finally(() => {
    backgroundPhaseInFlight = null;
  });
}

export function scheduleAutoIndex(reason: string, options?: { immediate?: boolean }): void {
  autoIndexPending = true;
  lastLibraryChangeAt = Date.now();

  if (rebuildInProgress) {
    return;
  }

  clearAutoIndexDebounceTimer();

  if (options?.immediate) {
    // 设置页保存属于显式动作：不再等 2s 防抖；运行中的任务结束后由 finally 合并排队。
    void triggerAutoIndexNow();
    console.log(`[watch] change queued (${reason})`);
    return;
  }

  autoIndexDebounceTimer = setTimeout(() => {
    void triggerAutoIndexNow();
  }, AUTO_INDEX_DEBOUNCE_MS);

  console.log(`[watch] change queued (${reason})`);
}

export function scheduleStartupWebDavIndex(): void {
  void (async () => {
    const connections = await webDavConnectionService.getConnectionsForIndex();
    if (connections.length > 0) {
      scheduleAutoIndex('webdav-startup');
    }
  })().catch((error) => {
    console.error(`[webdav-startup] ${error instanceof Error ? error.message : String(error)}`);
  });
}

/**
 * 启动自动增量对账：应用启动后先只读扫描比对本地与 WebDAV 目录是否有变更，
 * 只有确实检测到新增/修改/删除时才触发增量索引并显示顶部提示条（无变化时不弹加载提示）。
 */
export function scheduleStartupLibraryIndex(): void {
  if (startupCheckInFlight || backgroundPhaseInFlight || autoIndexInProgress || autoIndexPending || rebuildInProgress) {
    return;
  }

  startupCheckInProgress = true;
  startupCheckInFlight = (async () => {
    try {
      const { audioDirs, lyricsDirs, videoDirs, subtitleDirs } = await getWorkspacePaths();
      if (autoIndexInProgress || autoIndexPending || rebuildInProgress) {
        return;
      }

      const task = await startIndexTask({
        ...(await buildIndexTaskRequest({ audioDirs, lyricsDirs, videoDirs, subtitleDirs })),
        mode: 'check-changes'
      });
      const result = await task.done;
      if (!result.ok) {
        if (!result.cancelled) {
          console.error(`[startup-check] ${result.error ?? '启动变更检测失败'}`);
        }
        return;
      }

      const check = result.summary as LibraryChangeCheckResult | undefined;
      if (check?.hasChanges && !autoIndexInProgress && !rebuildInProgress) {
        scheduleAutoIndex('startup', { immediate: true });
      }
    } catch (error) {
      console.error(`[startup-check] ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      startupCheckInProgress = false;
      startupCheckInFlight = null;
    }
  })();
}

export async function startLibraryWatchers(
  audioDirs: string[],
  lyricsDirs: string[],
  videoDirs?: string[],
  subtitleDirs?: string[]
): Promise<void> {
  stopLibraryWatchers();
  // 新 watcher 启动前先清掉上一轮的监听错误；启动过程中再出现的错误另行写入。
  watcherError = '';

  // videoDirs 走同一个取数口：启动路径（main/index.ts）只传前两个数组，
  // 若不在这里回落，用户配好的视频目录永远不会被监听，字幕/视频改动不触发增量索引。
  const resolvedVideoDirs = await resolveVideoDirs(videoDirs);
  const resolvedSubtitleDirs = await resolveSubtitleDirs(subtitleDirs);
  const watchTargets = [
    ...new Set(
      [...audioDirs, ...lyricsDirs, ...resolvedVideoDirs, ...resolvedSubtitleDirs].map((item) => path.resolve(item))
    )
  ];
  for (const target of watchTargets) {
    await access(target);
    const watcher = watch(target, { recursive: true }, (eventType, fileName) => {
      if (!shouldWatchFileChange(fileName)) {
        return;
      }

      const watchedFile = fileName ? fileName.toString() : '(unknown)';
      scheduleAutoIndex(`${eventType}:${watchedFile}`);
    });

    watcher.on('error', (error) => {
      watcherError = `目录监听异常：${error instanceof Error ? error.message : '未知错误'}`;
      console.error(watcherError);
      watcherReady = false;
    });

    libraryWatchers.push(watcher);
    watchedPaths.push(target);
  }

  watcherReady = libraryWatchers.length > 0;
}

/** 进度事件 → 对外状态（字段名与含义保持 `/api/settings` 既有契约，只是写入者变成运行器）。 */
function applyRebuildProgress(progress: IndexTaskProgress): void {
  if (typeof progress.total === 'number') {
    rebuildProgress.totalSongs = progress.total;
  }
  if (typeof progress.processed === 'number') {
    rebuildProgress.processedSongs = progress.processed;
  }
  if (typeof progress.failed === 'number') {
    rebuildProgress.failedSongs = progress.failed;
  }
  if (typeof progress.currentSongId === 'string') {
    rebuildProgress.currentSongId = progress.currentSongId;
  }
  if (typeof progress.message === 'string') {
    rebuildProgress.message = progress.message;
  }
  if (typeof progress.completed === 'boolean') {
    rebuildProgress.completed = progress.completed;
    rebuildProgress.phase = progress.completed ? 'done' : 'indexing';
  }
}

async function runRebuildWithPaths(
  audioDirs: string[],
  lyricsDirs: string[],
  videoDirs?: string[],
  subtitleDirs?: string[]
): Promise<void> {
  // 视频目录的取数口与增量索引同源（resolveVideoDirs）：接线层没透传时回落到 settings.json。
  const resolvedVideoDirs = await resolveVideoDirs(videoDirs);
  const resolvedSubtitleDirs = await resolveSubtitleDirs(subtitleDirs);
  rebuildProgress.totalSongs = 0;
  rebuildProgress.processedSongs = 0;
  rebuildProgress.failedSongs = 0;
  rebuildProgress.currentSongId = '';
  rebuildProgress.message = '准备重建索引';
  rebuildProgress.phase = 'preparing';
  rebuildProgress.completed = false;
  rebuildProgress.startedAt = Date.now();
  rebuildProgress.finishedAt = 0;

  const task = await startIndexTask({
    ...(await buildIndexTaskRequest({
      audioDirs,
      lyricsDirs,
      videoDirs: resolvedVideoDirs,
      subtitleDirs: resolvedSubtitleDirs
    })),
    mode: 'rebuild',
    onProgress: applyRebuildProgress
  });

  const safetyTimeout = setTimeout(() => {
    task.cancel();
  }, REBUILD_SAFETY_TIMEOUT_MS);

  try {
    const result = await task.done;
    if (!result.ok) {
      throw new Error(result.cancelled ? '重建已取消' : (result.error ?? '重建失败'));
    }
  } finally {
    clearTimeout(safetyTimeout);
  }
}

export function launchLibraryRebuildTask(
  audioDirs: string[],
  lyricsDirs: string[],
  videoDirs?: string[],
  subtitleDirs?: string[]
): void {
  void (async () => {
    let rebuildSucceeded = false;
    let backgroundDirs: BackgroundPhaseDirs | null = null;
    try {
      await runRebuildWithPaths(audioDirs, lyricsDirs, videoDirs, subtitleDirs);
      // 重建成功 → 把"期望值"固化为"生效值"，此后查询侧与索引侧都是新词典。
      // 必须在 initializeServices 之前：它按生效值构造分析器（ADR-0020）。
      // 重建失败则走 catch，生效值保持旧值，查询侧继续与旧索引同源。
      await commitTokenizerDictionaryEffective();
      await initializeServices();
      // Clear cached paths and DB connections — rebuild may have changed song_state rows.
      clearPathCaches();
      closeIndexReadDbs();
      await startLibraryWatchers(audioDirs, lyricsDirs, videoDirs, subtitleDirs);

      rebuildSucceeded = true;
      rebuildProgress.completed = true;
      rebuildProgress.phase = 'done';
      rebuildProgress.message = '重建完成';
      rebuildProgress.finishedAt = Date.now();
      // 曲库整体重建完成（ADR-0016）：通知 renderer 自动刷新歌曲列表（ADR-0018：带版本号）。
      emitLibraryUpdated('rebuild');
      // 重建后的后台阶段（ADR-0007）：**不跑 backfill** —— 重建已保全旧时长，
      // 不为新歌触发一次全量音频解码（那是 backfill 的语义，只在增量索引后跑）。
      // reproject 为收敛式、每条链都跑：rebuild 清空了 `remote:` 投影，由此补回。
      // 必须在 finally 复位 `rebuildInProgress = false` 之后再调度，否则
      // `runBackgroundPhase` 会因看到 `rebuildInProgress === true` 而立即退出并吞掉整条链。
      backgroundDirs = {
        audioDirs,
        lyricsDirs,
        videoDirs: await resolveVideoDirs(videoDirs),
        subtitleDirs: await resolveSubtitleDirs(subtitleDirs),
        includeBackfill: false
      };
    } catch (error) {
      console.error('Settings update/rebuild error:', error);
      rebuildProgress.completed = true;
      rebuildProgress.phase = 'failed';
      rebuildProgress.message = `重建失败：${error instanceof Error ? error.message : '未知错误'}`;
      rebuildProgress.finishedAt = Date.now();
    } finally {
      rebuildInProgress = false;
      if (rebuildSucceeded) {
        indexDeferredReason = '';
        // 只有成功重建才允许消费 pending：失败时保留待办，避免用旧词典口径跑增量索引。
        if (autoIndexPending) {
          scheduleAutoIndex('rebuild-finished');
        } else if (backgroundDirs) {
          scheduleBackgroundPhase(backgroundDirs);
        }
      }
    }
  })();
}

/** 应用退出时收掉在跑的索引族任务（替代旧实现「什么都不杀」的状况）。 */
export async function cancelIndexTasks(): Promise<void> {
  await cancelCurrentIndexTask();
}

/**
 * 启动在线导入任务（ADR-0042；`import-online`，索引族第五类）。
 * 请求装配与增量索引/重建同源（同一份 `buildIndexTaskRequest`）——不在调用方再抄一份路径解析。
 */
export async function startRemoteImportTask(input: {
  playlistId: string;
  importMode: 'create' | 'sync';
  knownLyrics?: Record<string, string>;
  /** 账号歌单（ADR-0045）：`'liked'` = 「我喜欢的音乐」（worker 内按 likedIds + 批量详情构造）。 */
  playlistKind?: 'liked';
  /** 账号登录态 cookie（ADR-0045；**仅内存经 workerData 传递**，不落盘、不日志）。 */
  sessionCookie?: string;
  onProgress?: (progress: IndexTaskProgress) => void;
}): Promise<IndexTaskHandle> {
  const { audioDirs, lyricsDirs, videoDirs, subtitleDirs } = await getWorkspacePaths();
  return startIndexTask({
    ...(await buildIndexTaskRequest({ audioDirs, lyricsDirs, videoDirs, subtitleDirs })),
    mode: 'import-online',
    remote: {
      provider: 'netease',
      playlistId: input.playlistId,
      importMode: input.importMode,
      ...(input.knownLyrics ? { knownLyrics: input.knownLyrics } : {}),
      ...(input.playlistKind ? { playlistKind: input.playlistKind } : {}),
      ...(input.sessionCookie ? { sessionCookie: input.sessionCookie } : {})
    },
    onProgress: input.onProgress
  });
}

/**
 * 在线导入结束后的后台收敛：**reproject（收敛，补缺投影）→ enrich（换真 token）**。
 *
 * 导入的逐曲热路径只落 `remote_tracks`（网络段与写库解耦，ADR-0042 修订注记）；投影与
 * 真 token 统一由本链补齐 —— 取消/失败但已有曲目落库时同样要排（逐曲进度保留语义），
 * 被抢占或应用关闭中断时由下一轮链或启动收敛自愈。
 * 与索引/重建共用同一条合并式后台链（不并发、不叠加）。
 */
export function scheduleRemotePostImportConverge(): void {
  void (async () => {
    try {
      const { audioDirs, lyricsDirs, videoDirs, subtitleDirs } = await getWorkspacePaths();
      scheduleBackgroundPhase({ audioDirs, lyricsDirs, videoDirs, subtitleDirs, includeBackfill: false });
    } catch (error) {
      console.error(`[remote-converge] ${error instanceof Error ? error.message : String(error)}`);
    }
  })();
}

/**
 * 启动收敛（ADR-0042 决策 7 的 2026-10-05 修订注记）：应用启动后补做上次会话被中断的
 * 收尾工作 —— reproject（补缺投影）+ enrich（补真 token）；**不跑 backfill**（不为启动
 * 触发全量音频解码）。无缺时各步空转，成本是一次数取查询。
 */
export function scheduleStartupConvergence(): void {
  void (async () => {
    try {
      const { audioDirs, lyricsDirs, videoDirs, subtitleDirs } = await getWorkspacePaths();
      scheduleBackgroundPhase({ audioDirs, lyricsDirs, videoDirs, subtitleDirs, includeBackfill: false });
    } catch (error) {
      console.error(`[startup-converge] ${error instanceof Error ? error.message : String(error)}`);
    }
  })();
}

/**
 * 词典下载完成后的后台收敛（11-02「分词词典按需下载」）：补齐此前因缺词典被跳过的 enrich。
 *
 * 与启动收敛同形：走合并式后台链，**不跑 backfill**（下载词典不该触发全量音频解码），
 * 与索引/重建的收尾链串行不并发。是否该排由调用方（`apiServer` 的下载完成钩子）判定——
 * 存在待重建的日语切换时必须交给重建链，否则 enrich 用 desired、查询侧用 effective 会静默错配。
 */
export function schedulePostDictionaryConverge(): void {
  void (async () => {
    try {
      const { audioDirs, lyricsDirs, videoDirs, subtitleDirs } = await getWorkspacePaths();
      scheduleBackgroundPhase({ audioDirs, lyricsDirs, videoDirs, subtitleDirs, includeBackfill: false });
    } catch (error) {
      console.error(`[dict-converge] ${error instanceof Error ? error.message : String(error)}`);
    }
  })();
}

interface LibraryPathsInput {
  audioDirs: string[];
  lyricsDirs: string[];
  videoDirs?: string[];
  subtitleDirs?: string[];
  webdavConnections?: WebDavRootUpdateInput[];
}

/**
 * 保存段的唯一实现：运行时路径 → WebDAV 根提交 → `settings.json`。
 *
 * `requestLibraryApply` 与 `requestRebuild` 必须共用同一顺序；写成两份就会出现
 * 「路径已落盘但运行时还是旧的」这类只在重启后才暴露的分叉。
 */
async function saveLibraryPaths(paths: LibraryPathsInput): Promise<void> {
  const preparedConnections = await webDavConnectionService.prepareRootUpdates(paths.webdavConnections);

  setRuntimeLibraryPaths(paths.audioDirs, paths.lyricsDirs, paths.videoDirs, paths.subtitleDirs);
  const root = await findWorkspaceRoot(process.cwd());
  await webDavConnectionService.commitRootUpdates(preparedConnections);
  await saveSettingsJson(root, {
    audioDirs: paths.audioDirs,
    lyricsDirs: paths.lyricsDirs,
    videoDirs: paths.videoDirs,
    subtitleDirs: paths.subtitleDirs,
    webdavConnections: preparedConnections
  });
}

/**
 * 设置页「保存并索引」的编排（ADR-0068）。
 *
 * 保存目录后默认启动增量索引；词典待生效时只记 pending，等成功重建后再补一轮索引。
 * watcher 启动失败不回滚已保存配置 —— 路径已经落盘，错误通过 `watcherError` 暴露。
 */
export async function requestLibraryApply(paths: LibraryPathsInput): Promise<LibraryApplyResult> {
  await saveLibraryPaths(paths);
  lastIndexError = '';

  stopLibraryWatchers();
  watcherError = '';
  try {
    await startLibraryWatchers(paths.audioDirs, paths.lyricsDirs, paths.videoDirs, paths.subtitleDirs);
  } catch (error) {
    stopLibraryWatchers();
    watcherError = `目录监听失败：${error instanceof Error ? error.message : '未知错误'}`;
    console.error(watcherError);
  }

  // 扫描根集合可能变化（包括新增空目录 / 删除零首歌的根）。这不是零变化扫描，
  // 而是显式保存：用 view 事件刷新歌曲列表与文件夹树，但不作废派生缓存。
  emitLibraryUpdated('library-roots');

  if (await hasPendingDictionaryRebuild()) {
    autoIndexPending = true;
    lastLibraryChangeAt = Date.now();
    indexDeferredReason = 'dictionary-rebuild-required';
    return { mode: 'deferred-rebuild', deferredReason: 'dictionary-rebuild-required' };
  }

  indexDeferredReason = '';
  scheduleAutoIndex('settings-save', { immediate: true });
  return { mode: 'index' };
}

/**
 * 全量重建（「词典 → 索引维护」）的编排（ADR-0038 决策 4 / 审计 A-06 / ADR-0068）。
 *
 * 这段编排原先整个住在 HTTP handler 里，而且**就地改写 `rebuildProgress` 的 8 个字段**
 * （那是 service 内部状态对象）—— 现在归 service，handler 只解析请求体并写响应。
 * 顺序与语义逐条保持：运行时路径 → 落盘 → 进度重置 → 置位 → 停监听 → 启任务 → 补排自动索引。
 */
export async function requestRebuild(paths: LibraryPathsInput): Promise<void> {
  if (rebuildInProgress) {
    throw new Error('重建进行中');
  }
  lastIndexError = '';

  const { audioDirs, lyricsDirs, videoDirs, subtitleDirs } = paths;
  await saveLibraryPaths(paths);
  // 保存段有 await：两个并发请求可能都在入口看到空闲；这里再判一次，
  // 避免第二次保存结束后再启动一个重建任务（索引族只允许一个任务）。
  if (rebuildInProgress) {
    throw new Error('重建进行中');
  }

  rebuildProgress.totalSongs = 0;
  rebuildProgress.processedSongs = 0;
  rebuildProgress.failedSongs = 0;
  rebuildProgress.currentSongId = '';
  rebuildProgress.message = '准备重建索引...';
  rebuildProgress.phase = 'preparing';
  rebuildProgress.completed = false;
  rebuildProgress.startedAt = Date.now();
  rebuildProgress.finishedAt = 0;
  rebuildInProgress = true;

  stopLibraryWatchers();
  launchLibraryRebuildTask(audioDirs, lyricsDirs, videoDirs, subtitleDirs);
  if (autoIndexPending) {
    scheduleAutoIndex('settings-save-after-rebuild');
  }
}

/**
 * 索引维护：用当前已保存的本地路径发起全量重建。
 *
 * WebDAV 根不经过 renderer 重发：`prepareRootUpdates(undefined)` 会读取当前连接，
 * 避免「界面上没动根，但请求体缺字段把已保存根清空」。
 */
export async function requestRebuildCurrent(): Promise<void> {
  const { audioDirs, lyricsDirs, videoDirs, subtitleDirs } = await getWorkspacePaths();
  await requestRebuild({ audioDirs, lyricsDirs, videoDirs, subtitleDirs });
}

/**
 * 词典待重建状态被撤回（desired 重新等于 effective）后，恢复此前挂起的目录索引。
 *
 * 目录保存在词典待生效时只记 pending；若用户随后把选择切回生效词典，就没有重建事件
 * 可以消费 pending。这里只解除挂起并立即排一次索引，真正的词典守卫仍在
 * `triggerAutoIndexNow` 内复用同一判定。
 */
export function resumePendingIndexAfterDictionaryResolved(): void {
  if (!autoIndexPending || autoIndexInProgress || rebuildInProgress) {
    return;
  }
  void (async () => {
    if (await hasPendingDictionaryRebuild()) {
      return;
    }
    indexDeferredReason = '';
    scheduleAutoIndex('dictionary-resolved', { immediate: true });
  })();
}

export function getStatusSnapshot() {
  return {
    rebuildInProgress,
    startupCheckInProgress,
    // 快照是**拷贝**：调用方（HTTP 层）不得再直接改写 service 状态（ADR-0038 决策 4）。
    rebuildProgress: { ...rebuildProgress },
    indexProgress: { ...indexProgress },
    autoIndexInProgress,
    autoIndexPending,
    watcherReady,
    watchedPaths: [...watchedPaths],
    watcherError,
    lastLibraryChangeAt,
    lastIndexStartedAt,
    lastIndexFinishedAt,
    lastIndexSummary: lastIndexSummary ? { ...lastIndexSummary } : null,
    lastIndexError,
    indexDeferredReason,
    // 收尾后台链状态（ADR-0042 修订注记）：失败不静默（观测面），拷贝同前。
    backgroundPhase: { ...backgroundPhaseState }
  };
}

export function getRebuildStatusSnapshot() {
  return {
    rebuildInProgress,
    startupCheckInProgress,
    rebuildProgress: { ...rebuildProgress },
    indexProgress: { ...indexProgress },
    indexInProgress: autoIndexInProgress,
    indexPending: autoIndexPending,
    indexDeferredReason,
    lastIndexSummary: lastIndexSummary ? { ...lastIndexSummary } : null,
    lastIndexError,
    backgroundPhase: { ...backgroundPhaseState }
  };
}

export function setWatcherError(value: string): void {
  watcherError = value;
}
