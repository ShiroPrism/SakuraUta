#!/usr/bin/env node
/**
 * Packaged desktop smoke check.
 *
 * Verifies that the unpacked Windows build can start outside the repository
 * and expose the packaged API. It is intentionally narrow: UI navigation and
 * business flows stay in their existing suites.
 *
 * Usage:
 *   node tests/check-packaged-desktop.mjs
 *   node tests/check-packaged-desktop.mjs --exe <path> --timeout <ms>
 *
 * The check uses a temporary userData directory so it never touches the real
 * profile or the developer's library. It fails when port 3001 is already in
 * use instead of silently probing another instance's API.
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { request } from 'node:http';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT_VERSION = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')).version;
const DEFAULT_EXE = path.join(REPO_ROOT, 'apps/desktop/release/win-unpacked/SakuraUta.exe');
const DEFAULT_RESOURCES = path.join(REPO_ROOT, 'apps/desktop/release/win-unpacked/resources');
const API_PORT = 3001;

const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : fallback;
};

const exePath = path.resolve(flag('--exe', DEFAULT_EXE));
const resourcesDir = path.resolve(flag('--resources', DEFAULT_RESOURCES));
const timeoutMs = Number(flag('--timeout', '45000'));

function assertPackagedLayout() {
  const required = [
    path.join(resourcesDir, 'app.asar'),
    path.join(resourcesDir, 'assets', 'kanji-variants', 'kanji-variants-trad-simp.json'),
    path.join(resourcesDir, 'data', 'user-dict', 'ja.csv'),
    path.join(resourcesDir, 'licenses', 'opencc-js', 'LICENSE'),
    path.join(resourcesDir, 'licenses', 'opencc-js', 'THIRD_PARTY_LICENSES.md')
  ];
  const missing = required.filter((file) => !existsSync(file));
  if (missing.length > 0) {
    throw new Error(`Packaged resources missing:\n${missing.join('\n')}`);
  }

  const forbidden = [
    path.join(resourcesDir, 'data', 'okashi.sqlite'),
    path.join(resourcesDir, 'data', 'dictionaries.sqlite'),
    path.join(resourcesDir, 'data', 'settings.json'),
    path.join(resourcesDir, 'data', 'netease-session.bin')
  ];
  const leaked = forbidden.filter((file) => existsSync(file));
  if (leaked.length > 0) {
    throw new Error(`Personal data leaked into package:\n${leaked.join('\n')}`);
  }

  // 0.60.0 起词典全部按需下载；安装包（resources）不得再携带任何 lindera-* 词典。
  const dictsDir = path.join(resourcesDir, 'data', 'dicts');
  const packagedDicts = existsSync(dictsDir) ? readdirSync(dictsDir).filter((name) => name.startsWith('lindera-')) : [];
  if (packagedDicts.length > 0) {
    throw new Error(
      `Packaged dictionaries must be absent:\n${packagedDicts.map((name) => path.join(dictsDir, name)).join('\n')}`
    );
  }
}

/** PID listening on the given TCP port, or null. Windows-only helper. */
function listeningPid(port) {
  const output = execFileSync('netstat', ['-ano', '-p', 'tcp'], { encoding: 'utf8' });
  for (const line of output.split(/\r?\n/)) {
    const fields = line.trim().split(/\s+/);
    if (fields.length < 5 || fields[3] !== 'LISTENING') {
      continue;
    }
    const local = fields[1];
    if (local.endsWith(`:${port}`)) {
      const pid = Number(fields[4]);
      return Number.isFinite(pid) ? pid : null;
    }
  }
  return null;
}

function killTree(pid) {
  try {
    execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
  } catch {
    // Already exited.
  }
}

function getJson(url) {
  return new Promise((resolve, reject) => {
    const req = request(url, { method: 'GET' }, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, body: JSON.parse(body) });
        } catch (error) {
          reject(new Error(`Invalid JSON from ${url}: ${error.message}`));
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(3000, () => req.destroy(new Error('request timeout')));
    req.end();
  });
}

async function waitForApi(deadline) {
  let lastError = '';
  while (Date.now() < deadline) {
    try {
      const { status, body } = await getJson(`http://127.0.0.1:${API_PORT}/api/info`);
      if (status === 200) {
        return body;
      }
      lastError = `HTTP ${status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Packaged API did not become ready: ${lastError}`);
}

async function main() {
  if (!existsSync(exePath)) {
    throw new Error(`Packaged executable not found: ${exePath}`);
  }

  const occupiedBy = listeningPid(API_PORT);
  if (occupiedBy !== null) {
    throw new Error(
      `Port ${API_PORT} is already in use by PID ${occupiedBy}. ` +
        'Close the running dev/packaged instance before running this check.'
    );
  }

  assertPackagedLayout();

  const userDataDir = await mkdtemp(path.join(os.tmpdir(), 'sakurauta-packaged-'));
  const child = spawn(exePath, [], {
    detached: false,
    stdio: 'ignore',
    windowsHide: true,
    env: {
      ...process.env,
      OKASHI_TEST_USER_DATA_DIR: userDataDir
    }
  });

  try {
    const info = await waitForApi(Date.now() + timeoutMs);
    if (info.mode !== 'packaged') {
      throw new Error(`Expected mode=packaged, got ${JSON.stringify(info)}`);
    }
    if (info.version !== ROOT_VERSION) {
      throw new Error(`Expected version ${ROOT_VERSION}, got ${JSON.stringify(info)}`);
    }
    const ownerPid = listeningPid(API_PORT);
    if (ownerPid !== null && ownerPid !== child.pid) {
      throw new Error(
        `API port ${API_PORT} is owned by PID ${ownerPid}, not the launched process ${child.pid}. ` +
          'The check would otherwise validate another instance.'
      );
    }
    console.log(`✓ Packaged app API ready (version ${info.version}, mode ${info.mode})`);
    console.log('✓ Required resources present; no personal data in package');
  } finally {
    if (child.pid && child.exitCode === null) {
      killTree(child.pid);
    }
    for (let attempt = 0; attempt < 20 && child.exitCode === null; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    await rm(userDataDir, { recursive: true, force: true }).catch(() => undefined);
  }

  if (listeningPid(API_PORT) !== null) {
    throw new Error(`Port ${API_PORT} still in use after stopping the packaged app`);
  }
}

await main().catch((error) => {
  console.error(`✗ ${error.message}`);
  process.exitCode = 1;
});
