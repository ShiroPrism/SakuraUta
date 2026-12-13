import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  completeFirstLaunch,
  initializeFirstLaunchState,
  loadSettingsJson,
  patchSettingsJson,
  resolveUiSettings,
  readUiSettings,
  shouldForceFirstLaunchPreview,
  shouldOpenSettingsOnFirstLaunch
} from '../src/main/services/workspaceConfig.ts';

async function withTempWorkspace(run) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'okashi-first-launch-'));
  const previousAppRoot = process.env.OKASHI_APP_ROOT;
  const previousPreview = process.env.OKASHI_DEV_FIRST_LAUNCH;
  process.env.OKASHI_APP_ROOT = root;
  delete process.env.OKASHI_DEV_FIRST_LAUNCH;
  try {
    await run(root);
  } finally {
    if (previousAppRoot === undefined) {
      delete process.env.OKASHI_APP_ROOT;
    } else {
      process.env.OKASHI_APP_ROOT = previousAppRoot;
    }
    if (previousPreview === undefined) {
      delete process.env.OKASHI_DEV_FIRST_LAUNCH;
    } else {
      process.env.OKASHI_DEV_FIRST_LAUNCH = previousPreview;
    }
    await rm(root, { recursive: true, force: true });
  }
}

test('首次启动：全新工作区写入待路由标记，途中重启继续，完成后不再进入设置', async () => {
  await withTempWorkspace(async (root) => {
    await initializeFirstLaunchState('zh-CN');
    assert.deepEqual(await loadSettingsJson(root), { locale: 'zh-CN', firstLaunch: { completed: false } });
    assert.equal(await shouldOpenSettingsOnFirstLaunch(), true);
    assert.equal((await readUiSettings()).locale, 'zh-CN');

    await patchSettingsJson(root, { locale: 'zh-CN' });
    assert.equal(await shouldOpenSettingsOnFirstLaunch(), true);

    await initializeFirstLaunchState();
    assert.equal(await shouldOpenSettingsOnFirstLaunch(), true);

    await completeFirstLaunch();
    assert.equal(await shouldOpenSettingsOnFirstLaunch(), false);

    await initializeFirstLaunchState();
    assert.equal(await shouldOpenSettingsOnFirstLaunch(), false);
    assert.deepEqual(await loadSettingsJson(root), {
      locale: 'zh-CN',
      firstLaunch: { completed: true }
    });
  });
});

test('首次启动：系统语言映射支持简中、繁中、英语、日语与不支持语言回退，已保存语言优先', async () => {
  const cases = [
    { osLocale: 'zh-CN', expected: 'zh-CN' },
    { osLocale: 'zh-Hant-HK', expected: 'zh-TW' },
    { osLocale: 'en-US', expected: 'en' },
    { osLocale: 'ja-JP', expected: 'ja' },
    { osLocale: 'ko-KR', expected: 'en' }
  ];

  for (const { osLocale, expected } of cases) {
    await withTempWorkspace(async (root) => {
      await initializeFirstLaunchState(osLocale);
      assert.deepEqual(await loadSettingsJson(root), {
        locale: expected,
        firstLaunch: { completed: false }
      });
      assert.equal(resolveUiSettings(null, osLocale).locale, expected);
      assert.equal(resolveUiSettings({ locale: 'unsupported' }, osLocale).locale, expected);
    });
  }

  assert.equal(resolveUiSettings({ locale: 'zh-TW' }, 'en-US').locale, 'zh-TW');
  assert.equal(resolveUiSettings({ locale: 'en' }, 'zh-Hans').locale, 'en');
  assert.equal(resolveUiSettings({ locale: 'ja' }, 'en-US').locale, 'ja');
});

test('首次启动：已有 settings.json 但无标记字段按正常重启处理，且启动不迁移改写', async () => {
  await withTempWorkspace(async (root) => {
    await mkdir(path.join(root, 'data'), { recursive: true });
    const legacy = { locale: 'zh-TW', audioDirs: ['D:/legacy-library'] };
    await writeFile(path.join(root, 'data', 'settings.json'), JSON.stringify(legacy, null, 2), 'utf8');

    await initializeFirstLaunchState();
    assert.equal(await shouldOpenSettingsOnFirstLaunch(), false);
    assert.deepEqual(await loadSettingsJson(root), legacy);
  });
});

test('首次启动完成标记沿用 settings 串行写队列，不与并发 patch 互相覆盖', async () => {
  await withTempWorkspace(async (root) => {
    await initializeFirstLaunchState();
    await Promise.all([
      completeFirstLaunch(),
      patchSettingsJson(root, { locale: 'zh-TW' }),
      patchSettingsJson(root, { subtitleDirs: ['D:/subtitles'] }),
      patchSettingsJson(root, { showOnlinePlaylists: true })
    ]);

    assert.equal(await shouldOpenSettingsOnFirstLaunch(), false);
    assert.deepEqual(await loadSettingsJson(root), {
      firstLaunch: { completed: true },
      locale: 'zh-TW',
      subtitleDirs: ['D:/subtitles'],
      showOnlinePlaylists: true
    });

    await completeFirstLaunch();
    assert.equal(await shouldOpenSettingsOnFirstLaunch(), false);
  });
});

test('首次启动标记写入失败只记录错误，不阻止调用方继续打开设置页', async () => {
  const parent = await mkdtemp(path.join(os.tmpdir(), 'okashi-first-launch-failure-'));
  const notDirectory = path.join(parent, 'workspace');
  await writeFile(notDirectory, 'not a directory', 'utf8');
  const previousAppRoot = process.env.OKASHI_APP_ROOT;
  const previousError = console.error;
  process.env.OKASHI_APP_ROOT = notDirectory;
  console.error = () => {};
  try {
    await assert.doesNotReject(() => completeFirstLaunch());
  } finally {
    console.error = previousError;
    if (previousAppRoot === undefined) {
      delete process.env.OKASHI_APP_ROOT;
    } else {
      process.env.OKASHI_APP_ROOT = previousAppRoot;
    }
    await rm(parent, { recursive: true, force: true });
  }
});

test('OKASHI_DEV_FIRST_LAUNCH=1 只在未打包进程强制本次启动直接进入设置', async () => {
  assert.equal(shouldForceFirstLaunchPreview({ OKASHI_DEV_FIRST_LAUNCH: '1' }, false), true);
  assert.equal(shouldForceFirstLaunchPreview({ OKASHI_DEV_FIRST_LAUNCH: '1' }, true), false);
  assert.equal(shouldForceFirstLaunchPreview({ OKASHI_DEV_FIRST_LAUNCH: '0' }, false), false);
  assert.equal(shouldForceFirstLaunchPreview({}, false), false);

  await withTempWorkspace(async () => {
    await initializeFirstLaunchState();
    await completeFirstLaunch();
    assert.equal(await shouldOpenSettingsOnFirstLaunch(), false);
    assert.equal(
      await shouldOpenSettingsOnFirstLaunch({
        env: { OKASHI_DEV_FIRST_LAUNCH: '1' },
        isPackaged: false
      }),
      true
    );
  });
});
