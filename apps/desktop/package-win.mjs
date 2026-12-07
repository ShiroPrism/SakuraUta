import { spawn } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const deployDir = path.join(__dirname, '.deploy-app');
const releaseDir = path.join(__dirname, 'release');
const previousReleaseDir = path.join(__dirname, 'release.prev');
const deployPackageJsonPath = path.join(deployDir, 'package.json');

function isLockedOutputError(error) {
  return error && typeof error === 'object' && ['EBUSY', 'EPERM', 'EACCES'].includes(error.code);
}

async function rotatePreviousReleaseForCleanup() {
  let archiveDir = path.join(__dirname, `release.prev-${Date.now()}`);
  for (let suffix = 1; existsSync(archiveDir); suffix += 1) {
    archiveDir = path.join(__dirname, `release.prev-${Date.now()}-${suffix}`);
  }
  try {
    await rename(previousReleaseDir, archiveDir);
  } catch (error) {
    if (!isLockedOutputError(error)) {
      throw error;
    }
    // If the previous directory itself is pinned, keep the current output in
    // a timestamped archive and let the builder create a fresh release/.
    console.warn(`Previous release directory is locked; keeping ${previousReleaseDir}`);
    return { archiveDir, rotated: false };
  }
  try {
    await rm(archiveDir, { recursive: true, force: true });
  } catch (error) {
    if (!isLockedOutputError(error)) {
      throw error;
    }
    // Windows Search can briefly retain a handle inside the previous build.
    // Keep the archived remains for manual cleanup instead of blocking packaging.
    console.warn(`Previous release is locked; archived it at ${archiveDir}`);
  }
  return { archiveDir, rotated: true };
}

function getPnpmCommand() {
  return process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
}

function quoteArgument(value) {
  if (!/[\s"]/u.test(value)) {
    return value;
  }

  return `"${value.replaceAll('"', '\\"')}"`;
}

function run(command, args, cwd) {
  return new Promise((resolve, reject) => {
    const child =
      process.platform === 'win32'
        ? spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', [command, ...args].map(quoteArgument).join(' ')], {
            cwd,
            stdio: 'inherit',
            windowsHide: true,
            shell: false
          })
        : spawn(command, args, {
            cwd,
            stdio: 'inherit',
            windowsHide: true,
            shell: false
          });

    child.on('exit', (code) => {
      if (code === 0) {
        resolve();
        return;
      }

      reject(new Error(`${command} ${args.join(' ')} exited with code ${code ?? 'unknown'}`));
    });

    child.on('error', reject);
  });
}

// Start from a clean output pair. A failed NSIS run used to leave a multi-GB
// .nsis.7z sidecar plus a tiny, non-installable .exe behind, which made the
// next run look successful and made release artifacts impossible to trust.
// Keep the previous output as release.prev so a failed build never destroys
// the last known-good installer.
let releaseDestination = previousReleaseDir;
if (existsSync(previousReleaseDir)) {
  const rotation = await rotatePreviousReleaseForCleanup();
  if (!rotation.rotated) {
    releaseDestination = rotation.archiveDir;
  }
}
if (existsSync(releaseDir)) {
  await rename(releaseDir, releaseDestination);
}
await rm(deployDir, { recursive: true, force: true });

const pnpmCommand = getPnpmCommand();
await run(
  pnpmCommand,
  ['--dir', repoRoot, '--filter', '@okashi/desktop', 'deploy', '--legacy', '--prod', 'apps/desktop/.deploy-app'],
  repoRoot
);

const deployPackageJson = JSON.parse(await readFile(deployPackageJsonPath, 'utf8'));
delete deployPackageJson.build;
delete deployPackageJson.devDependencies;
await writeFile(deployPackageJsonPath, `${JSON.stringify(deployPackageJson, null, 2)}\n`, 'utf8');

// pnpm deploy --legacy 的平铺副本不携带 workspace 传递依赖的 pnpm patch；
// 对 node-edge-tts 再应用同一补丁（IPv6 优先 lookup），安装版 edge 才与开发态一致。
const edgeTtsPatchPath = path.join(repoRoot, 'patches', 'node-edge-tts@1.2.12.patch');
const deployedTtsPkgJson = realpathSync(path.join(deployDir, 'node_modules', '@okashi', 'tts', 'package.json'));
const deployRequire = createRequire(deployedTtsPkgJson);
const deployedEdgeTtsDir = path.dirname(deployRequire.resolve('node-edge-tts/package.json'));
const deployedEdgeTtsSource = await readFile(path.join(deployedEdgeTtsDir, 'dist', 'edge-tts.js'), 'utf8');
if (!deployedEdgeTtsSource.includes('okashi: Edge')) {
  await run('git', ['apply', edgeTtsPatchPath], deployedEdgeTtsDir);
}

await run(pnpmCommand, ['exec', 'electron-builder', '--win', 'nsis', 'zip'], __dirname);
