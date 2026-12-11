import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const pnpm = process.env.npm_execpath;
if (!pnpm) {
  console.error('Run the first-launch Settings preview with pnpm dev:desktop:setup.');
  process.exit(1);
}

const root = fileURLToPath(new URL('../', import.meta.url));
const previewProfile = path.join(root, 'data', '.first-launch-preview');
const bundledDictDir = path.join(root, 'apps', 'desktop', 'build', 'bundled-dicts');
const env = {
  ...process.env,
  OKASHI_TEST_USER_DATA_DIR: path.join(previewProfile, 'user-data'),
  OKASHI_APP_ROOT: path.join(previewProfile, 'workspace'),
  OKASHI_ASSETS_DIR: process.env.OKASHI_ASSETS_DIR || path.join(root, 'assets'),
  OKASHI_DEV_FIRST_LAUNCH: '1',
  OKASHI_DEBUG_PORT: process.env.OKASHI_SETUP_DEBUG_PORT || '9223'
};

// Environment overrides can otherwise point the isolated preview at the daily library.
for (const name of [
  'OKASHI_AUDIO_DIR',
  'OKASHI_LYRICS_DIR',
  'OKASHI_VIDEO_DIR',
  'OKASHI_SUBTITLE_DIR',
  'OKASHI_DB_PATH',
  'OKASHI_DICTIONARY_DB_PATH',
  'OKASHI_DICT_DIR'
]) {
  delete env[name];
}

const usesNode = /\.[cm]?js$/i.test(pnpm);
const command = usesNode ? process.execPath : pnpm;
const prepareArgs = usesNode ? [pnpm, 'run', 'prepare:bundled-ipadic'] : ['run', 'prepare:bundled-ipadic'];
const prepareEnv = { ...env };
delete prepareEnv.OKASHI_BUNDLED_DICT_DIR;
const prepared = spawnSync(command, prepareArgs, {
  cwd: root,
  env: prepareEnv,
  stdio: 'inherit',
  windowsHide: true
});
if (prepared.error) {
  console.error(prepared.error.message);
  process.exit(1);
}
if (prepared.status !== 0) {
  process.exit(prepared.status ?? 1);
}

// 同一只读目录同时供查询侧 worker、索引侧 worker 与后台 enrich 使用。
// 预览不把它复制到隔离工作区；用户下载仍落在 previewProfile/workspace/data/dicts。
env.OKASHI_BUNDLED_DICT_DIR = bundledDictDir;

const args = usesNode ? [pnpm, 'run', 'dev:desktop'] : ['run', 'dev:desktop'];
const child = spawn(command, args, { cwd: root, env, stdio: 'inherit' });
child.on('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on('exit', (code, signal) => {
  process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 1);
});
