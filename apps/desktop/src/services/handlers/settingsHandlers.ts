import type { IncomingMessage, ServerResponse } from 'node:http';
import { access, readdir } from 'node:fs/promises';
import path from 'node:path';
import Database from 'better-sqlite3';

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
  getWorkspacePaths: () => Promise<{ audioDirs: string[]; lyricsDirs: string[]; jmdictDbPath: string }>;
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
  setRuntimePaths: (audioDirs: string[], lyricsDirs: string[]) => void;
  saveSettingsJson: (audioDirs: string[], lyricsDirs: string[]) => Promise<void>;
  stopLibraryWatchers: () => void;
  launchLibraryRebuildTask: (audioDirs: string[], lyricsDirs: string[]) => void;
  scheduleAutoIndex: (reason: string) => void;
}

export interface SettingsDictionaryContext {
  getRebuildInProgress: () => boolean;
  getAutoIndexInProgress: () => boolean;
  setRuntimeJmdictDbPath: (jmdictDbPath: string) => void;
  initializeServices: () => Promise<void>;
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

function validateDictionaryDatabase(filePath: string): void {
  let db: Database.Database | undefined;
  try {
    db = new Database(filePath, { readonly: true, fileMustExist: true });
    const tableRow = db
      .prepare(
        `
          SELECT name
          FROM sqlite_master
          WHERE type = 'table' AND name IN ('jmdict', 'jmdict_examples')
          ORDER BY CASE name WHEN 'jmdict' THEN 0 ELSE 1 END
          LIMIT 1
        `
      )
      .get() as { name?: string } | undefined;

    const tableName = tableRow?.name;
    if (!tableName) {
      throw new Error('数据库中未找到 jmdict 或 jmdict_examples 表');
    }

    const columns = db.prepare(`PRAGMA table_info(${tableName});`).all() as Array<{ name: string }>;
    const hasTermColumn = columns.some((column) => ['japanese', 'kanji', 'kana'].includes(column.name));
    const hasGlossColumn = columns.some((column) => ['gloss', 'english'].includes(column.name));

    if (!hasTermColumn || !hasGlossColumn) {
      throw new Error('词典数据库缺少当前应用所需的词条或释义列');
    }
  } finally {
    db?.close();
  }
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
    const { audioDirs, lyricsDirs, jmdictDbPath } = await ctx.getWorkspacePaths();
    const snap = ctx.getStatusSnapshot();
    res.writeHead(200);
    res.end(
      JSON.stringify({
        audioDirs,
        lyricsDirs,
        jmdictDbPath,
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

export async function handleSettingsDictionaryRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: SettingsDictionaryContext
): Promise<boolean> {
  if (req.url !== '/api/settings/dictionary' || req.method !== 'POST') {
    return false;
  }

  if (ctx.getRebuildInProgress() || ctx.getAutoIndexInProgress()) {
    res.writeHead(409);
    res.end(JSON.stringify({ error: 'Index or rebuild in progress' }));
    return true;
  }

  try {
    const body = await parseJsonBody(req);
    const jmdictDbPath = typeof body.jmdictDbPath === 'string' ? body.jmdictDbPath.trim() : '';

    if (!jmdictDbPath || !path.isAbsolute(jmdictDbPath)) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'jmdictDbPath must be an absolute path' }));
      return true;
    }

    await access(jmdictDbPath);
    validateDictionaryDatabase(jmdictDbPath);
    ctx.setRuntimeJmdictDbPath(jmdictDbPath);
    await ctx.initializeServices();

    res.writeHead(200);
    res.end(JSON.stringify({ success: true, jmdictDbPath }));
  } catch (error) {
    console.error('Dictionary settings update error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: error instanceof Error ? error.message : '更新词典数据库路径失败' }));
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

    // Validate every path is absolute and accessible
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

    // Check that at least one lyrics dir contains a .lrc file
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

    // Persist to settings.json
    await ctx.saveSettingsJson(audioDirs, lyricsDirs);

    ctx.stopLibraryWatchers();
    ctx.setRebuildInProgress(true);
    ctx.setRuntimePaths(audioDirs, lyricsDirs);
    ctx.launchLibraryRebuildTask(audioDirs, lyricsDirs);

    res.writeHead(202);
    res.end(JSON.stringify({ accepted: true, audioDirs, lyricsDirs }));
  } catch (error) {
    console.error('Settings update/rebuild error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: '更新路径并重建失败' }));
  }

  return true;
}
