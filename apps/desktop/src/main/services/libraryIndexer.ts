import path from 'node:path';
import { watch, type FSWatcher } from 'node:fs';
import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';

import { closeReadOnlyDbs, clearPathCaches } from './fileResolver.js';
import { emitLibraryUpdated } from './libraryEvents.js';
import {
  commitTokenizerDictionaryEffective,
  findWorkspaceRoot,
  getWorkspacePaths,
  resolveDesiredJaDictKind
} from './workspaceConfig.js';
import { initializeServices } from './searchRuntime.js';

// arch-gate:allow-no-child-process 现状：索引族仍以 `pnpm --filter @okashi/cli` 子进程执行（审计 A-01/A-02）。
// 由 C1（.trellis/tasks/09-29-index-in-worker）改为 worker_thread 内执行后删除本豁免。
export interface IndexSummaryState {
  scannedSongs: number;
  indexedSongs: number;
  skippedSongs: number;
  removedSongs: number;
  failedSongs: number;
  durationMs: number;
}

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

let rebuildInProgress = false;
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
const AUTO_INDEX_DEBOUNCE_MS = 2000;
/** 触发自动索引的文件扩展名：歌词/音频 + 视频/字幕（ADR-0027 §4）。 */
const WATCHED_FILE_EXTENSIONS = new Set([
  '.lrc',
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
  '.srt'
]);
const libraryWatchers: FSWatcher[] = [];
const rebuildProgress: RebuildProgressState = {
  totalSongs: 0,
  processedSongs: 0,
  failedSongs: 0,
  currentSongId: '',
  message: '',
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

async function runIncrementalIndexWithPaths(
  audioDirs: string[],
  lyricsDirs: string[],
  videoDirs?: string[]
): Promise<{
  scannedSongs: number;
  indexedSongs: number;
  skippedSongs: number;
  removedSongs: number;
  failedSongs: number;
  durationMs: number;
}> {
  const workspaceRoot = await findWorkspaceRoot(process.cwd());
  const startedAt = Date.now();
  const resolvedVideoDirs = await resolveVideoDirs(videoDirs);
  let parsedSummary: {
    scannedSongs: number;
    indexedSongs: number;
    skippedSongs: number;
    removedSongs: number;
    failedSongs: number;
  } | null = null;
  const jaDictKind = await resolveDesiredJaDictKind();

  await new Promise<void>((resolve, reject) => {
    const isWindows = process.platform === 'win32';
    const command = isWindows ? process.env.ComSpec || 'cmd.exe' : 'pnpm';
    const args = isWindows
      ? ['/d', '/s', '/c', 'pnpm --filter @okashi/cli start index']
      : ['--filter', '@okashi/cli', 'start', 'index'];

    // ADR-0016：不再强制注入并发默认值——未设置 OKASHI_SCAN_CONCURRENCY /
    // OKASHI_PROCESS_CONCURRENCY 时让 indexer 的串行默认值（1）生效
    // （慢速 U 盘友好）；用户显式设置的值经 ...process.env 自然透传。
    const child = spawn(command, args, {
      cwd: workspaceRoot,
      windowsHide: true,
      env: {
        ...process.env,
        OKASHI_AUDIO_DIR: audioDirs.join(path.delimiter),
        OKASHI_LYRICS_DIR: lyricsDirs.join(path.delimiter),
        OKASHI_VIDEO_DIR: resolvedVideoDirs.join(path.delimiter),
        // 增量索引同样要分词，词典选择必须与重建保持一致（ADR-0020）。
        OKASHI_TOKENIZER_DICT_JA: jaDictKind,
        OKASHI_COMMIT_EVERY_SONGS: process.env.OKASHI_COMMIT_EVERY_SONGS || '50'
      },
      stdio: 'pipe'
    });

    child.stdout?.on('data', (chunk: Buffer) => {
      const text = chunk.toString();
      for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) {
          continue;
        }

        console.log(`[index] ${trimmed}`);
        const marker = '[okashi-index-summary] ';
        const markerIndex = trimmed.indexOf(marker);
        if (markerIndex < 0) {
          continue;
        }

        const payload = trimmed.slice(markerIndex + marker.length);
        try {
          const parsed = JSON.parse(payload) as {
            scannedSongs?: number;
            indexedSongs?: number;
            skippedSongs?: number;
            removedSongs?: number;
            failedSongs?: number;
          };

          parsedSummary = {
            scannedSongs: Number(parsed.scannedSongs ?? 0),
            indexedSongs: Number(parsed.indexedSongs ?? 0),
            skippedSongs: Number(parsed.skippedSongs ?? 0),
            removedSongs: Number(parsed.removedSongs ?? 0),
            failedSongs: Number(parsed.failedSongs ?? 0)
          };
        } catch {
          // ignore malformed marker payload
        }
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      console.error(`[index] ${chunk.toString().trim()}`);
    });

    child.on('error', (error) => {
      reject(error);
    });

    child.on('exit', (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`index exited with code ${code}`));
    });
  });

  const durationMs = Date.now() - startedAt;
  const summary = parsedSummary ?? {
    scannedSongs: 0,
    indexedSongs: 0,
    skippedSongs: 0,
    removedSongs: 0,
    failedSongs: 0
  };

  return {
    scannedSongs: summary.scannedSongs,
    indexedSongs: summary.indexedSongs,
    skippedSongs: summary.skippedSongs,
    removedSongs: summary.removedSongs,
    failedSongs: summary.failedSongs,
    durationMs
  };
}

async function triggerAutoIndexNow(): Promise<void> {
  if (autoIndexInProgress || rebuildInProgress || !autoIndexPending) {
    return;
  }

  autoIndexPending = false;
  autoIndexInProgress = true;
  lastIndexStartedAt = Date.now();

  try {
    const { audioDirs, lyricsDirs, videoDirs } = await getWorkspacePaths();
    const summary = await runIncrementalIndexWithPaths(audioDirs, lyricsDirs, videoDirs);
    await initializeServices();
    // Clear cached paths — incremental index may have added/removed/changed songs.
    clearPathCaches();
    lastIndexSummary = summary;
    watcherError = '';
    // 曲库数据已变（ADR-0016）：通知 renderer 自动刷新歌曲列表（ADR-0018：带版本号）。
    emitLibraryUpdated('index');
    // Fire-and-forget: backfill durations for newly indexed songs in the background.
    void triggerBackfillDurations(audioDirs, lyricsDirs, videoDirs);
    // Fire-and-forget: two-phase ingestion phase 2 — replace fallback tokens
    // with real tokens in the background (ADR-0007).
    void triggerEnrichTokens(audioDirs, lyricsDirs, videoDirs);
  } catch (error) {
    watcherError = `自动增量索引失败：${error instanceof Error ? error.message : '未知错误'}`;
    console.error(watcherError);
  } finally {
    autoIndexInProgress = false;
    lastIndexFinishedAt = Date.now();
    if (autoIndexPending && !rebuildInProgress) {
      scheduleAutoIndex('pending-change');
    }
  }
}

/**
 * Fire-and-forget: spawn the CLI `backfill-durations` subprocess to fill in
 * duration_sec for songs that were indexed without it. Runs entirely off the
 * main-process event loop — see ADR-004.
 */
async function triggerBackfillDurations(
  audioDirs: string[],
  lyricsDirs: string[],
  videoDirs?: string[]
): Promise<void> {
  const workspaceRoot = await findWorkspaceRoot(process.cwd());
  const resolvedVideoDirs = await resolveVideoDirs(videoDirs);
  const isWindows = process.platform === 'win32';
  const command = isWindows ? process.env.ComSpec || 'cmd.exe' : 'pnpm';
  const args = isWindows
    ? ['/d', '/s', '/c', 'pnpm --filter @okashi/cli start backfill-durations']
    : ['--filter', '@okashi/cli', 'start', 'backfill-durations'];

  const child = spawn(command, args, {
    cwd: workspaceRoot,
    windowsHide: true,
    env: {
      ...process.env,
      OKASHI_AUDIO_DIR: audioDirs.join(path.delimiter),
      OKASHI_LYRICS_DIR: lyricsDirs.join(path.delimiter),
      OKASHI_VIDEO_DIR: resolvedVideoDirs.join(path.delimiter),
      OKASHI_COMMIT_EVERY_SONGS: process.env.OKASHI_COMMIT_EVERY_SONGS || '50'
    },
    stdio: 'pipe'
  });

  child.stdout?.on('data', (chunk: Buffer) => {
    const text = chunk.toString();
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed) {
        console.log(`[backfill] ${trimmed}`);
      }
    }
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    console.error(`[backfill] ${chunk.toString().trim()}`);
  });
  child.on('error', (err: Error) => {
    console.error(`[backfill] subprocess error: ${err.message}`);
  });
  child.on('exit', (code: number | null) => {
    console.log(`[backfill] subprocess exited with code ${code}`);
    if (code === 0) {
      // 时长已回填（ADR-0016）：歌曲列表的 duration 列需要刷新。
      emitLibraryUpdated();
    }
  });
}

/**
 * Fire-and-forget: spawn the CLI `enrich-tokens` subprocess to replace
 * fallback tokens with real tokens in the background (two-phase
 * ingestion, ADR-0007; engine: lindera, ADR-0008). Runs entirely off the main-process event loop.
 */
async function triggerEnrichTokens(audioDirs: string[], lyricsDirs: string[], videoDirs?: string[]): Promise<void> {
  const workspaceRoot = await findWorkspaceRoot(process.cwd());
  const resolvedVideoDirs = await resolveVideoDirs(videoDirs);
  const isWindows = process.platform === 'win32';
  const command = isWindows ? process.env.ComSpec || 'cmd.exe' : 'pnpm';
  const args = isWindows
    ? ['/d', '/s', '/c', 'pnpm --filter @okashi/cli start enrich-tokens']
    : ['--filter', '@okashi/cli', 'start', 'enrich-tokens'];
  // 富化会把缓存/兜底 token 换成真 token，词典不同则结果不同，必须与重建一致（ADR-0020）。
  const jaDictKind = await resolveDesiredJaDictKind();

  const child = spawn(command, args, {
    cwd: workspaceRoot,
    windowsHide: true,
    env: {
      ...process.env,
      OKASHI_AUDIO_DIR: audioDirs.join(path.delimiter),
      OKASHI_LYRICS_DIR: lyricsDirs.join(path.delimiter),
      OKASHI_VIDEO_DIR: resolvedVideoDirs.join(path.delimiter),
      // 富化会把缓存/兜底 token 换成真 token，词典不同则结果不同。
      OKASHI_TOKENIZER_DICT_JA: jaDictKind
    },
    stdio: 'pipe'
  });

  child.stdout?.on('data', (chunk: Buffer) => {
    const text = chunk.toString();
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed) {
        console.log(`[enrich] ${trimmed}`);
      }
    }
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    console.error(`[enrich] ${chunk.toString().trim()}`);
  });
  child.on('error', (err: Error) => {
    console.error(`[enrich] subprocess error: ${err.message}`);
  });
  child.on('exit', (code: number | null) => {
    console.log(`[enrich] subprocess exited with code ${code}`);
    if (code === 0) {
      // ADR-0018：phase-2 把兜底 token 换成真实 token，词频统计口径随之变化
      // （兜底 token 的 pos='unknown' 本就不计入），此前不发事件会让统计页
      // 长时间停留在富化前的口径。此处补齐事件通知。
      emitLibraryUpdated('enrich');
    }
  });
}

export function scheduleAutoIndex(reason: string): void {
  autoIndexPending = true;
  lastLibraryChangeAt = Date.now();

  if (rebuildInProgress) {
    return;
  }

  clearAutoIndexDebounceTimer();
  autoIndexDebounceTimer = setTimeout(() => {
    void triggerAutoIndexNow();
  }, AUTO_INDEX_DEBOUNCE_MS);

  console.log(`[watch] change queued (${reason})`);
}

export async function startLibraryWatchers(
  audioDirs: string[],
  lyricsDirs: string[],
  videoDirs?: string[]
): Promise<void> {
  stopLibraryWatchers();

  // videoDirs 走同一个取数口：启动路径（main/index.ts）只传前两个数组，
  // 若不在这里回落，用户配好的视频目录永远不会被监听，字幕/视频改动不触发增量索引。
  const resolvedVideoDirs = await resolveVideoDirs(videoDirs);
  const watchTargets = [
    ...new Set([...audioDirs, ...lyricsDirs, ...resolvedVideoDirs].map((item) => path.resolve(item)))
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

async function runRebuildWithPaths(audioDirs: string[], lyricsDirs: string[], videoDirs?: string[]): Promise<void> {
  const workspaceRoot = await findWorkspaceRoot(process.cwd());
  // 视频目录的取数口与增量索引同源（resolveVideoDirs）：接线层没透传时回落到
  // settings.json。CLI 不读 data/settings.json，少了这个环境变量视频条目永远建不出来。
  const resolvedVideoDirs = await resolveVideoDirs(videoDirs);
  rebuildProgress.totalSongs = 0;
  rebuildProgress.processedSongs = 0;
  rebuildProgress.failedSongs = 0;
  rebuildProgress.currentSongId = '';
  rebuildProgress.message = '准备重建索引';
  rebuildProgress.completed = false;
  rebuildProgress.startedAt = Date.now();
  rebuildProgress.finishedAt = 0;

  // 解析要在 Promise 执行器之外做（执行器不是 async 函数）。
  // 传**期望值**：重建的目的就是把用户选中的词典建成生效值。
  const jaDictKind = await resolveDesiredJaDictKind();

  await new Promise<void>((resolve, reject) => {
    const REBUILD_TIMEOUT_MS = 2 * 60 * 60 * 1000;
    const isWindows = process.platform === 'win32';
    const command = isWindows ? process.env.ComSpec || 'cmd.exe' : 'pnpm';
    const args = isWindows
      ? ['/d', '/s', '/c', 'pnpm --filter @okashi/cli start rebuild']
      : ['--filter', '@okashi/cli', 'start', 'rebuild'];

    const child = spawn(command, args, {
      cwd: workspaceRoot,
      windowsHide: true,
      env: {
        ...process.env,
        OKASHI_AUDIO_DIR: audioDirs.join(path.delimiter),
        OKASHI_LYRICS_DIR: lyricsDirs.join(path.delimiter),
        OKASHI_VIDEO_DIR: resolvedVideoDirs.join(path.delimiter),
        // CLI 不读 data/settings.json：不显式传下去，子进程会按默认 IPADIC 重建，
        // 而主进程按新词典查询——静默错配（ADR-0020）。
        OKASHI_TOKENIZER_DICT_JA: jaDictKind,
        OKASHI_COMMIT_EVERY_SONGS: process.env.OKASHI_COMMIT_EVERY_SONGS || '50'
      },
      stdio: 'pipe'
    });

    let settled = false;
    const finish = (error?: Error) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);
      if (error) {
        reject(error);
        return;
      }
      resolve();
    };

    const timeout = setTimeout(() => {
      child.kill();
      finish(new Error('rebuild timeout'));
    }, REBUILD_TIMEOUT_MS);

    child.stdout?.on('data', (chunk: Buffer) => {
      const text = chunk.toString();
      for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) {
          continue;
        }
        console.log(`[rebuild] ${trimmed}`);

        const marker = '[okashi-progress] ';
        const markerIndex = trimmed.indexOf(marker);
        if (markerIndex >= 0) {
          const payload = trimmed.slice(markerIndex + marker.length);
          try {
            const progress = JSON.parse(payload) as {
              totalSongs?: number;
              processedSongs?: number;
              failedSongs?: number;
              currentSongId?: string;
              message?: string;
              completed?: boolean;
            };

            rebuildProgress.totalSongs = Number(progress.totalSongs ?? rebuildProgress.totalSongs);
            rebuildProgress.processedSongs = Number(progress.processedSongs ?? rebuildProgress.processedSongs);
            rebuildProgress.failedSongs = Number(progress.failedSongs ?? rebuildProgress.failedSongs);
            rebuildProgress.currentSongId = String(progress.currentSongId ?? rebuildProgress.currentSongId);
            rebuildProgress.message = String(progress.message ?? rebuildProgress.message);
            rebuildProgress.completed = Boolean(progress.completed ?? rebuildProgress.completed);
          } catch {
            // ignore malformed progress payload
          }
        }
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      console.error(`[rebuild] ${chunk.toString().trim()}`);
    });

    child.on('error', (error) => {
      finish(error);
    });

    child.on('exit', (code) => {
      if (code === 0) {
        finish();
        return;
      }
      finish(new Error(`rebuild exited with code ${code}`));
    });
  });
}

export function launchLibraryRebuildTask(audioDirs: string[], lyricsDirs: string[], videoDirs?: string[]): void {
  void (async () => {
    try {
      await runRebuildWithPaths(audioDirs, lyricsDirs, videoDirs);
      // 重建成功 → 把"期望值"固化为"生效值"，此后查询侧与索引侧都是新词典。
      // 必须在 initializeServices 之前：它按生效值构造分析器（ADR-0020）。
      // 重建失败则走 catch，生效值保持旧值，查询侧继续与旧索引同源。
      await commitTokenizerDictionaryEffective();
      await initializeServices();
      // Clear cached paths and DB connections — rebuild may have changed song_state rows.
      clearPathCaches();
      closeReadOnlyDbs();
      await startLibraryWatchers(audioDirs, lyricsDirs, videoDirs);

      rebuildProgress.completed = true;
      rebuildProgress.message = '重建完成';
      rebuildProgress.finishedAt = Date.now();
      // 曲库整体重建完成（ADR-0016）：通知 renderer 自动刷新歌曲列表（ADR-0018：带版本号）。
      emitLibraryUpdated('rebuild');
      // Fire-and-forget: phase-2 enrichment after rebuild (ADR-0007).
      void triggerEnrichTokens(audioDirs, lyricsDirs, videoDirs);
    } catch (error) {
      console.error('Settings update/rebuild error:', error);
      rebuildProgress.completed = true;
      rebuildProgress.message = `重建失败：${error instanceof Error ? error.message : '未知错误'}`;
      rebuildProgress.finishedAt = Date.now();
    } finally {
      rebuildInProgress = false;
      if (autoIndexPending) {
        scheduleAutoIndex('rebuild-finished');
      }
    }
  })();
}

export function getStatusSnapshot() {
  return {
    rebuildInProgress,
    rebuildProgress,
    autoIndexInProgress,
    autoIndexPending,
    watcherReady,
    watchedPaths,
    watcherError,
    lastLibraryChangeAt,
    lastIndexStartedAt,
    lastIndexFinishedAt,
    lastIndexSummary
  };
}

export function getRebuildStatusSnapshot() {
  return {
    rebuildInProgress,
    rebuildProgress
  };
}

export function setRebuildInProgress(value: boolean): void {
  rebuildInProgress = value;
}

export function setWatcherError(value: string): void {
  watcherError = value;
}
