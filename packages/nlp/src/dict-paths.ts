/**
 * 词典目录解析（ADR-0008 §5）。
 *
 * Lindera 预构建词典不在 npm 包内，由 scripts/fetch-lindera-dicts.mjs
 * 下载到 data/dicts/lindera-<name>/（版本 pin + sha256）。
 */

import path from 'node:path';
import { resolveWorkspaceRootSync } from '@okashi/core/workspace-settings';

export interface DictPaths {
  dictDir: string;
  ipadic: string;
  koDic: string;
  ccCedict: string;
  userDictDir: string;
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
  const repoRoot = resolveWorkspaceRootSync(startDir ?? process.cwd());
  return {
    dictDir,
    ipadic: path.join(dictDir, 'lindera-ipadic'),
    koDic: path.join(dictDir, 'lindera-ko-dic'),
    ccCedict: path.join(dictDir, 'lindera-cc-cedict'),
    userDictDir: path.join(repoRoot, 'data', 'user-dict')
  };
}
