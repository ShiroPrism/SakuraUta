import type { IncomingMessage, ServerResponse } from 'node:http';
import { access, readdir } from 'node:fs/promises';
import path from 'node:path';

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
  getWorkspacePaths: () => Promise<{ audioDir: string; lyricsDir: string; samePath: boolean }>;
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

export interface SettingsLibraryContext {
  getRebuildInProgress: () => boolean;
  getAutoIndexInProgress: () => boolean;
  getAutoIndexPending: () => boolean;
  rebuildProgress: RebuildProgressState;
  setRebuildInProgress: (v: boolean) => void;
  setRuntimePaths: (audioDir: string, lyricsDir: string, samePath: boolean) => void;
  stopLibraryWatchers: () => void;
  runRebuildWithPaths: (audioDir: string, lyricsDir: string, samePath: boolean) => Promise<void>;
  initializeServices: () => Promise<void>;
  startLibraryWatchers: (audioDir: string, lyricsDir: string) => Promise<void>;
  scheduleAutoIndex: (reason: string) => void;
}

async function parseJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  const raw = Buffer.concat(chunks).toString('utf-8').trim();
  if (!raw) {
    return {};
  }

  return JSON.parse(raw) as Record<string, unknown>;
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
  if (req.url !== '/api/settings' || req.method !== 'GET') {
    return false;
  }

  try {
    const { audioDir, lyricsDir, samePath } = await ctx.getWorkspacePaths();
    const snap = ctx.getStatusSnapshot();
    res.writeHead(200);
    res.end(
      JSON.stringify({
        audioDir,
        lyricsDir,
        samePath,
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
    const audioDir = typeof body.audioDir === 'string' ? body.audioDir.trim() : '';
    const samePath = typeof body.samePath === 'boolean' ? body.samePath : true;
    const lyricsDirRaw = typeof body.lyricsDir === 'string' ? body.lyricsDir.trim() : '';
    const lyricsDir = samePath ? audioDir : lyricsDirRaw;

    if (!audioDir || !path.isAbsolute(audioDir)) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'audioDir must be an absolute path' }));
      return true;
    }

    if (!lyricsDir || !path.isAbsolute(lyricsDir)) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'lyricsDir must be an absolute path' }));
      return true;
    }

    await access(audioDir);
    await access(lyricsDir);
    const hasLrc = await containsLrcFile(lyricsDir);
    if (!hasLrc) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: '目录中未检测到 .lrc 歌词文件' }));
      return true;
    }

    ctx.stopLibraryWatchers();
    ctx.setRebuildInProgress(true);
    ctx.setRuntimePaths(audioDir, lyricsDir, samePath);
    await ctx.runRebuildWithPaths(audioDir, lyricsDir, samePath);
    await ctx.initializeServices();
    await ctx.startLibraryWatchers(audioDir, lyricsDir);

    ctx.rebuildProgress.completed = true;
    ctx.rebuildProgress.message = '重建完成';
    ctx.rebuildProgress.finishedAt = Date.now();

    res.writeHead(200);
    res.end(JSON.stringify({ success: true, audioDir, lyricsDir, samePath }));
  } catch (error) {
    console.error('Settings update/rebuild error:', error);
    ctx.rebuildProgress.completed = true;
    ctx.rebuildProgress.message = `重建失败：${error instanceof Error ? error.message : '未知错误'}`;
    ctx.rebuildProgress.finishedAt = Date.now();
    res.writeHead(500);
    res.end(JSON.stringify({ error: '更新路径并重建失败' }));
  } finally {
    ctx.setRebuildInProgress(false);
    if (ctx.getAutoIndexPending()) {
      ctx.scheduleAutoIndex('rebuild-finished');
    }
  }

  return true;
}
