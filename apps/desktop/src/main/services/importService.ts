import { createLrclibClient, createMetingClient, ImportError, parsePlaylistId, runImport } from '@okashi/music-import';
import type { ImportPlatformId, ImportProgress, RemotePlaylist, RemoteTrack } from '@okashi/music-import';

import { scheduleAutoIndex } from './libraryIndexer.js';
import * as workspaceConfig from './workspaceConfig.js';

/**
 * 外部歌单导入的任务生命周期（design.md §7）。
 *
 * 本模块是 `/api/import/*` 背后唯一的用例来源：单飞任务（同一时刻至多一个导入）、
 * 预览缓存（preview 拉一次歌单，start 复用，不重复拉取）、取消（AbortController）
 * 与进度快照。逐曲失败只进 `results`，任务级失败才置 `state:'failed'`；
 * 完成后若**确实有文件落盘**（succeeded > 0）→ 触发一次增量索引。
 *
 * 依赖方向：`workspaceConfig` → `importService` →（`libraryIndexer.scheduleAutoIndex`）→ `apiServer`。
 * 不 `new Database`、不 spawn（ADR-0038 边界，天然满足既有门禁）。
 *
 * `ImportProgress` 是 `/api/import/status` 的响应契约（逐字对齐 design.md §2），不得改名。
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
  return activeController !== null;
}

/** 是否已有可供 start 复用的预览缓存（handler 据此给出 400）。 */
export function hasPreview(): boolean {
  return cachedPreview !== null;
}

/** 当前进度快照（`/api/import/status` 的响应体）。 */
export function getStatus(): ImportProgress {
  return progress;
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
export function start(): void {
  if (activeController) {
    throw new ImportError('bad_input', '已有导入任务正在运行');
  }
  if (!cachedPreview) {
    throw new ImportError('bad_input', '请先预览歌单');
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

/** 取消在飞任务：置取消标记并 abort。无任务在跑返回 false。 */
export function cancel(): boolean {
  if (!activeController) {
    return false;
  }
  activeController.abort();
  return true;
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
