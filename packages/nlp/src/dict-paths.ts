/**
 * 词典目录解析（ADR-0008 §5）。
 *
 * Lindera 预构建词典不在 npm 包内，由 scripts/fetch-lindera-dicts.mjs
 * 下载到 data/dicts/lindera-<name>/（版本 pin + sha256）。
 */

import { accessSync } from 'node:fs';
import path from 'node:path';

export interface DictPaths {
  dictDir: string;
  ipadic: string;
  koDic: string;
  ccCedict: string;
  userDictDir: string;
}

function exists(filePath: string): boolean {
  try {
    accessSync(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * 从 startDir 向上寻找 pnpm-workspace.yaml（与 packages/cli 的
 * findWorkspaceRoot 同策略），找到则返回该目录。
 */
function findWorkspaceRoot(startDir: string): string | null {
  let current = startDir;
  for (;;) {
    if (exists(path.join(current, 'pnpm-workspace.yaml'))) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
}

function configuredWorkspaceRoot(startDir: string): string {
  const configuredRoot = process.env.OKASHI_APP_ROOT?.trim();
  if (configuredRoot) {
    return path.resolve(configuredRoot);
  }
  return findWorkspaceRoot(startDir) ?? startDir;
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
  return path.join(configuredWorkspaceRoot(startDir), 'data', 'dicts');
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
  return path.join(configuredWorkspaceRoot(startDir), 'assets');
}

export function resolveDictPaths(startDir?: string): DictPaths {
  const dictDir = resolveDictDir(startDir);
  const repoRoot = configuredWorkspaceRoot(startDir ?? process.cwd());
  return {
    dictDir,
    ipadic: path.join(dictDir, 'lindera-ipadic'),
    koDic: path.join(dictDir, 'lindera-ko-dic'),
    ccCedict: path.join(dictDir, 'lindera-cc-cedict'),
    userDictDir: path.join(repoRoot, 'data', 'user-dict')
  };
}
