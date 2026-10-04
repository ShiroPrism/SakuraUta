import { createLrclibClient, createMetingClient, ImportError, parsePlaylistId, runImport } from '@okashi/music-import';
import type {
  ImportPlatformId,
  ImportProgress,
  OnlineImportProgress,
  RemotePlaylist,
  RemoteTrack
} from '@okashi/music-import';

import type { IndexTaskHandle, IndexTaskProgress } from './indexTaskRunner.js';
import { emitLibraryUpdated } from './libraryEvents.js';
import { scheduleAutoIndex, scheduleRemotePostImportConverge, startRemoteImportTask } from './libraryIndexer.js';
import { getRemoteLyricMap, getRemotePlaylistDetail } from './remoteLibraryService.js';
import * as workspaceConfig from './workspaceConfig.js';

/**
 * 外部歌单导入的任务生命周期（design.md §7；0.41.0 起**双模式**，ADR-0042）。
 *
 * 本模块是 `/api/import/*` 背后唯一的用例来源：
 * - **landing（落盘导入，0.40.0 形态）**：单飞任务、预览缓存、AbortController 取消；
 *   逐曲失败只进 `results`，完成后若确实有文件落盘 → 触发一次增量索引。
 * - **online（仅保存在线，0.41.0 新增）**：转入索引族任务 `import-online`
 *   （worker 内拉取 + 逐曲落库 + 投影；取消 = terminate，已落进度保留）；
 *   完成后推进曲库版本并触发 enrich（两阶段入库第二阶段）。
 *
 * `getStatus` 返回**按模式区分的联合**（landing 形状逐字不变）——两个模式各自的
 * 进度字段差异太大，硬拼成一个形状会把「取源失败但歌词已收」这类状态说糊。
 *
 * 依赖方向：`workspaceConfig` → `importService` →（`libraryIndexer` / `libraryEvents`）→ `apiServer`。
 * 不 `new Database`、不 spawn（ADR-0038 边界，天然满足既有门禁）。
 */

/** `POST /api/import/preview` 的成功响应形状。 */
export interface ImportPreviewResult {
  platform: ImportPlatformId;
  id: string;
  name: string;
  trackCount: number;
  unplayableCount: number;
  tracks: RemoteTrack[];
}

interface PreviewCache {
  playlist: RemotePlaylist;
  fetchedAt: number;
}

let cachedPreview: PreviewCache | null = null;
let activeController: AbortController | null = null;

function createIdleProgress(): ImportProgress {
  return {
    state: 'idle',
    total: 0,
    completed: 0,
    succeeded: 0,
    skipped: 0,
    failed: 0,
    results: [],
    startedAt: 0,
    finishedAt: 0
  };
}

let progress: ImportProgress = createIdleProgress();

/** 导入模式（ADR-0042）。 */
export type ImportMode = 'landing' | 'online';

/** `/api/import/status` 的响应：按模式区分的联合（landing 形状逐字保留）。 */
export type ImportStatusResponse =
  { mode: 'landing'; progress: ImportProgress } | { mode: 'online'; progress: OnlineImportProgress };

function createIdleOnlineProgress(): OnlineImportProgress {
  return {
    state: 'idle',
    total: 0,
    completed: 0,
    lyricOk: 0,
    lyricMissing: 0,
    sourceFailed: 0,
    results: [],
    startedAt: 0,
    finishedAt: 0,
    timingsMs: { network: 0, db: 0 }
  };
}

/** 最近一次运行所属的模式（决定 status 的形状）。 */
let activeMode: ImportMode = 'landing';
let onlineTask: IndexTaskHandle | null = null;
let onlineStarting = false;
let onlineCancelRequested = false;
let onlineProgress: OnlineImportProgress = createIdleOnlineProgress();

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toPreviewResult(playlist: RemotePlaylist): ImportPreviewResult {
  return {
    platform: playlist.platform,
    id: playlist.id,
    name: playlist.name,
    trackCount: playlist.tracks.length,
    unplayableCount: playlist.tracks.filter((track) => !track.playable).length,
    tracks: playlist.tracks
  };
}

/** 当前是否有导入任务在跑（handler 据此给出 409）。 */
export function isRunning(): boolean {
  return activeController !== null || onlineTask !== null;
}

/** 是否已有可供 start 复用的预览缓存（handler 据此给出 400）。 */
export function hasPreview(): boolean {
  return cachedPreview !== null;
}

/** 当前进度快照（`/api/import/status` 的响应体；按模式区分的联合）。 */
export function getStatus(): ImportStatusResponse {
  return activeMode === 'online' ? { mode: 'online', progress: onlineProgress } : { mode: 'landing', progress };
}

/**
 * 预览：解析 URL/ID → 拉取歌单（Meting playlist）→ 缓存供 start 复用。
 * 坏输入抛 `ImportError('bad_input')`；拉取失败抛 `ImportError('network'/'playlist_unavailable')`。
 */
export async function previewPlaylist(url: string): Promise<ImportPreviewResult> {
  const playlistId = parsePlaylistId(url);
  const playlist = await createMetingClient().playlist(playlistId);
  if (playlist.tracks.length === 0) {
    throw new ImportError('playlist_unavailable', `歌单 ${playlist.name || playlistId} 没有可处理的曲目`);
  }
  cachedPreview = { playlist, fetchedAt: Date.now() };
  return toPreviewResult(playlist);
}

/** 启动单飞导入任务（复用预览缓存）；同步返回，进度经 `getStatus` 轮询。 */
export function start(mode: ImportMode = 'landing'): void {
  if (isRunning()) {
    throw new ImportError('bad_input', '已有导入任务正在运行');
  }
  if (!cachedPreview) {
    throw new ImportError('bad_input', '请先预览歌单');
  }

  if (mode === 'online') {
    const playlist = cachedPreview.playlist;
    cachedPreview = null;
    startOnlineRun({
      playlistId: playlist.id,
      name: playlist.name,
      trackCount: playlist.tracks.length,
      importMode: 'create',
      reason: 'remote-import'
    });
    return;
  }

  const playlist = cachedPreview.playlist;
  const controller = new AbortController();
  activeController = controller;
  cachedPreview = null; // 预览一旦被 start 消费即失效，避免二次启动拿到旧歌单

  progress = {
    state: 'running',
    playlist: {
      platform: playlist.platform,
      id: playlist.id,
      name: playlist.name,
      trackCount: playlist.tracks.length
    },
    total: playlist.tracks.length,
    completed: 0,
    succeeded: 0,
    skipped: 0,
    failed: 0,
    results: [],
    startedAt: Date.now(),
    finishedAt: 0
  };

  void runTask(playlist, controller);
}

/** 取消在飞任务：online → terminate 索引族任务；landing → abort。无任务在跑返回 false。 */
export function cancel(): boolean {
  if (onlineTask) {
    onlineTask.cancel();
    return true;
  }
  // 在线任务的启动窗口（startIndexTask 可能要等旧任务 settle）：记下取消意图，
  // 句柄一落地立刻终止 —— 否则这个窗口里的取消请求会被静默丢掉。
  if (activeMode === 'online' && onlineStarting) {
    onlineCancelRequested = true;
    return true;
  }
  if (!activeController) {
    return false;
  }
  activeController.abort();
  return true;
}

/** worker 进度事件 → 在线进度快照（逐曲 completed/currentTitle；计数在完成摘要里补齐）。 */
function applyOnlineTaskProgress(event: IndexTaskProgress): void {
  if (event.phase !== 'import-online') {
    return;
  }
  onlineProgress = {
    ...onlineProgress,
    completed: typeof event.processed === 'number' ? event.processed : onlineProgress.completed,
    total: typeof event.total === 'number' ? event.total : onlineProgress.total,
    currentTitle: typeof event.currentSongId === 'string' ? event.currentSongId : onlineProgress.currentTitle
  };
}

function isOnlineImportSummary(summary: unknown): summary is {
  imported: number;
  lyricOk: number;
  lyricMissing: number;
  sourceFailed: number;
  /** 逐阶段耗时（观测字段，容缺：旧形状摘要按 0 处理）。 */
  networkMs?: number;
  dbMs?: number;
} {
  return Boolean(summary && typeof summary === 'object' && 'lyricOk' in summary && 'sourceFailed' in summary);
}

/**
 * 仅保存在线（ADR-0042 修订注记）：转索引族 `import-online` 任务（worker 内拉取 + 逐曲落
 * `remote_tracks`；**投影不逐曲做**）。结束后按终态排后台收敛链（补缺投影 + enrich 换真 token）。
 * `create`（导入）与 `sync`（同步）共用本编排，差异只在 `importMode` 与 `knownLyrics`
 * （同步：已有歌词只补缺不覆盖，Q11）。
 */
interface OnlineRunInput {
  playlistId: string;
  name: string;
  trackCount: number;
  importMode: 'create' | 'sync';
  knownLyrics?: Record<string, string>;
  reason: 'remote-import' | 'remote-sync';
}

function startOnlineRun(input: OnlineRunInput): void {
  activeMode = 'online';
  onlineProgress = {
    state: 'running',
    playlist: {
      platform: 'netease',
      id: input.playlistId,
      name: input.name,
      trackCount: input.trackCount
    },
    total: input.trackCount,
    completed: 0,
    lyricOk: 0,
    lyricMissing: 0,
    sourceFailed: 0,
    results: [],
    startedAt: Date.now(),
    finishedAt: 0,
    timingsMs: { network: 0, db: 0 }
  };

  void (async () => {
    try {
      onlineStarting = true;
      const task = await startRemoteImportTask({
        playlistId: input.playlistId,
        importMode: input.importMode,
        ...(input.knownLyrics ? { knownLyrics: input.knownLyrics } : {}),
        onProgress: applyOnlineTaskProgress
      });
      onlineTask = task;
      onlineStarting = false;
      if (onlineCancelRequested) {
        onlineCancelRequested = false;
        task.cancel();
      }
      const result = await task.done;

      if (result.cancelled) {
        onlineProgress = { ...onlineProgress, state: 'cancelled', finishedAt: Date.now() };
      } else if (!result.ok) {
        onlineProgress = {
          ...onlineProgress,
          state: 'failed',
          error: result.error ?? '在线导入失败',
          finishedAt: Date.now()
        };
      } else {
        onlineProgress = {
          ...onlineProgress,
          state: 'done',
          finishedAt: Date.now(),
          ...(isOnlineImportSummary(result.summary)
            ? {
                completed: result.summary.imported,
                lyricOk: result.summary.lyricOk,
                lyricMissing: result.summary.lyricMissing,
                sourceFailed: result.summary.sourceFailed,
                timingsMs: { network: result.summary.networkMs ?? 0, db: result.summary.dbMs ?? 0 }
              }
            : {})
        };
        // 远程语料已落库：推进曲库版本（ADR-0018/0042），renderer 派生缓存随之失效。
        emitLibraryUpdated(input.reason);
      }
      // 无论终态：只要已有曲目落库，就排一次后台收敛（补缺投影 + 富化）——取消/失败不例外
      // （「已落库的逐曲进度保留」语义：投影由收敛链统一补，见 ADR-0042 修订注记）。
      if (onlineProgress.completed > 0) {
        scheduleRemotePostImportConverge();
      }
    } catch (error) {
      onlineProgress = { ...onlineProgress, state: 'failed', error: messageOf(error), finishedAt: Date.now() };
    } finally {
      onlineTask = null;
      onlineStarting = false;
      onlineCancelRequested = false;
    }
  })();
}

export type SyncStartResult = { ok: true } | { ok: false; code: 'busy' | 'not_found'; message: string };

/**
 * 同步一张已有在线歌单（批 2，ADR-0042 决策 8）：成员/元数据/顺序照常刷新，
 * **歌词只补缺**（已有歌词经 `knownLyrics` 注入 worker，命中即复用）；移除曲目经
 * `finalizeRemotePlaylist` 的孤儿清理退出语料；已下载的本地文件与记录不受影响。
 * 预校验同步返回（handler 据此给 409/404），任务本身 fire-and-forget。
 */
export function startSync(playlistRowId: number, dbPath: string): SyncStartResult {
  if (isRunning()) {
    return { ok: false, code: 'busy', message: '已有导入任务正在运行' };
  }
  const detail = getRemotePlaylistDetail(dbPath, playlistRowId);
  if (!detail) {
    return { ok: false, code: 'not_found', message: '在线歌单不存在' };
  }
  const knownLyrics = getRemoteLyricMap(
    dbPath,
    detail.tracks.map((track) => track.songId)
  );
  startOnlineRun({
    playlistId: detail.playlist.externalPlaylistId,
    name: detail.playlist.name,
    trackCount: detail.tracks.length,
    importMode: 'sync',
    knownLyrics: Object.fromEntries(knownLyrics),
    reason: 'remote-sync'
  });
  return { ok: true };
}

async function runTask(playlist: RemotePlaylist, controller: AbortController): Promise<void> {
  try {
    const { audioDirs, lyricsDirs } = await workspaceConfig.getWorkspacePaths();
    const audioRoot = audioDirs[0];
    if (!audioRoot) {
      throw new ImportError('write_failed', '未配置音频目录，无法导入');
    }
    const lyricsRoot = lyricsDirs[0] ?? audioRoot;

    progress = await runImport(
      {
        meting: createMetingClient(),
        lrclib: createLrclibClient(),
        audioRoot,
        lyricsRoot
      },
      playlist,
      {
        signal: controller.signal,
        onProgress: (next) => {
          progress = next;
        }
      }
    );
  } catch (error) {
    progress = {
      ...progress,
      state: 'failed',
      error: messageOf(error),
      finishedAt: Date.now()
    };
  } finally {
    activeController = null;
    // 有文件落盘才触发增量索引（全部失败/跳过时不必空跑一次扫描）。
    if (progress.succeeded > 0) {
      scheduleAutoIndex('import');
    }
  }
}
