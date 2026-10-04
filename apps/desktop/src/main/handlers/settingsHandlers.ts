import type { IncomingMessage, ServerResponse } from 'node:http';

import type { TtsSettings, TtsSettingsPatch } from '@shared/types/tts.js';
import { validateLibraryPaths } from '../services/workspaceConfig.js';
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
    /** 收尾后台链状态（ADR-0042 修订注记）：观测面，失败不静默。 */
    backgroundPhase: {
      active: boolean;
      step: 'reproject' | 'backfill' | 'enrich' | null;
      startedAt: number;
      stepStartedAt: number;
      lastError: string;
      lastFinishedAt: number;
    };
  };
}

export interface SettingsRebuildStatusContext {
  getStatusSnapshot: () => {
    rebuildInProgress: boolean;
    rebuildProgress: RebuildProgressState;
  };
}

/**
 * 设置页「保存并重建」的依赖面（ADR-0038 决策 4）。
 *
 * 路径校验（含歌词目录遍历）在 `workspaceConfig.validateLibraryPaths`，
 * 保存与重建编排在 `libraryIndexer.requestRebuild` —— 本层只解析请求体并写响应。
 */
export interface SettingsLibraryContext {
  getRebuildInProgress: () => boolean;
  getAutoIndexInProgress: () => boolean;
  requestRebuild: (paths: { audioDirs: string[]; lyricsDirs: string[]; videoDirs: string[] }) => Promise<void>;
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
        lastIndexSummary: snap.lastIndexSummary,
        backgroundPhase: snap.backgroundPhase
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
    const normalizeDirs = (value: unknown): string[] =>
      Array.isArray(value)
        ? value
            .filter((item): item is string => typeof item === 'string')
            .map((item) => item.trim())
            .filter((item) => item.length > 0)
        : [];

    const audioDirs = normalizeDirs(body.audioDirs);
    const lyricsDirs = normalizeDirs(body.lyricsDirs);
    const videoDirs = normalizeDirs(body.videoDirs);

    // 策略（非空 / 绝对路径 / 可访问 / 歌词目录须含 .lrc / 视频目录豁免）在 service 侧；
    // 逐条文案是前端契约，见 `validateLibraryPaths`。
    const validation = await validateLibraryPaths({ audioDirs, lyricsDirs, videoDirs });
    if (!validation.ok) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: validation.message }));
      return true;
    }

    await ctx.requestRebuild({ audioDirs, lyricsDirs, videoDirs });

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
