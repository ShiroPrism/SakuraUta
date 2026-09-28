import type { IncomingMessage, ServerResponse } from 'node:http';
import { access, readdir } from 'node:fs/promises';
import path from 'node:path';

import type { TtsSettings, TtsSettingsPatch } from '@shared/types/tts.js';
import { PayloadTooLargeError, parseJsonBody } from './httpBody.js';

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
  /** TTS 设置（settings.json `tts` 节归一化形状）；随 `/api/settings` 一并下发。 */
  getTtsSettings: () => Promise<TtsSettings>;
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
    const tts = await ctx.getTtsSettings();
    const snap = ctx.getStatusSnapshot();
    res.writeHead(200);
    res.end(
      JSON.stringify({
        audioDirs,
        lyricsDirs,
        // 未配视频目录时回空数组（开关关闭态），界面据此渲染空列表
        videoDirs: videoDirs ?? [],
        tts,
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

export interface SettingsTtsContext {
  saveTtsSettings: (patch: TtsSettingsPatch) => Promise<TtsSettings>;
}

const TTS_SPEED_MIN = 0.5;
const TTS_SPEED_MAX = 2.0;
const SETTINGS_TTS_MAX_BODY_BYTES = 8 * 1024;

/**
 * POST /api/settings/tts —— TTS 设置的写入（patch 语义，任意子集）。
 *
 * 独立于 `/api/settings/library`：TTS 是界面偏好级配置，**不触发重建**，
 * 也不受「重建进行中 409」约束；settings.json schema 只增字段不动既有键。
 */
export async function handleSettingsTtsRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: SettingsTtsContext
): Promise<boolean> {
  if (req.url !== '/api/settings/tts' || req.method !== 'POST') {
    return false;
  }

  try {
    const body = await parseJsonBody(req, SETTINGS_TTS_MAX_BODY_BYTES);
    const patch: TtsSettingsPatch = {};

    if (body.enginePath !== undefined) {
      if (typeof body.enginePath !== 'string') {
        res.writeHead(400);
        res.end(JSON.stringify({ error: 'enginePath must be a string' }));
        return true;
      }
      patch.enginePath = body.enginePath.trim();
    }
    if (body.voiceId !== undefined) {
      if (typeof body.voiceId !== 'string') {
        res.writeHead(400);
        res.end(JSON.stringify({ error: 'voiceId must be a string' }));
        return true;
      }
      patch.voiceId = body.voiceId.trim();
    }
    if (body.speed !== undefined) {
      if (typeof body.speed !== 'number' || !Number.isFinite(body.speed)) {
        res.writeHead(400);
        res.end(JSON.stringify({ error: 'speed must be a finite number' }));
        return true;
      }
      if (body.speed < TTS_SPEED_MIN || body.speed > TTS_SPEED_MAX) {
        res.writeHead(400);
        res.end(JSON.stringify({ error: `speed must be between ${TTS_SPEED_MIN} and ${TTS_SPEED_MAX}` }));
        return true;
      }
      patch.speed = body.speed;
    }

    if (Object.keys(patch).length === 0) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: '至少提供一个字段：enginePath / voiceId / speed' }));
      return true;
    }

    const tts = await ctx.saveTtsSettings(patch);
    res.writeHead(200);
    res.end(JSON.stringify({ success: true, tts }));
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      res.writeHead(413);
      res.end(JSON.stringify({ error: error.message }));
      return true;
    }
    if (error instanceof SyntaxError) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'malformed JSON body' }));
      return true;
    }
    console.error('TTS settings update error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: error instanceof Error ? error.message : '更新 TTS 设置失败' }));
  }

  return true;
}
