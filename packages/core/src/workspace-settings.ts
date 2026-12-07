/**
 * 曲库路径解析的**跨进程单一实现**（ADR-0038 决策 6 / 审计 A-04）。
 *
 * 此前桌面端与 CLI 各有一套 `getWorkspacePaths`：桌面端读 `data/settings.json`，
 * CLI 只认环境变量 —— 于是「CLI 裸跑 rebuild」按默认值（`data/library`）解析曲库，
 * 会把真实索引清空。这里把「优先级 + 默认值 + env 变量名」收敛成一份纯函数：
 *
 * ```
 * 运行时覆盖（仅桌面端有）→ settings.json → 环境变量 → 默认值
 * ```
 *
 * 为什么住在 `@okashi/core`：与 ADR-0030 的 schema 改名清单同理 —— 它是**跨进程共享的
 * 解析契约**，core 无运行时依赖、两侧都已依赖它。纯函数、不做文件 IO（读取由调用方完成），
 * 因此可在 Node 下直接单测。
 */
import { existsSync } from 'node:fs';
import path from 'node:path';

/** 从 startDir 向上寻找 pnpm-workspace.yaml，找到则返回该目录。 */
export function findWorkspaceRootSync(startDir: string): string | null {
  let current = path.resolve(startDir);
  for (;;) {
    if (existsSync(path.join(current, 'pnpm-workspace.yaml'))) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
}

/** 解析工作区根目录：优先 OKASHI_APP_ROOT，否则上溯 pnpm-workspace.yaml，最后回退 startDir。 */
export function resolveWorkspaceRootSync(
  startDir: string,
  env: Record<string, string | undefined> = process.env
): string {
  const configuredRoot = env.OKASHI_APP_ROOT?.trim();
  if (configuredRoot) {
    return path.resolve(configuredRoot);
  }
  return findWorkspaceRootSync(startDir) ?? path.resolve(startDir);
}

/** `data/settings.json` 里与路径有关的字段（其余字段由各自的消费者解析）。 */
export interface WorkspacePathSettings {
  audioDirs?: string[];
  lyricsDirs?: string[];
  /** 缺失或空数组 = 不扫视频（与「显式置空」同义，见 ADR-0027 §4）。 */
  videoDirs?: string[];
  /** 独立字幕文件夹；缺省为空，不复制 videoDirs。视频同目录字幕由扫描器兜底。 */
  subtitleDirs?: string[];
  dictionaryDbPath?: string;
}

/** 运行时覆盖（桌面端 `setRuntimeLibraryPaths` 写入；`null` = 未设置）。 */
export interface RuntimeLibraryPaths {
  audioDirs?: string[] | null;
  lyricsDirs?: string[] | null;
  videoDirs?: string[] | null;
  subtitleDirs?: string[] | null;
}

export interface ResolveWorkspacePathsInput {
  /** 仓库根（`findWorkspaceRoot` 的结果）；所有相对路径相对它解析。 */
  root: string;
  settings?: WorkspacePathSettings | null;
  env?: Record<string, string | undefined>;
  runtime?: RuntimeLibraryPaths;
}

export interface ResolvedWorkspacePaths {
  audioDirs: string[];
  lyricsDirs: string[];
  videoDirs: string[];
  subtitleDirs: string[];
  dbPath: string;
  dictionaryDbPath: string;
}

export const DEFAULT_AUDIO_DIR = 'data/library';
export const DEFAULT_DB_RELATIVE_PATH = 'data/okashi.sqlite';
export const DEFAULT_DICTIONARY_DB_RELATIVE_PATH = 'data/dictionaries.sqlite';

/** 去掉空白项；用于 runtime 显式数组（保留 `[]`）。 */
function cleanDirs(values: readonly string[]): string[] {
  return values.map((value) => value.trim()).filter((value) => value.length > 0);
}

/** 去掉空白项；空数组视为「未提供」（与 settings.json 的缺省语义一致）。 */
function nonEmpty(values: readonly string[] | undefined | null): string[] | null {
  if (!values || values.length === 0) {
    return null;
  }
  const trimmed = cleanDirs(values);
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * env 里的目录列表：按平台分隔符切分。
 * 桌面端通常传单值（切分后仍是 1 个），CLI 传 `;`/`:` 拼接多值 —— 同一份实现都能吃。
 */
function envDirList(env: Record<string, string | undefined>, name: string): string[] | null {
  const raw = env[name];
  if (!raw) {
    return null;
  }
  return nonEmpty(raw.split(path.delimiter));
}

function resolveDirs(root: string, dirs: readonly string[]): string[] {
  return dirs.map((dir) => path.resolve(root, dir));
}

/**
 * 解析曲库路径与两个数据库路径。优先级逐条与改动前一致（桌面端 `workspaceConfig.getWorkspacePaths`）。
 *
 * 四类目录（audioDirs / lyricsDirs / videoDirs / subtitleDirs）缺省均为 `[]`（ADR-0085）；
 * 仅当 `lyricsDirs` 未显式设置且 `audioDirs` 非空时，`lyricsDirs` 回落到 `audioDirs`。
 */
export function resolveWorkspacePaths(input: ResolveWorkspacePathsInput): ResolvedWorkspacePaths {
  const root = input.root;
  const settings = input.settings ?? null;
  const env = input.env ?? {};
  const runtime = input.runtime ?? {};

  const audioSource =
    runtime.audioDirs !== null && runtime.audioDirs !== undefined
      ? cleanDirs(runtime.audioDirs)
      : (nonEmpty(settings?.audioDirs) ?? envDirList(env, 'OKASHI_AUDIO_DIR') ?? []);
  const audioDirs = resolveDirs(root, audioSource);

  const lyricsSource =
    runtime.lyricsDirs !== null && runtime.lyricsDirs !== undefined
      ? cleanDirs(runtime.lyricsDirs)
      : (nonEmpty(settings?.lyricsDirs) ?? envDirList(env, 'OKASHI_LYRICS_DIR'));
  // 歌词目录缺省或显式为空时，若音频目录非空则回落到音频目录，否则保持空数组。
  const lyricsDirs = lyricsSource && lyricsSource.length > 0 ? resolveDirs(root, lyricsSource) : [...audioDirs];

  const videoSource =
    runtime.videoDirs !== null && runtime.videoDirs !== undefined
      ? runtime.videoDirs
      : (nonEmpty(settings?.videoDirs) ?? envDirList(env, 'OKASHI_VIDEO_DIR') ?? []);
  const videoDirs = resolveDirs(root, videoSource);

  const subtitleSource =
    runtime.subtitleDirs !== null && runtime.subtitleDirs !== undefined
      ? runtime.subtitleDirs
      : (nonEmpty(settings?.subtitleDirs) ?? envDirList(env, 'OKASHI_SUBTITLE_DIR') ?? []);
  const subtitleDirs = resolveDirs(root, subtitleSource);

  const dbPath = path.resolve(root, env.OKASHI_DB_PATH || DEFAULT_DB_RELATIVE_PATH);

  const rawDictionaryDbPath = env.OKASHI_DICTIONARY_DB_PATH?.trim() || settings?.dictionaryDbPath?.trim();
  const dictionaryDbPath = path.resolve(root, rawDictionaryDbPath || DEFAULT_DICTIONARY_DB_RELATIVE_PATH);

  return { audioDirs, lyricsDirs, videoDirs, subtitleDirs, dbPath, dictionaryDbPath };
}
