/**
 * 准备安装包 / 便携包 / 首次启动预览共用的只读 IPADIC。
 *
 * 唯一的下载、SHA-256 校验与解压实现仍是 `@okashi/nlp` 的 installDictionary：
 * 构建时可联网，也会复用 `data/dicts-cache/`，但绝不把资产复制进用户工作区。
 */

import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { installDictionary } from '../packages/nlp/src/dict-install.js';
import { getEngineBindingVersion } from '../packages/nlp/src/engine-version.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const BUNDLED_IPADIC_DIR = path.resolve(repoRoot, 'apps', 'desktop', 'build', 'bundled-dicts');
const cacheDir = path.resolve(repoRoot, 'data', 'dicts-cache');
const ipadicDir = path.join(BUNDLED_IPADIC_DIR, 'lindera-ipadic');

await mkdir(BUNDLED_IPADIC_DIR, { recursive: true });

const version = getEngineBindingVersion();
const result = await installDictionary({
  id: 'ipadic',
  version,
  dictDir: BUNDLED_IPADIC_DIR,
  cacheDir
});

const noticePath = path.join(ipadicDir, 'NOTICE.txt');
if (!existsSync(noticePath)) {
  throw new Error(`随包 IPADIC 缺少授权 notice：${noticePath}`);
}

console.log(`[bundled-ipadic] ready ${version} at ${ipadicDir}` + (result.installed ? '' : ' (cached, unchanged)'));
