/**
 * 「下载为本地」任务生命周期（ADR-0042 决策 4/11）——`/api/remote-playlists/download*` 的用例来源。
 *
 * 形态与在线导入同构：单飞任务（索引族 `download-remote`，worker 内落盘），
 * 完成后推进曲库版本并触发一次增量索引（落地文件经既有扫描入库）。
 * 预校验都在这里（歌单存在 / 有可下载曲目 / 未重复下载），handler 只做 transport。
 */

import type { RemoteDownloadStatus } from '@shared/types/remote.js';

import type { IndexTaskHandle, IndexTaskProgress } from './indexTaskRunner.js';
import { emitLibraryUpdated } from './libraryEvents.js';
import { scheduleAutoIndex, startRemoteDownloadTask } from './libraryIndexer.js';
import * as neteaseSessionService from './neteaseSessionService.js';
import { getRemoteDownloadTracks, getRemotePlaylistDetail } from './remoteLibraryService.js';

function createIdleStatus(): RemoteDownloadStatus {
  return { state: 'idle', total: 0, completed: 0, failed: 0, startedAt: 0, finishedAt: 0 };
}

let status: RemoteDownloadStatus = createIdleStatus();
let activeTask: IndexTaskHandle | null = null;
let starting = false;
let cancelRequested = false;

export type StartDownloadResult =
  { ok: true; total: number } | { ok: false; code: 'not_found' | 'busy' | 'empty' | 'failed'; message: string };

export function isRunning(): boolean {
  return activeTask !== null || starting;
}

export function getStatus(): RemoteDownloadStatus {
  return status;
}

/** 取消在飞下载（含启动窗口）。无任务在跑返回 false。 */
export function cancel(): boolean {
  if (activeTask) {
    activeTask.cancel();
    return true;
  }
  if (starting) {
    cancelRequested = true;
    return true;
  }
  return false;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function applyProgress(event: IndexTaskProgress): void {
  if (event.phase !== 'download-remote') {
    return;
  }
  status = {
    ...status,
    completed: typeof event.processed === 'number' ? event.processed : status.completed,
    total: typeof event.total === 'number' ? event.total : status.total,
    failed: typeof event.failed === 'number' ? event.failed : status.failed,
    currentTitle: typeof event.currentSongId === 'string' ? event.currentSongId : status.currentTitle
  };
}

function isDownloadSummary(summary: unknown): summary is { downloaded: number; failed: number; total: number } {
  return Boolean(summary && typeof summary === 'object' && 'downloaded' in summary && 'total' in summary);
}

async function runDownload(
  playlistName: string,
  platform: string,
  input: Parameters<typeof startRemoteDownloadTask>[0]['tracks'],
  sessionCookie: string | null
): Promise<void> {
  try {
    starting = true;
    const task = await startRemoteDownloadTask({
      playlistName,
      platform,
      tracks: input,
      ...(sessionCookie ? { sessionCookie } : {}),
      onProgress: applyProgress
    });
    activeTask = task;
    starting = false;
    if (cancelRequested) {
      cancelRequested = false;
      task.cancel();
    }

    const result = await task.done;
    if (result.cancelled) {
      status = { ...status, state: 'cancelled', finishedAt: Date.now() };
      return;
    }
    if (!result.ok) {
      status = { ...status, state: 'failed', error: result.error ?? '下载失败', finishedAt: Date.now() };
      return;
    }
    status = {
      ...status,
      state: 'done',
      finishedAt: Date.now(),
      ...(isDownloadSummary(result.summary)
        ? { completed: result.summary.downloaded + result.summary.failed, failed: result.summary.failed }
        : {})
    };
    // 文件已落盘 + local_song_id/投影退役已写：推进曲库版本，并触发一次增量索引入库。
    emitLibraryUpdated('remote-download');
    scheduleAutoIndex('remote-download');
  } catch (error) {
    status = { ...status, state: 'failed', error: messageOf(error), finishedAt: Date.now() };
  } finally {
    activeTask = null;
    starting = false;
    cancelRequested = false;
  }
}

/**
 * 启动下载（整单或指定曲目）。预校验同步完成（错误立刻返回给 handler），
 * 任务本身 fire-and-forget，进度经 `getStatus` 轮询。
 */
export async function startDownload(input: {
  dbPath: string;
  playlistRowId: number;
  songIds?: string[];
}): Promise<StartDownloadResult> {
  if (isRunning()) {
    return { ok: false, code: 'busy', message: '已有下载任务正在运行' };
  }
  // 会话可用性绑定（ADR-0045）：下载取源与播放同链，登录时经 cookie 优先完整音源。
  neteaseSessionService.bindDbPath(input.dbPath);

  const detail = getRemotePlaylistDetail(input.dbPath, input.playlistRowId);
  if (!detail) {
    return { ok: false, code: 'not_found', message: '在线歌单不存在' };
  }

  const requested =
    input.songIds && input.songIds.length > 0
      ? input.songIds
      : detail.tracks.filter((track) => !track.localSongId && track.lyricState === 'ok').map((track) => track.songId);

  const payload = getRemoteDownloadTracks(input.dbPath, requested);
  if (payload.length === 0) {
    return { ok: false, code: 'empty', message: '没有可下载的曲目（无歌词或已下载）' };
  }

  status = {
    state: 'running',
    total: payload.length,
    completed: 0,
    failed: 0,
    startedAt: Date.now(),
    finishedAt: 0
  };

  void runDownload(
    detail.playlist.name,
    detail.playlist.provider,
    payload.map((track) => ({
      songId: track.songId,
      provider: track.provider,
      externalId: track.externalId,
      title: track.title,
      artists: track.artists,
      playable: track.playable,
      // 完整性判定用（ADR-0045）；0 / 缺失按未知处理。
      durationMs: track.durationMs > 0 ? track.durationMs : null,
      sourceProvider: track.sourceProvider,
      sourceId: track.sourceId,
      // ADR-0043：沿用导入期的解析通道，否则下载会拿到 30 秒试听片段。
      sourceChannel: track.sourceChannel,
      lyricLrc: track.lyricLrc
    })),
    neteaseSessionService.getCookie()
  );

  return { ok: true, total: payload.length };
}
