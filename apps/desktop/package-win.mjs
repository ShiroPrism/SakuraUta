import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const deployDir = path.join(__dirname, '.deploy-app');
const releaseDir = path.join(__dirname, 'release');
const previousReleaseDir = path.join(__dirname, 'release.prev');
const deployPackageJsonPath = path.join(deployDir, 'package.json');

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
await rm(previousReleaseDir, { recursive: true, force: true });
if (existsSync(releaseDir)) {
  await rename(releaseDir, previousReleaseDir);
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

await run(pnpmCommand, ['exec', 'electron-builder', '--win', 'nsis'], __dirname);
