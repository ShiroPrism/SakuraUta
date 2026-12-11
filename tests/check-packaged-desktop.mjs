#!/usr/bin/env node
/**
 * Packaged desktop smoke check.
 *
 * Verifies that the unpacked Windows build can start outside the repository
 * and expose the packaged API. It is intentionally narrow: UI navigation and
 * business flows stay in their existing suites.
 *
 * Usage:
 *   node --import tsx tests/check-packaged-desktop.mjs
 *   node --import tsx tests/check-packaged-desktop.mjs --exe <path> --timeout <ms>
 *
 * The check uses a temporary userData directory so it never touches the real
 * profile or the developer's library. It fails when port 3001 is already in
 * use instead of silently probing another instance's API.
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, request } from 'node:http';
import { normalizeOsLocaleToUiLocale } from '../apps/desktop/src/shared/types/locale.ts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT_VERSION = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')).version;
const DEFAULT_EXE = path.join(REPO_ROOT, 'apps/desktop/release/win-unpacked/SakuraUta.exe');
const DEFAULT_RESOURCES = path.join(REPO_ROOT, 'apps/desktop/release/win-unpacked/resources');
const API_PORT = 3001;
const hostOsLocale = Intl.DateTimeFormat().resolvedOptions().locale;
const expectedUiLocale = normalizeOsLocaleToUiLocale(hostOsLocale);

const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : fallback;
};

const exePath = path.resolve(flag('--exe', DEFAULT_EXE));
const resourcesDir = path.resolve(flag('--resources', DEFAULT_RESOURCES));
const timeoutMs = Number(flag('--timeout', '45000'));

function assertPackagedLayout() {
  const bundledIpadic = path.join(resourcesDir, 'dicts', 'lindera-ipadic');
  const required = [
    path.join(resourcesDir, 'app.asar'),
    path.join(resourcesDir, 'assets', 'kanji-variants', 'kanji-variants-trad-simp.json'),
    path.join(resourcesDir, 'data', 'user-dict', 'ja.csv'),
    path.join(bundledIpadic, 'metadata.json'),
    path.join(bundledIpadic, 'dict.trie'),
    path.join(bundledIpadic, 'dict.valsidx'),
    path.join(bundledIpadic, 'dict.words'),
    path.join(bundledIpadic, 'matrix.mtx'),
    path.join(bundledIpadic, 'NOTICE.txt'),
    path.join(bundledIpadic, '.okashi-dict-pin'),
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

  const bundledRoot = path.join(resourcesDir, 'dicts');
  const bundledEntries = existsSync(bundledRoot) ? readdirSync(bundledRoot) : [];
  if (bundledEntries.length !== 1 || bundledEntries[0] !== 'lindera-ipadic') {
    throw new Error(`Bundled dictionary root must contain only lindera-ipadic: ${bundledEntries.join(', ')}`);
  }
  const metadata = JSON.parse(readFileSync(path.join(bundledIpadic, 'metadata.json'), 'utf8'));
  if (metadata.format_version !== 3) {
    throw new Error(`Bundled IPADIC must use Lindera v7 format 3, got ${JSON.stringify(metadata.format_version)}`);
  }

  // 随包词典只在 resources/dicts 的显式白名单中；可写 data/dicts 不得混入任何词典。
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

async function reserveTcpPort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : null;
  await new Promise((resolve) => server.close(() => resolve()));
  if (!port) {
    throw new Error('Unable to reserve a CDP port');
  }
  return port;
}

function requestJson(url, options = {}) {
  return new Promise((resolve, reject) => {
    const body = options.body === undefined ? null : JSON.stringify(options.body);
    const req = request(
      url,
      {
        method: options.method ?? 'GET',
        headers: body
          ? {
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(body)
            }
          : undefined
      },
      (res) => {
        let body = '';
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, body: JSON.parse(body) });
          } catch (error) {
            reject(new Error(`Invalid JSON from ${url}: ${error.message}`));
          }
        });
      }
    );
    req.on('error', reject);
    req.setTimeout(3000, () => req.destroy(new Error('request timeout')));
    if (body) req.write(body);
    req.end();
  });
}

const getJson = (url) => requestJson(url);
const postJson = (url, body) => requestJson(url, { method: 'POST', body });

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

async function waitForCdpRendererHash(port, deadline) {
  let lastError = '';
  while (Date.now() < deadline) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = targets.find((target) => target.type === 'page' && target.url.startsWith('file://'));
      if (page) {
        return new URL(page.url).hash;
      }
      lastError = `No file:// page in ${targets.length} CDP targets`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Packaged renderer did not appear in CDP: ${lastError}`);
}

async function waitForFirstLaunchMarker(settingsPath, deadline) {
  let lastSettings = null;
  while (Date.now() < deadline) {
    try {
      lastSettings = JSON.parse(await readFile(settingsPath, 'utf8'));
      if (lastSettings?.firstLaunch?.completed === true) {
        return lastSettings;
      }
    } catch {
      // The marker is written asynchronously after the window opens.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`First-launch marker was not completed: ${JSON.stringify(lastSettings)}`);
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
  const cdpPort = await reserveTcpPort();
  const child = spawn(exePath, [], {
    detached: false,
    stdio: 'ignore',
    windowsHide: true,
    env: {
      ...process.env,
      OKASHI_TEST_USER_DATA_DIR: userDataDir,
      OKASHI_TEST_CDP_PORT: String(cdpPort)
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
    const settings = await getJson(`http://127.0.0.1:${API_PORT}/api/settings`);
    if (settings.status !== 200 || settings.body.locale !== expectedUiLocale) {
      throw new Error(
        `Fresh packaged profile locale ${JSON.stringify(settings.body.locale)} does not match ` +
          `host locale ${hostOsLocale} normalized to ${expectedUiLocale}: ${JSON.stringify(settings)}`
      );
    }
    const dictionaries = await getJson(`http://127.0.0.1:${API_PORT}/api/tokenizer-dictionaries`);
    if (dictionaries.status !== 200) {
      throw new Error(`Bundled dictionary status failed: HTTP ${dictionaries.status}`);
    }
    const ipadic = dictionaries.body.items.find((item) => item.id === 'ipadic');
    if (ipadic?.bundled !== true || ipadic.installed !== true || ipadic.usable !== true) {
      throw new Error(`Bundled IPADIC status is not ready: ${JSON.stringify(ipadic)}`);
    }
    const tokenized = await postJson(`http://127.0.0.1:${API_PORT}/api/tokenize`, { text: 'こんにちは' });
    if (tokenized.status !== 200 || tokenized.body.engine?.dictionary !== 'ipadic' || tokenized.body.tokenCount < 1) {
      throw new Error(`Offline bundled IPADIC tokenization failed: ${JSON.stringify(tokenized)}`);
    }
    const copiedIntoWorkspace = path.join(userDataDir, 'workspace', 'data', 'dicts', 'lindera-ipadic');
    if (existsSync(copiedIntoWorkspace)) {
      throw new Error(`Bundled IPADIC was copied into the writable workspace: ${copiedIntoWorkspace}`);
    }
    const initialHash = await waitForCdpRendererHash(cdpPort, Date.now() + timeoutMs);
    if (initialHash !== '#/settings') {
      throw new Error(`Fresh packaged profile did not open Settings first: ${initialHash || '(empty hash)'}`);
    }
    const settingsPath = path.join(userDataDir, 'workspace', 'data', 'settings.json');
    await waitForFirstLaunchMarker(settingsPath, Date.now() + timeoutMs);
    console.log(`✓ Packaged app API ready (version ${info.version}, mode ${info.mode})`);
    console.log(`✓ Fresh profile locale ${expectedUiLocale} matches host locale ${hostOsLocale}`);
    console.log('✓ Fresh packaged profile opened Settings and completed the one-time route marker');
    console.log('✓ Bundled IPADIC status and offline tokenization passed without workspace copy');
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
