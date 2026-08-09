#!/usr/bin/env node
/**
 * ensure-electron.mjs
 * 检查 Electron 二进制文件是否存在，若缺失则重新下载。
 * 在 dev:desktop 启动前自动运行，避免手动干预。
 */
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');

// CI 质量门（typecheck/test/electron-vite 打包）不需要 Electron 二进制，
// 设置 ELECTRON_SKIP_BINARY_DOWNLOAD=1 跳过约 100MB 的下载。
if (process.env.ELECTRON_SKIP_BINARY_DOWNLOAD === '1') {
  console.log('✓ ELECTRON_SKIP_BINARY_DOWNLOAD=1 — skip Electron binary check');
  process.exit(0);
}

// pnpm 在 monorepo 中 electron 的实际路径
// 先找 apps/desktop/node_modules，再找根 node_modules
function findElectronPkg() {
  const candidates = [
    join(root, 'apps', 'desktop', 'node_modules', 'electron'),
    join(root, 'node_modules', 'electron'),
    // pnpm virtual store
    ...(() => {
      try {
        const store = join(root, 'node_modules', '.pnpm');
        if (!existsSync(store)) return [];
        const { readdirSync } = require('node:fs');
        return readdirSync(store)
          .filter((d) => d.startsWith('electron@'))
          .map((d) => join(store, d, 'node_modules', 'electron'));
      } catch {
        return [];
      }
    })()
  ];
  for (const c of candidates) {
    if (existsSync(join(c, 'package.json'))) return c;
  }
  return null;
}

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

let electronPkgPath = findElectronPkg();

if (!electronPkgPath) {
  // 从 apps/desktop 解析，因为 electron 是它的依赖
  try {
    const r = createRequire(join(root, 'apps', 'desktop', 'index.js'));
    electronPkgPath = dirname(r.resolve('electron/package.json'));
  } catch {
    console.error('✗ Cannot find electron package. Run pnpm install first.');
    process.exit(1);
  }
}

const pathTxt = join(electronPkgPath, 'path.txt');
const installScript = join(electronPkgPath, 'install.js');

if (existsSync(pathTxt)) {
  const exeName = readFileSync(pathTxt, 'utf-8').trim();
  const exePath = join(electronPkgPath, 'dist', exeName);
  if (existsSync(exePath)) {
    console.log('✓ Electron binary OK');
    process.exit(0);
  }
}

console.log('⚠ Electron binary missing, downloading...');
const result = spawnSync('node', [installScript], { stdio: 'inherit' });
if (result.status !== 0) {
  console.error('✗ Electron download failed.');
  process.exit(1);
}
console.log('✓ Electron binary downloaded');
