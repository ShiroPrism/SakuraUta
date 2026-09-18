import type { IncomingMessage, ServerResponse } from 'node:http';
import { access, readdir } from 'node:fs/promises';
import path from 'node:path';

import { parseJsonBody } from './httpBody.js';

export interface RebuildProgressState {
  totalSongs: number;
  processedSongs: number;
  failedSongs: number;
  currentSongId: string;
  message: string;
  completed: boolean;
  startedAt: number;
  finishedAt: number;
}

export interface IndexSummaryState {
  scannedSongs: number;
  indexedSongs: number;
  skippedSongs: number;
  removedSongs: number;
  failedSongs: number;
  durationMs: number;
}

export interface SettingsGetContext {
  /**
   * `videoDirs` 是可选的：接线层（`main/server/apiServer.ts`）尚未透传时，
   * 这里按空数组回给界面，而不是让类型不成立（见 C1 报告的接线项）。
   */
  getWorkspacePaths: () => Promise<{ audioDirs: string[]; lyricsDirs: string[]; videoDirs?: string[] }>;
  getStatusSnapshot: () => {
    rebuildInProgress: boolean;
    rebuildProgress: RebuildProgressState;
    autoIndexInProgress: boolean;
    autoIndexPending: boolean;
    watcherReady: boolean;
    watchedPaths: string[];
    watcherError: string;
    lastLibraryChangeAt: number;
    lastIndexStartedAt: number;
    lastIndexFinishedAt: number;
    lastIndexSummary: IndexSummaryState | null;
  };
}

export interface SettingsRebuildStatusContext {
  getStatusSnapshot: () => {
    rebuildInProgress: boolean;
    rebuildProgress: RebuildProgressState;
  };
}

export interface SettingsLibraryContext {
  getRebuildInProgress: () => boolean;
  getAutoIndexInProgress: () => boolean;
  getAutoIndexPending: () => boolean;
  rebuildProgress: RebuildProgressState;
  setRebuildInProgress: (v: boolean) => void;
  setRuntimePaths: (audioDirs: string[], lyricsDirs: string[], videoDirs?: string[]) => void;
  saveSettingsJson: (audioDirs: string[], lyricsDirs: string[], videoDirs?: string[]) => Promise<void>;
  stopLibraryWatchers: () => void;
  launchLibraryRebuildTask: (audioDirs: string[], lyricsDirs: string[], videoDirs?: string[]) => void;
  scheduleAutoIndex: (reason: string) => void;
}

async function containsLrcFile(directory: string): Promise<boolean> {
  const queue: string[] = [directory];
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) {
      continue;
    }

    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const absolutePath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        queue.push(absolutePath);
        continue;
      }

      if (entry.isFile() && entry.name.toLowerCase().endsWith('.lrc')) {
        return true;
      }
    }
  }

  return false;
}

export async function handleSettingsGetRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: SettingsGetContext
): Promise<boolean> {
  if (req.url !== '/api/settings' || req.method != 'GET') {
    return false;
  }

  try {
    const { audioDirs, lyricsDirs, videoDirs } = await ctx.getWorkspacePaths();
    const snap = ctx.getStatusSnapshot();
    res.writeHead(200);
    res.end(
      JSON.stringify({
        audioDirs,
        lyricsDirs,
        // 未配视频目录时回空数组（开关关闭态），界面据此渲染空列表
        videoDirs: videoDirs ?? [],
        rebuildInProgress: snap.rebuildInProgress,
        rebuildProgress: snap.rebuildProgress,
        autoIndexInProgress: snap.autoIndexInProgress,
        autoIndexPending: snap.autoIndexPending,
        watcherReady: snap.watcherReady,
        watchedPaths: snap.watchedPaths,
        watcherError: snap.watcherError,
        lastLibraryChangeAt: snap.lastLibraryChangeAt,
        lastIndexStartedAt: snap.lastIndexStartedAt,
        lastIndexFinishedAt: snap.lastIndexFinishedAt,
        lastIndexSummary: snap.lastIndexSummary
      })
    );
  } catch (error) {
    console.error('Settings read error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Read settings failed' }));
  }

  return true;
}

export async function handleSettingsRebuildStatusRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: SettingsRebuildStatusContext
): Promise<boolean> {
  if (req.url !== '/api/settings/rebuild-status' || req.method !== 'GET') {
    return false;
  }

  try {
    const snap = ctx.getStatusSnapshot();
    res.writeHead(200);
    res.end(
      JSON.stringify({
        rebuildInProgress: snap.rebuildInProgress,
        rebuildProgress: snap.rebuildProgress
      })
    );
  } catch (error) {
    console.error('Rebuild status read error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Read rebuild status failed' }));
  }

  return true;
}

export async function handleSettingsLibraryRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: SettingsLibraryContext
): Promise<boolean> {
  if (req.url !== '/api/settings/library' || req.method !== 'POST') {
    return false;
  }

  if (ctx.getRebuildInProgress() || ctx.getAutoIndexInProgress()) {
    res.writeHead(409);
    res.end(JSON.stringify({ error: 'Index or rebuild in progress' }));
    return true;
  }

  try {
    const body = await parseJsonBody(req);
    const audioDirs = Array.isArray(body.audioDirs)
      ? body.audioDirs
          .filter((v): v is string => typeof v === 'string')
          .map((v) => v.trim())
          .filter((v) => v.length > 0)
      : [];
    const lyricsDirs = Array.isArray(body.lyricsDirs)
      ? body.lyricsDirs
          .filter((v): v is string => typeof v === 'string')
          .map((v) => v.trim())
          .filter((v) => v.length > 0)
      : [];
    const videoDirs = Array.isArray(body.videoDirs)
      ? body.videoDirs
          .filter((v): v is string => typeof v === 'string')
          .map((v) => v.trim())
          .filter((v) => v.length > 0)
      : [];

    if (audioDirs.length === 0) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: '至少需要一个音频文件夹' }));
      return true;
    }

    if (lyricsDirs.length === 0) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: '至少需要一个歌词文件夹' }));
      return true;
    }

    for (const dir of audioDirs) {
      if (!path.isAbsolute(dir)) {
        res.writeHead(400);
        res.end(JSON.stringify({ error: `音频路径必须是绝对路径: ${dir}` }));
        return true;
      }
      await access(dir);
    }
    for (const dir of lyricsDirs) {
      if (!path.isAbsolute(dir)) {
        res.writeHead(400);
        res.end(JSON.stringify({ error: `歌词路径必须是绝对路径: ${dir}` }));
        return true;
      }
      await access(dir);
    }

    let foundLrc = false;
    for (const dir of lyricsDirs) {
      if (await containsLrcFile(dir)) {
        foundLrc = true;
        break;
      }
    }
    if (!foundLrc) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: '歌词目录中未检测到 .lrc 歌词文件' }));
      return true;
    }

    // 视频目录只校验「绝对路径 + 可访问」，**不**校验扩展名与内容：
    // 配了空目录是合法的（开关开启但暂时没有片子），与歌词目录的 .lrc 校验刻意不同。
    for (const dir of videoDirs) {
      if (!path.isAbsolute(dir)) {
        res.writeHead(400);
        res.end(JSON.stringify({ error: `视频路径必须是绝对路径: ${dir}` }));
        return true;
      }
      await access(dir);
    }

    ctx.setRuntimePaths(audioDirs, lyricsDirs, videoDirs);
    await ctx.saveSettingsJson(audioDirs, lyricsDirs, videoDirs);

    ctx.rebuildProgress.totalSongs = 0;
    ctx.rebuildProgress.processedSongs = 0;
    ctx.rebuildProgress.failedSongs = 0;
    ctx.rebuildProgress.currentSongId = '';
    ctx.rebuildProgress.message = '准备重建索引...';
    ctx.rebuildProgress.completed = false;
    ctx.rebuildProgress.startedAt = Date.now();
    ctx.rebuildProgress.finishedAt = 0;
    ctx.setRebuildInProgress(true);

    ctx.stopLibraryWatchers();
    ctx.launchLibraryRebuildTask(audioDirs, lyricsDirs, videoDirs);
    if (ctx.getAutoIndexPending()) {
      ctx.scheduleAutoIndex('settings-save-after-rebuild');
    }

    res.writeHead(200);
    res.end(JSON.stringify({ success: true, audioDirs, lyricsDirs, videoDirs }));
  } catch (error) {
    console.error('Library settings update error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: error instanceof Error ? error.message : '更新路径失败' }));
  }

  return true;
}
