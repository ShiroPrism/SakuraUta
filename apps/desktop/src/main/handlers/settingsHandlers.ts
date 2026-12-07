import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  TTS_ENGINES_BY_LANGUAGE,
  TTS_LANGUAGES,
  isTtsEngineId,
  isTtsLanguage,
  type TtsEngineId,
  type TtsLanguageSettings,
  type TtsSettings,
  type TtsSettingsPatch
} from '@shared/types/tts.js';
import type { OnlineServicesSettings, OnlineServicesSettingsPatch } from '@shared/types/onlineServices.js';
import { isUiLocale, type UiLocale, type UiSettings, type UiSettingsPatch } from '@shared/types/locale.js';
import type { WebDavConnectionView, WebDavRootUpdateInput } from '@shared/types/webdav.js';
import type { LibraryApplyResult } from '../services/libraryIndexer.js';
import { validateLibraryPaths } from '../services/workspaceConfig.js';
import { parseWebDavRootUpdates } from '../services/webDavConnectionRules.js';
import { WebDavValidationError } from '../services/webDavValidationError.js';
import { PayloadTooLargeError, parseJsonBody } from './httpBody.js';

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
  getWorkspacePaths: () => Promise<{
    audioDirs: string[];
    lyricsDirs: string[];
    videoDirs?: string[];
    subtitleDirs?: string[];
  }>;
  /** TTS 设置（settings.json `tts` 节归一化形状）；随 `/api/settings` 一并下发。 */
  getTtsSettings: () => Promise<TtsSettings>;
  /** 外链音源偏好与在线歌单可见性（ADR-0080）；随 `/api/settings` 一并下发。 */
  getOnlineServicesSettings?: () => Promise<OnlineServicesSettings>;
  /** 界面语言与简繁内容转换偏好；随 `/api/settings` 一并下发。 */
  getUiSettings?: () => Promise<UiSettings>;
  getWebDavConnections: () => Promise<WebDavConnectionView[]>;
  getStatusSnapshot: () => {
    rebuildInProgress: boolean;
    startupCheckInProgress?: boolean;
    rebuildProgress: RebuildProgressState;
    indexProgress?: RebuildProgressState;
    autoIndexInProgress: boolean;
    autoIndexPending: boolean;
    watcherReady: boolean;
    watchedPaths: string[];
    watcherError: string;
    lastLibraryChangeAt: number;
    lastIndexStartedAt: number;
    lastIndexFinishedAt: number;
    lastIndexSummary: IndexSummaryState | null;
    lastIndexError: string;
    indexDeferredReason: '' | 'dictionary-rebuild-required';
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
    startupCheckInProgress?: boolean;
    rebuildProgress: RebuildProgressState;
    indexProgress?: RebuildProgressState;
    indexInProgress: boolean;
    indexPending: boolean;
    indexDeferredReason: '' | 'dictionary-rebuild-required';
    lastIndexSummary: IndexSummaryState | null;
    lastIndexError: string;
  };
}

/**
 * 设置页「保存并索引」的依赖面（ADR-0038 决策 4 / ADR-0068）。
 *
 * 路径校验（含歌词目录遍历）在 `workspaceConfig.validateLibraryPaths`，
 * 保存与增量索引编排在 `libraryIndexer.requestLibraryApply` —— 本层只解析请求体并写响应。
 */
export interface SettingsLibraryContext {
  getRebuildInProgress: () => boolean;
  requestLibraryApply: (paths: {
    audioDirs: string[];
    lyricsDirs: string[];
    videoDirs: string[];
    subtitleDirs: string[];
    webdavConnections?: WebDavRootUpdateInput[];
  }) => Promise<LibraryApplyResult>;
}

/** 分词词典页「索引维护」的依赖面（ADR-0068）：全量重建是显式维护动作。 */
export interface SettingsRebuildContext {
  getRebuildInProgress: () => boolean;
  getAutoIndexInProgress: () => boolean;
  requestRebuildCurrent: () => Promise<void>;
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
    const { audioDirs, lyricsDirs, videoDirs, subtitleDirs } = await ctx.getWorkspacePaths();
    const tts = await ctx.getTtsSettings();
    const onlineServices: OnlineServicesSettings = ctx.getOnlineServicesSettings
      ? await ctx.getOnlineServicesSettings()
      : { externalAudioPreference: 'youtube', showOnlinePlaylists: false };
    const uiSettings: UiSettings = ctx.getUiSettings
      ? await ctx.getUiSettings()
      : { locale: 'zh-CN', convertSimplifiedContentToTraditional: false };
    const webdavConnections = await ctx.getWebDavConnections();
    const snap = ctx.getStatusSnapshot();
    res.writeHead(200);
    res.end(
      JSON.stringify({
        audioDirs,
        lyricsDirs,
        // 未配视频目录时回空数组（开关关闭态），界面据此渲染空列表
        videoDirs: videoDirs ?? [],
        subtitleDirs: subtitleDirs ?? [],
        webdavConnections,
        tts,
        onlineServices,
        ...uiSettings,
        rebuildInProgress: snap.rebuildInProgress,
        startupCheckInProgress: Boolean(snap.startupCheckInProgress),
        rebuildProgress: snap.rebuildProgress,
        indexProgress: snap.indexProgress,
        autoIndexInProgress: snap.autoIndexInProgress,
        autoIndexPending: snap.autoIndexPending,
        indexInProgress: snap.autoIndexInProgress,
        indexPending: snap.autoIndexPending,
        watcherReady: snap.watcherReady,
        watchedPaths: snap.watchedPaths,
        watcherError: snap.watcherError,
        lastLibraryChangeAt: snap.lastLibraryChangeAt,
        lastIndexStartedAt: snap.lastIndexStartedAt,
        lastIndexFinishedAt: snap.lastIndexFinishedAt,
        lastIndexSummary: snap.lastIndexSummary,
        lastIndexError: snap.lastIndexError,
        indexDeferredReason: snap.indexDeferredReason,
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
        startupCheckInProgress: Boolean(snap.startupCheckInProgress),
        rebuildProgress: snap.rebuildProgress,
        indexProgress: snap.indexProgress,
        indexInProgress: snap.indexInProgress,
        indexPending: snap.indexPending,
        indexDeferredReason: snap.indexDeferredReason,
        lastIndexSummary: snap.lastIndexSummary,
        lastIndexError: snap.lastIndexError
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

  if (ctx.getRebuildInProgress()) {
    res.writeHead(409);
    res.end(JSON.stringify({ error: 'Rebuild in progress', code: 'rebuild_in_progress' }));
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
    const subtitleDirs = normalizeDirs(body.subtitleDirs);
    const webdavConnections = parseWebDavRootUpdates(body.webdavConnections);

    // 策略（非空 / 绝对路径 / 可访问 / 歌词目录须含 .lrc / 视频与字幕目录只校验可访问）
    // 在 service 侧；逐条文案是前端契约，见 `validateLibraryPaths`。
    const validation = await validateLibraryPaths({ audioDirs, lyricsDirs, videoDirs, subtitleDirs });
    if (!validation.ok) {
      res.writeHead(400);
      res.end(
        JSON.stringify({
          error: validation.message,
          code: validation.code,
          ...(validation.params ? { params: validation.params } : {})
        })
      );
      return true;
    }

    const result = await ctx.requestLibraryApply({
      audioDirs,
      lyricsDirs,
      videoDirs,
      subtitleDirs,
      webdavConnections
    });

    res.writeHead(200);
    res.end(
      JSON.stringify({
        success: true,
        mode: result.mode,
        deferredReason: result.deferredReason ?? null,
        audioDirs,
        lyricsDirs,
        videoDirs,
        subtitleDirs
      })
    );
  } catch (error) {
    if (error instanceof WebDavValidationError) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: error.message, code: 'webdav_validation_failed' }));
      return true;
    }
    console.error('Library settings update error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: error instanceof Error ? error.message : '更新路径失败' }));
  }

  return true;
}

export async function handleSettingsRebuildRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: SettingsRebuildContext
): Promise<boolean> {
  if (req.url !== '/api/settings/rebuild' || req.method !== 'POST') {
    return false;
  }

  // 索引任务不能被 rebuild 抢占：索引族同一时刻只允许一个任务（ADR-0038 决策 5）。
  if (ctx.getRebuildInProgress() || ctx.getAutoIndexInProgress()) {
    res.writeHead(409);
    res.end(JSON.stringify({ error: 'Index or rebuild in progress', code: 'index_or_rebuild_in_progress' }));
    return true;
  }

  try {
    await ctx.requestRebuildCurrent();
    res.writeHead(200);
    res.end(JSON.stringify({ success: true }));
  } catch (error) {
    console.error('Rebuild request error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: error instanceof Error ? error.message : '重建索引失败' }));
  }

  return true;
}

export interface SettingsTtsContext {
  saveTtsSettings: (patch: TtsSettingsPatch) => Promise<TtsSettings>;
}

const TTS_SPEED_MIN = 0.5;
const TTS_SPEED_MAX = 2.0;
const VOICEVOX_PORT_MIN = 1;
const VOICEVOX_PORT_MAX = 65535;
const SETTINGS_TTS_MAX_BODY_BYTES = 8 * 1024;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * POST /api/settings/tts —— TTS 设置的写入（patch 语义，任意子集）。
 *
 * 独立于 `/api/settings/library`：TTS 是界面偏好级配置，**不触发重建**，
 * 也不受「重建进行中 409」约束；settings.json schema 只增字段不动既有键。
 *
 * 可写字段只有 `languages.<ja|en>.{engineId,speed,voiceByEngine}` 与 `voicevox.port`：
 * 没有任何路径、模型、key 或代理字段（`voicevox.port` 只属于 VOICEVOX，
 * edge 是零配置在线引擎）。英语只允许 edge。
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

    for (const key of Object.keys(body)) {
      if (key !== 'languages' && key !== 'voicevox') {
        res.writeHead(400);
        res.end(JSON.stringify({ error: 'settings.tts accepts only languages / voicevox' }));
        return true;
      }
    }

    if (body.languages !== undefined) {
      if (!isPlainObject(body.languages)) {
        res.writeHead(400);
        res.end(JSON.stringify({ error: 'languages must be an object' }));
        return true;
      }
      const languages: NonNullable<TtsSettingsPatch['languages']> = {};
      for (const [language, rawLanguage] of Object.entries(body.languages)) {
        if (!isTtsLanguage(language)) {
          res.writeHead(400);
          res.end(JSON.stringify({ error: `languages accepts only ${TTS_LANGUAGES.join(', ')} keys` }));
          return true;
        }
        if (!isPlainObject(rawLanguage)) {
          res.writeHead(400);
          res.end(JSON.stringify({ error: `languages.${language} must be an object` }));
          return true;
        }
        for (const key of Object.keys(rawLanguage)) {
          if (key !== 'engineId' && key !== 'speed' && key !== 'voiceByEngine') {
            res.writeHead(400);
            res.end(
              JSON.stringify({
                error: `languages.${language} accepts only engineId / speed / voiceByEngine`
              })
            );
            return true;
          }
        }
        const languagePatch: Partial<TtsLanguageSettings> = {};
        if (rawLanguage.engineId !== undefined) {
          if (!isTtsEngineId(rawLanguage.engineId)) {
            res.writeHead(400);
            res.end(JSON.stringify({ error: `languages.${language}.engineId must be 'voicevox' or 'edge'` }));
            return true;
          }
          if (!TTS_ENGINES_BY_LANGUAGE[language].includes(rawLanguage.engineId)) {
            res.writeHead(400);
            res.end(
              JSON.stringify({
                error: `languages.${language}.engineId does not support '${rawLanguage.engineId}'`
              })
            );
            return true;
          }
          languagePatch.engineId = rawLanguage.engineId;
        }
        if (rawLanguage.speed !== undefined) {
          if (typeof rawLanguage.speed !== 'number' || !Number.isFinite(rawLanguage.speed)) {
            res.writeHead(400);
            res.end(JSON.stringify({ error: `languages.${language}.speed must be a finite number` }));
            return true;
          }
          if (rawLanguage.speed < TTS_SPEED_MIN || rawLanguage.speed > TTS_SPEED_MAX) {
            res.writeHead(400);
            res.end(
              JSON.stringify({
                error: `languages.${language}.speed must be between ${TTS_SPEED_MIN} and ${TTS_SPEED_MAX}`
              })
            );
            return true;
          }
          languagePatch.speed = rawLanguage.speed;
        }
        if (rawLanguage.voiceByEngine !== undefined) {
          if (!isPlainObject(rawLanguage.voiceByEngine)) {
            res.writeHead(400);
            res.end(JSON.stringify({ error: `languages.${language}.voiceByEngine must be an object` }));
            return true;
          }
          const voiceByEngine: Partial<Record<TtsEngineId, string>> = {};
          for (const [engineId, voiceId] of Object.entries(rawLanguage.voiceByEngine)) {
            if (!isTtsEngineId(engineId)) {
              res.writeHead(400);
              res.end(
                JSON.stringify({
                  error: `languages.${language}.voiceByEngine accepts only the 'voicevox' and 'edge' keys`
                })
              );
              return true;
            }
            if (!TTS_ENGINES_BY_LANGUAGE[language].includes(engineId)) {
              res.writeHead(400);
              res.end(
                JSON.stringify({
                  error: `languages.${language}.voiceByEngine does not support '${engineId}'`
                })
              );
              return true;
            }
            if (typeof voiceId !== 'string') {
              res.writeHead(400);
              res.end(JSON.stringify({ error: `languages.${language}.voiceByEngine.${engineId} must be a string` }));
              return true;
            }
            voiceByEngine[engineId] = voiceId.trim();
          }
          languagePatch.voiceByEngine = voiceByEngine;
        }
        languages[language] = languagePatch;
      }
      patch.languages = languages;
    }

    if (body.voicevox !== undefined) {
      if (!isPlainObject(body.voicevox)) {
        res.writeHead(400);
        res.end(JSON.stringify({ error: 'voicevox must be an object' }));
        return true;
      }
      for (const key of Object.keys(body.voicevox)) {
        if (key !== 'port') {
          res.writeHead(400);
          res.end(JSON.stringify({ error: 'voicevox accepts only the port key' }));
          return true;
        }
      }
      const port = body.voicevox.port;
      if (typeof port !== 'number' || !Number.isInteger(port) || port < VOICEVOX_PORT_MIN || port > VOICEVOX_PORT_MAX) {
        res.writeHead(400);
        res.end(
          JSON.stringify({
            error: `voicevox.port must be an integer between ${VOICEVOX_PORT_MIN} and ${VOICEVOX_PORT_MAX}`
          })
        );
        return true;
      }
      patch.voicevox = { port };
    }

    if (Object.keys(patch).length === 0) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'at least one of languages / voicevox is required' }));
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

export interface SettingsOnlineServicesContext {
  saveOnlineServicesSettings: (
    patch: OnlineServicesSettingsPatch
  ) => Promise<{ previous: OnlineServicesSettings; next: OnlineServicesSettings }>;
  onOnlineVisibilityChanged?: (visible: boolean) => void;
}

/**
 * POST /api/settings/online-services —— 外链音源偏好与在线歌单可见性（ADR-0080）。
 */
export async function handleSettingsOnlineServicesRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: SettingsOnlineServicesContext
): Promise<boolean> {
  if (req.url !== '/api/settings/online-services' || req.method !== 'POST') {
    return false;
  }

  try {
    const body = await parseJsonBody(req, SETTINGS_TTS_MAX_BODY_BYTES);
    const patch: OnlineServicesSettingsPatch = {};

    for (const key of Object.keys(body)) {
      if (key !== 'externalAudioPreference' && key !== 'showOnlinePlaylists') {
        res.writeHead(400);
        res.end(
          JSON.stringify({
            error: 'settings.onlineServices accepts only externalAudioPreference / showOnlinePlaylists'
          })
        );
        return true;
      }
    }

    if (body.externalAudioPreference !== undefined) {
      if (body.externalAudioPreference !== 'netease' && body.externalAudioPreference !== 'youtube') {
        res.writeHead(400);
        res.end(JSON.stringify({ error: "externalAudioPreference must be 'netease' or 'youtube'" }));
        return true;
      }
      patch.externalAudioPreference = body.externalAudioPreference;
    }

    if (body.showOnlinePlaylists !== undefined) {
      if (typeof body.showOnlinePlaylists !== 'boolean') {
        res.writeHead(400);
        res.end(JSON.stringify({ error: 'showOnlinePlaylists must be a boolean' }));
        return true;
      }
      patch.showOnlinePlaylists = body.showOnlinePlaylists;
    }

    if (patch.externalAudioPreference === undefined && patch.showOnlinePlaylists === undefined) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'at least one of externalAudioPreference / showOnlinePlaylists is required' }));
      return true;
    }

    const { previous, next } = await ctx.saveOnlineServicesSettings(patch);
    if (previous.showOnlinePlaylists !== next.showOnlinePlaylists) {
      ctx.onOnlineVisibilityChanged?.(next.showOnlinePlaylists);
    }

    res.writeHead(200);
    res.end(JSON.stringify({ success: true, onlineServices: next }));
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
    console.error('Online services settings update error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: error instanceof Error ? error.message : '更新在线服务设置失败' }));
  }

  return true;
}

export interface SettingsUiContext {
  saveUiSettings: (patch: UiSettingsPatch) => Promise<UiSettings>;
  onLocaleChanged?: (locale: UiLocale) => void;
}

/**
 * POST /api/settings/ui —— 界面语言与简繁内容转换偏好的独立 patch 保存。
 *
 * `locale` 与 `convertSimplifiedContentToTraditional` 可单独或一起提交；空 patch、
 * 未知字段和字段类型错误都在 transport 边界拒绝。只有实际提交 locale 时才同步原生壳。
 */
export async function handleSettingsUiRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: SettingsUiContext
): Promise<boolean> {
  if (req.url !== '/api/settings/ui' || req.method !== 'POST') {
    return false;
  }

  try {
    const body = await parseJsonBody(req, SETTINGS_TTS_MAX_BODY_BYTES);
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'invalid UI settings patch', code: 'invalid_ui_settings' }));
      return true;
    }
    const keys = Object.keys(body);
    const hasLocale = Object.hasOwn(body, 'locale');
    const hasConversionPreference = Object.hasOwn(body, 'convertSimplifiedContentToTraditional');
    if (
      keys.length === 0 ||
      keys.some((key) => key !== 'locale' && key !== 'convertSimplifiedContentToTraditional') ||
      (hasLocale && !isUiLocale(body.locale)) ||
      (hasConversionPreference && typeof body.convertSimplifiedContentToTraditional !== 'boolean')
    ) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'invalid UI settings patch', code: 'invalid_ui_settings' }));
      return true;
    }

    const patch: UiSettingsPatch = {};
    if (hasLocale) {
      patch.locale = body.locale as UiLocale;
    }
    if (hasConversionPreference) {
      patch.convertSimplifiedContentToTraditional = body.convertSimplifiedContentToTraditional as boolean;
    }

    const uiSettings = await ctx.saveUiSettings(patch);
    if (patch.locale !== undefined) {
      ctx.onLocaleChanged?.(uiSettings.locale);
    }

    res.writeHead(200);
    res.end(JSON.stringify({ success: true, ...uiSettings }));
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
    console.error('UI settings update error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: error instanceof Error ? error.message : '更新界面设置失败' }));
  }

  return true;
}
