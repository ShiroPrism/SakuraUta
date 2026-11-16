import path from 'node:path';
import { access, cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { app } from 'electron';
import {
  DEFAULT_JA_DICT_KIND,
  DEFAULT_ZH_DICT_KIND,
  resolveJaDictKind,
  resolveZhDictKind,
  type TokenizerDictionarySettings
} from '@okashi/jp-nlp';
import { resolveWorkspacePaths, type ResolvedWorkspacePaths } from '@okashi/core/workspace-settings';
import type { WebDavSource } from '@okashi/core';
import type { TtsSettings, TtsSettingsPatch } from '@shared/types/tts.js';

let runtimeAudioDirs: string[] | null = null;
let runtimeLyricsDirs: string[] | null = null;
let runtimeVideoDirs: string[] | null = null;

export async function findWorkspaceRoot(startDir: string): Promise<string> {
  const configuredRoot = process.env.OKASHI_APP_ROOT?.trim();
  if (configuredRoot) {
    return path.resolve(configuredRoot);
  }

  // Installed apps cannot rely on cwd containing pnpm-workspace.yaml. Keep
  // writable data under userData so an installed build never writes into the
  // installation directory (or the developer's repository data).
  if (app.isPackaged) {
    return path.join(app.getPath('userData'), 'workspace');
  }

  return findDevelopmentWorkspaceRoot(startDir);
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
  if (!app.isPackaged) {
    return;
  }

  const root = await findWorkspaceRoot(process.cwd());
  const dataDir = path.join(root, 'data');
  const dirs = [
    dataDir,
    path.join(dataDir, 'library'),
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

async function findDevelopmentWorkspaceRoot(startDir: string): Promise<string> {
  let current = startDir;
  while (true) {
    const markerPath = path.join(current, 'pnpm-workspace.yaml');
    try {
      await access(markerPath);
      return current;
    } catch {
      const parent = path.dirname(current);
      if (parent === current) {
        return startDir;
      }
      current = parent;
    }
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
  /**
   * WebDAV 视频来源（ADR-0062）。密码不在 settings.json；只用 safeStorage 加密文件。
   */
  webdavSources?: WebDavSource[];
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

/**
 * 读-合并-写地更新 `data/settings.json`。
 *
 * 必须用 patch 语义而不是整体覆盖：`audioDirs`/`lyricsDirs`/`dictionaryDbPath`/
 * `tokenizerDictionary` 由不同的入口分别保存，整体覆盖会互相抹掉对方的字段。
 */
export async function patchSettingsJson(root: string, patch: Partial<SettingsJson>): Promise<void> {
  const settingsPath = path.resolve(root, 'data/settings.json');
  const dir = path.dirname(settingsPath);
  const existing = (await loadSettingsJson(root)) ?? {};
  await mkdir(dir, { recursive: true });
  await writeFile(settingsPath, JSON.stringify({ ...existing, ...patch }, null, 2), 'utf8');
}

/**
 * 保存曲库路径。`videoDirs` 省略（`undefined`）时**不触碰** settings.json 里已有的
 * `videoDirs`：调用方（HTTP 接线层）尚未透传该参数时不能把用户配好的视频目录抹掉。
 */
export async function saveSettingsJson(
  root: string,
  audioDirs: string[],
  lyricsDirs: string[],
  videoDirs?: string[],
  webdavSources?: WebDavSource[]
): Promise<void> {
  const patch: Partial<SettingsJson> = { audioDirs, lyricsDirs };
  if (videoDirs !== undefined) {
    patch.videoDirs = videoDirs;
  }
  if (webdavSources !== undefined) {
    patch.webdavSources = webdavSources;
  }
  await patchSettingsJson(root, patch);
}

/** 读取日语分词词典选择（缺省或损坏时返回空对象，由 jp-nlp 的优先级规则兜底）。 */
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

export const DEFAULT_TTS_SPEED = 1.0;
/** VOICEVOX 引擎默认端口（官方客户端默认监听 50021）。 */
export const DEFAULT_VOICEVOX_PORT = 50021;
/**
 * 默认引擎 = 在线 edge-tts：新装用户无需先装本地软件就能朗读。
 * 失败时由界面给出可操作错误，不静默切回 VOICEVOX（声音会变）。
 */
export const DEFAULT_TTS_ENGINE_ID = 'edge';

const TTS_ENGINE_IDS = ['voicevox', 'edge'] as const;

function isTtsEngineId(value: unknown): value is TtsSettings['engineId'] {
  return typeof value === 'string' && (TTS_ENGINE_IDS as readonly string[]).includes(value);
}

/** 未知 / 缺失的 engineId 一律归一为默认引擎（不做旧值迁移）。 */
function normalizeEngineId(value: unknown): TtsSettings['engineId'] {
  return isTtsEngineId(value) ? value : DEFAULT_TTS_ENGINE_ID;
}

function normalizeVoiceByEngine(value: unknown): Partial<Record<'voicevox' | 'edge', string>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {};
  }
  const raw = value as Record<string, unknown>;
  const result: Partial<Record<'voicevox' | 'edge', string>> = {};
  for (const engineId of TTS_ENGINE_IDS) {
    if (typeof raw[engineId] === 'string') {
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

/**
 * 读取 TTS 设置并归一化：缺省/损坏字段回落到默认值。
 *
 * 只有连接参数与界面偏好（engineId / speed / voiceByEngine / voicevox.port）；
 * settings.json 里可能残留旧版本写的引擎路径 / 声音字段，这里**不读**也不迁移。
 * 未知 engineId（例如手改文件写错）归一为 `edge`，避免整节设置不可用。
 */
export async function readTtsSettings(): Promise<TtsSettings> {
  const root = await findWorkspaceRoot(process.cwd());
  const settings = await loadSettingsJson(root);
  const tts = settings?.tts ?? {};
  return {
    engineId: normalizeEngineId(tts.engineId),
    speed: typeof tts.speed === 'number' && Number.isFinite(tts.speed) ? tts.speed : DEFAULT_TTS_SPEED,
    voiceByEngine: normalizeVoiceByEngine(tts.voiceByEngine),
    voicevox: { port: normalizeVoicevoxPort(tts.voicevox?.port) }
  };
}

/**
 * 读-合并-写地更新 TTS 设置（不触碰曲库路径、分词词典等其它字段），返回归一化后的全量。
 *
 * `voiceByEngine` / `voicevox` 按字段浅合并（不整体替换）：只保存声音时不能把端口抹掉。
 */
export async function writeTtsSettings(patch: TtsSettingsPatch): Promise<TtsSettings> {
  const root = await findWorkspaceRoot(process.cwd());
  const settings = await loadSettingsJson(root);
  const previous = settings?.tts ?? {};
  const next: Partial<TtsSettings> = { ...previous };
  if (patch.engineId !== undefined) {
    next.engineId = patch.engineId;
  }
  if (patch.speed !== undefined) {
    next.speed = patch.speed;
  }
  if (patch.voiceByEngine !== undefined) {
    next.voiceByEngine = {
      ...normalizeVoiceByEngine(previous.voiceByEngine),
      ...normalizeVoiceByEngine(patch.voiceByEngine)
    };
  }
  if (patch.voicevox !== undefined) {
    next.voicevox = {
      port: normalizeVoicevoxPort(patch.voicevox.port ?? previous.voicevox?.port)
    };
  }
  await patchSettingsJson(root, { tts: next });
  return readTtsSettings();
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
      videoDirs: runtimeVideoDirs
    }
  });
}

export function setRuntimeLibraryPaths(audioDirs: string[], lyricsDirs: string[], videoDirs?: string[]): void {
  runtimeAudioDirs = audioDirs;
  runtimeLyricsDirs = lyricsDirs;
  if (videoDirs !== undefined) {
    runtimeVideoDirs = videoDirs;
  }
}

/** 歌词目录校验：递归找一份 `.lrc`。 */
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

export type LibraryPathValidation = { ok: true } | { ok: false; message: string };

/**
 * 曲库路径校验（ADR-0038 决策 4 / 审计 A-06）。
 *
 * 原先这套策略整段写在 HTTP handler 里（含遍历歌词目录树），规则只存在于传输层、
 * 也没有第二个调用方 —— 现在归 service，handler 只解析请求体。
 *
 * ⚠️ 逐条错误**文案是前端契约**，不得改动。
 * `access()` 的失败（目录不可访问）刻意向外抛：与既有行为一致，由 handler 的 catch 包成 500。
 */
export async function validateLibraryPaths(input: {
  audioDirs: string[];
  lyricsDirs: string[];
  videoDirs: string[];
}): Promise<LibraryPathValidation> {
  const { audioDirs, lyricsDirs, videoDirs } = input;

  if (audioDirs.length === 0) {
    return { ok: false, message: '至少需要一个音频文件夹' };
  }
  if (lyricsDirs.length === 0) {
    return { ok: false, message: '至少需要一个歌词文件夹' };
  }

  for (const dir of audioDirs) {
    if (!path.isAbsolute(dir)) {
      return { ok: false, message: `音频路径必须是绝对路径: ${dir}` };
    }
    await access(dir);
  }
  for (const dir of lyricsDirs) {
    if (!path.isAbsolute(dir)) {
      return { ok: false, message: `歌词路径必须是绝对路径: ${dir}` };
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
    return { ok: false, message: '歌词目录中未检测到 .lrc 歌词文件' };
  }

  // 视频目录只校验「绝对路径 + 可访问」，**不**校验扩展名与内容：
  // 配了空目录是合法的（开关开启但暂时没有片子），与歌词目录的 .lrc 校验刻意不同。
  for (const dir of videoDirs) {
    if (!path.isAbsolute(dir)) {
      return { ok: false, message: `视频路径必须是绝对路径: ${dir}` };
    }
    await access(dir);
  }

  return { ok: true };
}
