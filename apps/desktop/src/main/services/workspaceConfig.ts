import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { access, cp, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import electron from 'electron';
import {
  DEFAULT_JA_DICT_KIND,
  DEFAULT_ZH_DICT_KIND,
  resolveJaDictKind,
  resolveZhDictKind,
  type TokenizerDictionarySettings
} from '@okashi/nlp';
import {
  findWorkspaceRootSync,
  resolveWorkspacePaths,
  type ResolvedWorkspacePaths
} from '@okashi/core/workspace-settings';
import {
  resolveDefaultExternalAudioPreference,
  type ExternalAudioPreference,
  type WebDavConnection
} from '@okashi/core';
import type { OnlineServicesSettings, OnlineServicesSettingsPatch } from '@shared/types/onlineServices.js';
import type { FirstLaunchSettings } from '@shared/types/firstLaunch.js';
import {
  isUiLocale,
  normalizeOsLocaleToUiLocale,
  type UiLocale,
  type UiSettings,
  type UiSettingsPatch
} from '@shared/types/locale.js';
import {
  TTS_ENGINES_BY_LANGUAGE,
  TTS_LANGUAGES,
  isTtsEngineId,
  type TtsEngineId,
  type TtsLanguage,
  type TtsLanguageSettings,
  type TtsSettings,
  type TtsSettingsPatch
} from '@shared/types/tts.js';

let runtimeAudioDirs: string[] | null = null;
let runtimeLyricsDirs: string[] | null = null;
let runtimeVideoDirs: string[] | null = null;
let runtimeSubtitleDirs: string[] | null = null;

export async function findWorkspaceRoot(startDir: string): Promise<string> {
  const configuredRoot = process.env.OKASHI_APP_ROOT?.trim();
  if (configuredRoot) {
    return path.resolve(configuredRoot);
  }

  // Windows packaged builds keep writable data in the installation/portable
  // directory (never C-drive AppData). Non-Windows packaged builds keep userData.
  if (electron.app.isPackaged) {
    return process.platform === 'win32'
      ? path.dirname(process.execPath)
      : path.join(electron.app.getPath('userData'), 'workspace');
  }

  return findWorkspaceRootSync(startDir) ?? path.resolve(startDir);
}

/**
 * Prepare the writable workspace for an installed build.
 *
 * The installer ships no tokenizer dictionaries (they are downloaded on demand
 * from the settings page). Only the workspace directory skeleton and the tiny
 * `data/user-dict/ja.csv` seed are prepared; existing user assets are never
 * overwritten.
 */
export async function ensurePackagedWorkspace(): Promise<void> {
  if (!electron.app.isPackaged) {
    return;
  }

  const root = await findWorkspaceRoot(process.cwd());
  const dataDir = path.join(root, 'data');
  const dirs = [
    dataDir,
    path.join(dataDir, 'bin'),
    path.join(dataDir, 'dicts'),
    path.join(dataDir, 'dicts-cache'),
    path.join(dataDir, 'user-dict'),
    path.join(dataDir, 'cache'),
    path.join(dataDir, 'cover-cache'),
    path.join(dataDir, 'tts-cache')
  ];
  await Promise.all(dirs.map((dir) => mkdir(dir, { recursive: true })));

  const seedUserDictDir = path.join(process.resourcesPath, 'data', 'user-dict');
  const userDictDir = path.join(dataDir, 'user-dict');
  if (!existsSync(seedUserDictDir)) {
    return;
  }
  for (const entry of await readdir(seedUserDictDir, { withFileTypes: true })) {
    const target = path.join(userDictDir, entry.name);
    if (existsSync(target)) {
      continue;
    }
    await cp(path.join(seedUserDictDir, entry.name), target, {
      recursive: entry.isDirectory()
    });
  }
}

export interface SettingsJson {
  audioDirs?: string[];
  lyricsDirs?: string[];
  /**
   * 视频目录（ADR-0027 §4）。缺失或空数组 = 不扫视频（开关关闭态）：
   * 此时扫描路径、耗时与结果与引入视频前完全一致（父 design §6 兼容性要求）。
   */
  videoDirs?: string[];
  /** 独立字幕文件夹；缺省为空，不复制 videoDirs。视频同目录字幕由扫描器兜底。 */
  subtitleDirs?: string[];
  /**
   * WebDAV 连接（ADR-0067）：连接可暂不绑定扫描根；根带视频 / 字幕角色。
   * 密码不在 settings.json；只用 safeStorage 加密文件。
   */
  webdavConnections?: WebDavConnection[];
  dictionaryDbPath?: string;
  /**
   * 日语分词词典选择（ADR-0020）。它是**曲库级配置**而非界面偏好：
   * 换它等于换分词口径，既有索引与派生统计随之失效。落在这里是因为
   * 主进程与 CLI 重建子进程都必须读到（localStorage 对子进程不可达）。
   */
  tokenizerDictionary?: TokenizerDictionarySettings;
  /**
   * TTS（语音合成朗读）设置。只增字段不动既有键；四个字段全部可选，
   * 缺省时走 `readTtsSettings` 的归一化默认（engineId 'edge'、
   * speed 1.0、空 voiceByEngine、端口 50021）。旧版本写在文件里的引擎路径 /
   * 声音字段可能仍留着，但不再读取。
   */
  tts?: Partial<TtsSettings>;
  /** 外链音源偏好与在线歌单可见性（ADR-0080）。 */
  externalAudioPreference?: ExternalAudioPreference;
  showOnlinePlaylists?: boolean;
  /** 界面显示语言（ADR-0083）。 */
  locale?: UiLocale;
  /** 繁中界面下是否将简中歌词译文与语法解析转换为繁中显示（默认关闭）。 */
  convertSimplifiedContentToTraditional?: boolean;
  /** 一次性首窗设置路由标记。缺失代表旧版已有用户配置。 */
  firstLaunch?: FirstLaunchSettings;
}

export async function loadSettingsJson(root: string): Promise<SettingsJson | null> {
  const settingsPath = path.resolve(root, 'data/settings.json');
  try {
    const content = await readFile(settingsPath, 'utf8');
    return JSON.parse(content) as SettingsJson;
  } catch {
    return null;
  }
}

const settingsWriteTails = new Map<string, Promise<void>>();

async function withSettingsWriteQueue<T>(settingsPath: string, operation: () => Promise<T>): Promise<T> {
  const previous = settingsWriteTails.get(settingsPath) ?? Promise.resolve();
  const result = previous.then(operation, operation);
  const tail = result.then(
    () => undefined,
    () => undefined
  );
  settingsWriteTails.set(settingsPath, tail);
  void tail.finally(() => {
    if (settingsWriteTails.get(settingsPath) === tail) {
      settingsWriteTails.delete(settingsPath);
    }
  });
  return result;
}

async function replaceSettingsFile(temporaryPath: string, settingsPath: string): Promise<void> {
  const retryableCodes = new Set(['EPERM', 'EBUSY']);
  let waitMs = 10;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      await rename(temporaryPath, settingsPath);
      return;
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? String(error.code) : '';
      if (!retryableCodes.has(code) || attempt === 7) {
        throw error;
      }
      // Windows file watchers/readers can briefly prevent replacement. Keep the
      // complete-file swap atomic and retry within the serialized write queue.
      await delay(waitMs);
      waitMs *= 2;
    }
  }
}

async function writeSettingsFile(settingsPath: string, next: SettingsJson): Promise<void> {
  await mkdir(path.dirname(settingsPath), { recursive: true });
  const temporaryPath = `${settingsPath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, JSON.stringify(next, null, 2), 'utf8');
    // Rename swaps the complete file atomically, so a concurrent GET can never
    // observe a partially written settings.json and fall back to OS defaults.
    await replaceSettingsFile(temporaryPath, settingsPath);
  } finally {
    await rm(temporaryPath, { force: true }).catch(() => undefined);
  }
}

async function mutateSettingsJson(
  root: string,
  mutate: (settings: SettingsJson) => SettingsJson
): Promise<SettingsJson> {
  const settingsPath = path.resolve(root, 'data/settings.json');
  return withSettingsWriteQueue(settingsPath, async () => {
    const existing = (await loadSettingsJson(root)) ?? {};
    const next = mutate(existing);
    await writeSettingsFile(settingsPath, next);
    return next;
  });
}

async function waitForPendingSettingsWrite(root: string): Promise<void> {
  const settingsPath = path.resolve(root, 'data/settings.json');
  await settingsWriteTails.get(settingsPath);
}

/**
 * 读-合并-写地更新 `data/settings.json`。
 *
 * 必须用 patch 语义而不是整体覆盖：`audioDirs`/`lyricsDirs`/`dictionaryDbPath`/
 * `tokenizerDictionary` 由不同的入口分别保存，整体覆盖会互相抹掉对方的字段。
 */
export async function patchSettingsJson(root: string, patch: Partial<SettingsJson>): Promise<void> {
  await mutateSettingsJson(root, (existing) => ({ ...existing, ...patch }));
}

function getElectronPackagedForFirstLaunchPreview(): boolean {
  try {
    return electron.app.isPackaged;
  } catch {
    // 非 Electron 环境默认按生产态处理；只有实际开发态才允许环境变量强制预览。
    return true;
  }
}

/**
 * 开发调试入口专用：仅未打包且显式设置 `OKASHI_DEV_FIRST_LAUNCH=1` 时强制本进程直接打开设置页。
 */
export function shouldForceFirstLaunchPreview(
  env: NodeJS.ProcessEnv = process.env,
  isPackaged: boolean = getElectronPackagedForFirstLaunchPreview()
): boolean {
  return env.OKASHI_DEV_FIRST_LAUNCH === '1' && !isPackaged;
}

/**
 * 在任何其它设置写入之前初始化首启路由标记。
 *
 * 只有工作区尚无 `settings.json` 时才创建 `completed: false`。已有文件（包括
 * 没有标记的旧配置）必须保持原样，避免升级用户被误判为全新安装。
 */
export async function initializeFirstLaunchState(
  osLocale: string | undefined = getOsLocaleForDefaultPreference()
): Promise<void> {
  const root = await findWorkspaceRoot(process.cwd());
  const settingsPath = path.resolve(root, 'data/settings.json');
  await withSettingsWriteQueue(settingsPath, async () => {
    if (existsSync(settingsPath)) {
      return;
    }
    await writeSettingsFile(settingsPath, {
      locale: normalizeOsLocaleToUiLocale(osLocale),
      firstLaunch: { completed: false }
    });
  });
}

/**
 * 读取本次启动是否需要直接打开设置页。
 *
 * 无设置文件 = 新工作区；`completed: false` = 上次启动途中关闭；
 * 缺失标记 = 旧版已有配置，沿用正常启动路由。
 */
export async function shouldOpenSettingsOnFirstLaunch(
  options: {
    env?: NodeJS.ProcessEnv;
    isPackaged?: boolean;
  } = {}
): Promise<boolean> {
  const root = await findWorkspaceRoot(process.cwd());
  const settingsPath = path.resolve(root, 'data/settings.json');
  await waitForPendingSettingsWrite(root);
  if (shouldForceFirstLaunchPreview(options.env, options.isPackaged)) {
    return true;
  }
  if (!existsSync(settingsPath)) {
    return true;
  }
  const settings = await loadSettingsJson(root);
  return settings?.firstLaunch?.completed === false;
}

/**
 * 主进程完成一次性首启路由后幂等写入标记。
 *
 * 标记落盘失败只影响下一次启动是否再次进入设置页，不能阻止本次主窗口打开；
 * 因此该函数记录错误后正常返回。重复调用只会把 `completed` 再次写成 `true`。
 */
export async function completeFirstLaunch(): Promise<void> {
  try {
    const root = await findWorkspaceRoot(process.cwd());
    await mutateSettingsJson(root, (existing) => ({
      ...existing,
      firstLaunch: { completed: true }
    }));
  } catch (error) {
    console.error('Unable to mark first launch complete:', error);
  }
}

/**
 * 保存曲库路径。`videoDirs` 省略（`undefined`）时**不触碰** settings.json 里已有的
 * `videoDirs`：调用方（HTTP 接线层）尚未透传该参数时不能把用户配好的视频目录抹掉。
 */
export async function saveSettingsJson(
  root: string,
  paths: {
    audioDirs: string[];
    lyricsDirs: string[];
    videoDirs?: string[];
    subtitleDirs?: string[];
    webdavConnections?: WebDavConnection[];
  }
): Promise<void> {
  const patch: Partial<SettingsJson> = { audioDirs: paths.audioDirs, lyricsDirs: paths.lyricsDirs };
  if (paths.videoDirs !== undefined) {
    patch.videoDirs = paths.videoDirs;
  }
  if (paths.subtitleDirs !== undefined) {
    patch.subtitleDirs = paths.subtitleDirs;
  }
  if (paths.webdavConnections !== undefined) {
    patch.webdavConnections = paths.webdavConnections;
  }
  await patchSettingsJson(root, patch);
}

/** 读取日语分词词典选择（缺省或损坏时返回空对象，由 nlp 的优先级规则兜底）。 */
export async function readTokenizerDictionarySettings(): Promise<TokenizerDictionarySettings> {
  const root = await findWorkspaceRoot(process.cwd());
  const settings = await loadSettingsJson(root);
  return settings?.tokenizerDictionary ?? {};
}

/**
 * 写入用户选择的分词词典（读-合并-写，不触碰曲库路径等其它字段）。
 *
 * **只改对应语言的期望值，不动生效值**：生效值要等重建成功才回填，
 * 在那之前查询侧仍按旧词典工作，保证查询与索引同源（见 `TokenizerDictionarySettings`）。
 * 若此前没有生效值（首次配置），把它钉在当时的实际值上，避免"选了但没重建"时
 * 查询侧提前切过去。
 */
export async function writeTokenizerDictionarySetting(language: 'ja' | 'zh', id: string): Promise<void> {
  const root = await findWorkspaceRoot(process.cwd());
  const settings = await loadSettingsJson(root);
  const previous = settings?.tokenizerDictionary ?? {};
  const next: TokenizerDictionarySettings = { ...previous };
  if (language === 'ja') {
    next.ja = id;
    next.effectiveJa = previous.effectiveJa ?? previous.ja ?? DEFAULT_JA_DICT_KIND;
  } else {
    next.zh = id;
    next.effectiveZh = previous.effectiveZh ?? previous.zh ?? DEFAULT_ZH_DICT_KIND;
  }
  await patchSettingsJson(root, { tokenizerDictionary: next });
}

/** 停用或恢复随包词典。文件本身保持只读，用户意图写入 settings.json。 */
export async function setBundledDictionaryDeleted(id: string, deleted: boolean): Promise<void> {
  const root = await findWorkspaceRoot(process.cwd());
  await mutateSettingsJson(root, (existing) => {
    const previous = existing.tokenizerDictionary ?? {};
    const ids = new Set(previous.deletedBundledIds ?? []);
    if (deleted) {
      ids.add(id);
    } else {
      ids.delete(id);
    }
    return {
      ...existing,
      tokenizerDictionary: {
        ...previous,
        deletedBundledIds: [...ids]
      }
    };
  });
}

export const DEFAULT_TTS_SPEED = 1.0;
/** VOICEVOX 引擎默认端口（官方客户端默认监听 50021）。 */
export const DEFAULT_VOICEVOX_PORT = 50021;
/**
 * 默认引擎 = 在线 edge-tts：新装用户无需先装本地软件就能朗读。
 * 失败时由界面给出可操作错误，不静默切回 VOICEVOX（声音会变）。
 */
export const DEFAULT_TTS_ENGINE_ID = 'edge';

/**
 * 未知 / 缺失的 engineId 归一为默认引擎。
 * 英语只有 edge：即使旧文件写了 voicevox，也按 edge 读取（写入侧会显式 400）。
 */
function normalizeEngineId(value: unknown, language: TtsLanguage): TtsEngineId {
  const allowed = TTS_ENGINES_BY_LANGUAGE[language];
  if (allowed.length === 1) {
    return allowed[0];
  }
  return isTtsEngineId(value) && allowed.includes(value) ? value : DEFAULT_TTS_ENGINE_ID;
}

function normalizeSpeed(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(2, Math.max(0.5, value)) : DEFAULT_TTS_SPEED;
}

function normalizeVoiceByEngine(value: unknown, language: TtsLanguage): Partial<Record<TtsEngineId, string>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {};
  }
  const raw = value as Record<string, unknown>;
  const result: Partial<Record<TtsEngineId, string>> = {};
  for (const engineId of TTS_ENGINES_BY_LANGUAGE[language]) {
    if (typeof raw[engineId] === 'string' && raw[engineId].trim()) {
      result[engineId] = raw[engineId];
    }
  }
  return result;
}

function normalizeVoicevoxPort(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 65535
    ? value
    : DEFAULT_VOICEVOX_PORT;
}

interface RawTtsSettings {
  languages?: unknown;
  voicevox?: { port?: unknown };
}

function readLanguageSettings(value: unknown, language: TtsLanguage): TtsLanguageSettings {
  const raw =
    typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  return {
    engineId: normalizeEngineId(raw?.engineId, language),
    speed: normalizeSpeed(raw?.speed),
    voiceByEngine: normalizeVoiceByEngine(raw?.voiceByEngine, language)
  };
}

/**
 * 读取 TTS 设置并归一化：缺省/损坏字段回落到默认值。
 */
export async function readTtsSettings(): Promise<TtsSettings> {
  const root = await findWorkspaceRoot(process.cwd());
  const settings = await loadSettingsJson(root);
  const tts = (settings?.tts ?? {}) as RawTtsSettings;
  const languages =
    typeof tts.languages === 'object' && tts.languages !== null && !Array.isArray(tts.languages)
      ? (tts.languages as Record<string, unknown>)
      : {};
  return {
    languages: {
      ja: readLanguageSettings(languages.ja, 'ja'),
      en: readLanguageSettings(languages.en, 'en'),
      zh: readLanguageSettings(languages.zh, 'zh'),
      ko: readLanguageSettings(languages.ko, 'ko')
    },
    voicevox: { port: normalizeVoicevoxPort(tts.voicevox?.port) }
  };
}

/**
 * 读-合并-写地更新 TTS 设置（不触碰曲库路径、分词词典等其它字段），返回归一化后的全量。
 *
 * 语言槽内逐字段合并；`voiceByEngine` 再按 engine 浅合并。写回完整归一化对象，
 * 旧顶层 `engineId` / `speed` / `voiceByEngine` 会在下一次写入时自然消失。
 */
export async function writeTtsSettings(patch: TtsSettingsPatch): Promise<TtsSettings> {
  const root = await findWorkspaceRoot(process.cwd());
  const previous = await readTtsSettings();
  const next: TtsSettings = {
    languages: {
      ja: { ...previous.languages.ja, voiceByEngine: { ...previous.languages.ja.voiceByEngine } },
      en: { ...previous.languages.en, voiceByEngine: { ...previous.languages.en.voiceByEngine } },
      zh: { ...previous.languages.zh, voiceByEngine: { ...previous.languages.zh.voiceByEngine } },
      ko: { ...previous.languages.ko, voiceByEngine: { ...previous.languages.ko.voiceByEngine } }
    },
    voicevox: { ...previous.voicevox }
  };
  for (const language of TTS_LANGUAGES) {
    const languagePatch = patch.languages?.[language];
    if (!languagePatch) {
      continue;
    }
    const current = next.languages[language];
    if (languagePatch.engineId !== undefined) {
      current.engineId = normalizeEngineId(languagePatch.engineId, language);
    }
    if (languagePatch.speed !== undefined) {
      current.speed = normalizeSpeed(languagePatch.speed);
    }
    if (languagePatch.voiceByEngine !== undefined) {
      current.voiceByEngine = {
        ...current.voiceByEngine,
        ...normalizeVoiceByEngine(languagePatch.voiceByEngine, language)
      };
    }
  }
  if (patch.voicevox !== undefined) {
    next.voicevox.port = normalizeVoicevoxPort(patch.voicevox.port);
  }
  await patchSettingsJson(root, { tts: next });
  return readTtsSettings();
}

let cachedOnlineServicesSettings: OnlineServicesSettings | null = null;

function getOsLocaleForDefaultPreference(): string | undefined {
  try {
    if (typeof electron?.app?.getLocale === 'function') {
      return electron.app.getLocale();
    }
  } catch {
    // 非 Electron 测试环境忽略
  }
  return undefined;
}

function normalizeOnlineServicesSettings(settings: SettingsJson | null): OnlineServicesSettings {
  const pref = settings?.externalAudioPreference;
  const externalAudioPreference: ExternalAudioPreference =
    pref === 'netease' || pref === 'youtube'
      ? pref
      : resolveDefaultExternalAudioPreference(getOsLocaleForDefaultPreference());
  const showOnlinePlaylists = settings?.showOnlinePlaylists === true;
  return { externalAudioPreference, showOnlinePlaylists };
}

export function getCachedOnlineServicesSettings(): OnlineServicesSettings {
  if (!cachedOnlineServicesSettings) {
    cachedOnlineServicesSettings = normalizeOnlineServicesSettings(null);
  }
  return cachedOnlineServicesSettings;
}

export async function readOnlineServicesSettings(): Promise<OnlineServicesSettings> {
  const root = await findWorkspaceRoot(process.cwd());
  const settings = await loadSettingsJson(root);
  const resolved = normalizeOnlineServicesSettings(settings);
  cachedOnlineServicesSettings = resolved;
  return resolved;
}

export async function writeOnlineServicesSettings(
  patch: OnlineServicesSettingsPatch
): Promise<{ previous: OnlineServicesSettings; next: OnlineServicesSettings }> {
  const root = await findWorkspaceRoot(process.cwd());
  const previous = await readOnlineServicesSettings();
  const next: OnlineServicesSettings = {
    externalAudioPreference:
      patch.externalAudioPreference === 'netease' || patch.externalAudioPreference === 'youtube'
        ? patch.externalAudioPreference
        : previous.externalAudioPreference,
    showOnlinePlaylists:
      typeof patch.showOnlinePlaylists === 'boolean' ? patch.showOnlinePlaylists : previous.showOnlinePlaylists
  };
  await patchSettingsJson(root, {
    externalAudioPreference: next.externalAudioPreference,
    showOnlinePlaylists: next.showOnlinePlaylists
  });
  cachedOnlineServicesSettings = next;
  return { previous, next };
}

let cachedUiSettings: UiSettings | null = null;
let uiSettingsWriteRevision = 0;

export function resolveUiSettings(
  settings: SettingsJson | null,
  osLocale: string | undefined = getOsLocaleForDefaultPreference()
): UiSettings {
  return {
    locale: isUiLocale(settings?.locale) ? settings.locale : normalizeOsLocaleToUiLocale(osLocale),
    convertSimplifiedContentToTraditional: settings?.convertSimplifiedContentToTraditional === true
  };
}

function cacheUiSettings(settings: UiSettings): UiSettings {
  cachedUiSettings = settings;
  return settings;
}

export function getCachedUiLocale(): UiLocale {
  cachedUiSettings ??= resolveUiSettings(null);
  return cachedUiSettings.locale;
}

export async function readUiSettings(): Promise<UiSettings> {
  const root = await findWorkspaceRoot(process.cwd());
  const writeRevisionAtStart = uiSettingsWriteRevision;
  await waitForPendingSettingsWrite(root);
  const loaded = resolveUiSettings(await loadSettingsJson(root));
  return writeRevisionAtStart === uiSettingsWriteRevision ? cacheUiSettings(loaded) : loaded;
}

export async function readUiLocale(): Promise<UiLocale> {
  return (await readUiSettings()).locale;
}

export async function initOrReadUiLocale(): Promise<UiLocale> {
  const root = await findWorkspaceRoot(process.cwd());
  const settings = await loadSettingsJson(root);
  const resolved = cacheUiSettings(resolveUiSettings(settings));
  if (!isUiLocale(settings?.locale)) {
    try {
      uiSettingsWriteRevision += 1;
      await patchSettingsJson(root, { locale: resolved.locale });
    } catch {
      // 只读工作区等极端场景不阻塞应用启动
    }
  }
  return resolved.locale;
}

export async function writeUiSettings(patch: UiSettingsPatch): Promise<UiSettings> {
  const root = await findWorkspaceRoot(process.cwd());
  uiSettingsWriteRevision += 1;
  const written = await mutateSettingsJson(root, (existing) => {
    const current = resolveUiSettings(existing);
    return {
      ...existing,
      locale: patch.locale ?? current.locale,
      convertSimplifiedContentToTraditional:
        patch.convertSimplifiedContentToTraditional ?? current.convertSimplifiedContentToTraditional
    };
  });
  return cacheUiSettings(resolveUiSettings(written));
}

export async function writeUiLocale(locale: UiLocale): Promise<UiLocale> {
  return (await writeUiSettings({ locale })).locale;
}

/** 重建成功后回填生效值：此后查询侧与索引侧都使用新词典。 */
export async function commitTokenizerDictionaryEffective(): Promise<void> {
  const root = await findWorkspaceRoot(process.cwd());
  const settings = await loadSettingsJson(root);
  const previous = settings?.tokenizerDictionary ?? {};
  const next: TokenizerDictionarySettings = { ...previous };
  let changed = false;
  if (previous.ja && previous.effectiveJa !== previous.ja) {
    next.effectiveJa = previous.ja;
    changed = true;
  }
  if (previous.zh && previous.effectiveZh !== previous.zh) {
    next.effectiveZh = previous.zh;
    changed = true;
  }
  if (!changed) {
    return;
  }
  await patchSettingsJson(root, { tokenizerDictionary: next });
}

/**
 * 查询侧要用的词典 id（与当前索引同源）。
 */
export async function resolveEffectiveJaDictKind(): Promise<string> {
  return resolveJaDictKind({
    env: process.env,
    settings: await readTokenizerDictionarySettings(),
    prefer: 'effective'
  });
}

/**
 * 重建要用的词典 id（用户选择的目标）。
 */
export async function resolveDesiredJaDictKind(): Promise<string> {
  return resolveJaDictKind({
    env: process.env,
    settings: await readTokenizerDictionarySettings(),
    prefer: 'desired'
  });
}

/** 查询侧中文词典 id（与当前索引同源）。 */
export async function resolveEffectiveZhDictKind(): Promise<string> {
  return resolveZhDictKind({
    env: process.env,
    settings: await readTokenizerDictionarySettings(),
    prefer: 'effective'
  });
}

/** 重建要用的中文词典 id（用户选择的目标）。 */
export async function resolveDesiredZhDictKind(): Promise<string> {
  return resolveZhDictKind({
    env: process.env,
    settings: await readTokenizerDictionarySettings(),
    prefer: 'desired'
  });
}

/**
 * 是否存在待重建的分词词典切换（ADR-0020 / ADR-0068）。
 *
 * 只读一次 `tokenizerDictionary`，用与查询侧 / 重建侧相同的 resolve 规则比较
 * desired 与 effective。索引侧禁止另写一份比较逻辑，否则新索引可能用旧词典口径。
 */
export async function hasPendingDictionaryRebuild(): Promise<boolean> {
  const settings = await readTokenizerDictionarySettings();
  const input = { env: process.env, settings };
  const jaPending =
    resolveJaDictKind({ ...input, prefer: 'desired' }) !== resolveJaDictKind({ ...input, prefer: 'effective' });
  const zhPending =
    resolveZhDictKind({ ...input, prefer: 'desired' }) !== resolveZhDictKind({ ...input, prefer: 'effective' });
  return jaPending || zhPending;
}

/**
 * 解析曲库路径与数据库路径。
 *
 * 优先级（运行时 → settings.json → env → 默认值）、env 变量名与默认值**不在本文件**：
 * 单一实现在 `@okashi/core` 的 `resolveWorkspacePaths`（ADR-0038 决策 6 / 审计 A-04），
 * CLI 侧调用同一函数 —— 两侧各写一份就是「CLI 裸跑 rebuild 清空索引」那类事故的土壤。
 */
export async function getWorkspacePaths(): Promise<ResolvedWorkspacePaths> {
  const root = await findWorkspaceRoot(process.cwd());
  const settings = await loadSettingsJson(root);
  return resolveWorkspacePaths({
    root,
    settings,
    env: process.env,
    runtime: {
      audioDirs: runtimeAudioDirs,
      lyricsDirs: runtimeLyricsDirs,
      videoDirs: runtimeVideoDirs,
      subtitleDirs: runtimeSubtitleDirs
    }
  });
}

export function setRuntimeLibraryPaths(
  audioDirs: string[],
  lyricsDirs: string[],
  videoDirs?: string[],
  subtitleDirs?: string[]
): void {
  runtimeAudioDirs = audioDirs;
  runtimeLyricsDirs = lyricsDirs;
  if (videoDirs !== undefined) {
    runtimeVideoDirs = videoDirs;
  }
  if (subtitleDirs !== undefined) {
    runtimeSubtitleDirs = subtitleDirs;
  }
}

export type LibraryPathValidationCode =
  | 'library_audio_dir_required'
  | 'library_lyrics_dir_required'
  | 'library_audio_path_not_absolute'
  | 'library_lyrics_path_not_absolute'
  | 'library_lyrics_files_missing'
  | 'library_video_path_not_absolute'
  | 'library_subtitle_path_not_absolute';

export type LibraryPathValidation =
  | { ok: true }
  | { ok: false; code: LibraryPathValidationCode; message: string; params?: Record<string, string | number> };

/**
 * 曲库路径校验（ADR-0038 决策 4 / ADR-0085）：
 * 四类目录均允许为空列表与空目录，仅对已配置路径校验「绝对路径 + 可访问」。
 * `access()` 的失败（目录不可访问）刻意向外抛：与既有行为一致，由 handler 的 catch 包成 500。
 */
export async function validateLibraryPaths(input: {
  audioDirs: string[];
  lyricsDirs: string[];
  videoDirs: string[];
  subtitleDirs: string[];
}): Promise<LibraryPathValidation> {
  const { audioDirs, lyricsDirs, videoDirs, subtitleDirs } = input;

  for (const dir of audioDirs) {
    if (!path.isAbsolute(dir)) {
      return {
        ok: false,
        code: 'library_audio_path_not_absolute',
        message: `音频路径必须是绝对路径: ${dir}`,
        params: { dir }
      };
    }
    await access(dir);
  }
  for (const dir of lyricsDirs) {
    if (!path.isAbsolute(dir)) {
      return {
        ok: false,
        code: 'library_lyrics_path_not_absolute',
        message: `歌词路径必须是绝对路径: ${dir}`,
        params: { dir }
      };
    }
    await access(dir);
  }

  // 视频目录只校验「绝对路径 + 可访问」，**不**校验扩展名与内容。
  for (const dir of videoDirs) {
    if (!path.isAbsolute(dir)) {
      return {
        ok: false,
        code: 'library_video_path_not_absolute',
        message: `视频路径必须是绝对路径: ${dir}`,
        params: { dir }
      };
    }
    await access(dir);
  }

  // 字幕目录允许为空：视频功能可以先配目录、后放字幕；同目录字幕由扫描器兜底。
  for (const dir of subtitleDirs) {
    if (!path.isAbsolute(dir)) {
      return {
        ok: false,
        code: 'library_subtitle_path_not_absolute',
        message: `字幕路径必须是绝对路径: ${dir}`,
        params: { dir }
      };
    }
    await access(dir);
  }

  return { ok: true };
}
