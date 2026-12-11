/**
 * 词典目录解析（ADR-0008 §5）。
 *
 * Lindera 预构建词典不在 npm 包内，由 scripts/fetch-lindera-dicts.mjs
 * 下载到 data/dicts/lindera-<name>/（版本 pin + sha256）。
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { resolveWorkspaceRootSync } from '@okashi/core/workspace-settings';

export interface DictPaths {
  dictDir: string;
  /** 安装包 / 便携包的只读词典根；普通开发态未设置。 */
  bundledDictDir?: string;
  ipadic: string;
  koDic: string;
  ccCedict: string;
  userDictDir: string;
}

/** Lindera v7 词典格式的必需文件。安装、可用性与分层解析共用这一份清单。 */
export const REQUIRED_DICTIONARY_FILES = [
  'metadata.json',
  'dict.trie',
  'dict.valsidx',
  'dict.words',
  'matrix.mtx'
] as const;

/** Lindera v7.0.0 起的二进制词典格式版本。 */
export const MIN_DICTIONARY_FORMAT_VERSION = 3;

export interface ResolvedDictionaryDirectory {
  directory: string;
  source: 'workspace' | 'bundled';
}

/**
 * 解析词典根目录。优先级：
 *   1. OKASHI_DICT_DIR 环境变量
 *   2. OKASHI_APP_ROOT/data/dicts（打包态由主进程显式设置）
 *   3. 从 cwd 上溯到 monorepo 根的 data/dicts
 *   4. cwd/data/dicts（兜底）
 */
export function resolveDictDir(startDir: string = process.cwd()): string {
  if (process.env.OKASHI_DICT_DIR) {
    return path.resolve(process.env.OKASHI_DICT_DIR);
  }
  return path.join(resolveWorkspaceRootSync(startDir), 'data', 'dicts');
}

/**
 * 安装包 / 便携包 / 首次启动预览的只读词典根。
 *
 * 该路径必须由 Electron 主进程或预览启动器显式注入。`@okashi/nlp` 不读取
 * Electron API，普通开发态也不会猜测安装目录。
 */
export function resolveBundledDictDir(): string | undefined {
  const configured = process.env.OKASHI_BUNDLED_DICT_DIR?.trim();
  return configured ? path.resolve(configured) : undefined;
}

/** 判断一个绝对/相对路径是否等于或位于给定根目录内。 */
export function isPathInsideDirectory(candidate: string, root: string): boolean {
  const resolvedCandidate = path.resolve(candidate);
  const resolvedRoot = path.resolve(root);
  const relative = path.relative(resolvedRoot, resolvedCandidate);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function hasSupportedFormatVersion(directory: string): boolean {
  try {
    const raw = readFileSync(path.join(directory, 'metadata.json'), 'utf8');
    const parsed = JSON.parse(raw) as { format_version?: unknown };
    return typeof parsed.format_version === 'number' && parsed.format_version >= MIN_DICTIONARY_FORMAT_VERSION;
  } catch {
    return false;
  }
}

/** 同步可用性探测；索引安装检查与分析器加载共用。 */
export function isDictionaryDirectoryUsable(directory: string): boolean {
  return (
    REQUIRED_DICTIONARY_FILES.every((file) => existsSync(path.join(directory, file))) &&
    hasSupportedFormatVersion(directory)
  );
}

/**
 * 按“可写工作区优先、只读内置词典回退”的顺序解析一套词典目录。
 *
 * 返回真实目录本身，不做复制或合并。工作区目录不完整时直接回退到内置目录，
 * 避免半成品下载遮住随包资产。
 */
export function resolveDictionaryDirectory(options: {
  dictDir: string;
  bundledDictDir?: string | null;
  id: string;
}): ResolvedDictionaryDirectory | null {
  const candidates: Array<{ directory: string; source: 'workspace' | 'bundled' }> = [];
  const seen = new Set<string>();
  const addCandidate = (root: string | null | undefined, source: 'workspace' | 'bundled'): void => {
    if (!root) {
      return;
    }
    const directory = path.resolve(root, `lindera-${options.id}`);
    const identity = process.platform === 'win32' ? directory.toLowerCase() : directory;
    if (seen.has(identity)) {
      return;
    }
    seen.add(identity);
    candidates.push({ directory, source });
  };

  const bundledRoot = options.bundledDictDir;
  const workspaceOverlapsBundled = bundledRoot ? isPathInsideDirectory(options.dictDir, bundledRoot) : false;
  if (!workspaceOverlapsBundled) {
    addCandidate(options.dictDir, 'workspace');
  }
  // 随包只读资产只有一个合法成员：IPADIC。即使外部注入的目录里混入其他
  // lindera-* 目录，也不得借此绕过设置页下载 / 版本选择契约。
  if (options.id === 'ipadic') {
    addCandidate(options.bundledDictDir, 'bundled');
  }
  return candidates.find((candidate) => isDictionaryDirectoryUsable(candidate.directory)) ?? null;
}

/**
 * 解析仓库根的静态资产目录 assets/。
 *
 * 约定：data/ 存放动态生成物（数据库、词典下载缓存，gitignore）；
 * 长久不变的静态文件（如 ADR-0009 汉字变体表）放 <root>/assets/ 并受 git 管理。
 * 打包态的静态资产随安装资源分发，因此优先接受 OKASHI_ASSETS_DIR。
 */
export function resolveAssetsDir(startDir: string = process.cwd()): string {
  const configuredAssetsDir = process.env.OKASHI_ASSETS_DIR?.trim();
  if (configuredAssetsDir) {
    return path.resolve(configuredAssetsDir);
  }
  return path.join(resolveWorkspaceRootSync(startDir), 'assets');
}

export function resolveDictPaths(startDir?: string): DictPaths {
  const dictDir = resolveDictDir(startDir);
  const bundledDictDir = resolveBundledDictDir();
  const repoRoot = resolveWorkspaceRootSync(startDir ?? process.cwd());
  return {
    dictDir,
    bundledDictDir,
    ipadic: path.join(dictDir, 'lindera-ipadic'),
    koDic: path.join(dictDir, 'lindera-ko-dic'),
    ccCedict: path.join(dictDir, 'lindera-cc-cedict'),
    userDictDir: path.join(repoRoot, 'data', 'user-dict')
  };
}
