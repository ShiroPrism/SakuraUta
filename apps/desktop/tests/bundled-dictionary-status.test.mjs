/**
 * 随包 IPADIC 的 API 状态与删除边界。
 * 只使用临时工作区与只读夹具，不读取开发者真实 data/。
 */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { REQUIRED_DICTIONARY_FILES, findTokenizerDictionary, getEngineBindingVersion } from '@okashi/nlp';
import {
  getDictionaryStatus,
  removeDictionary,
  restoreBundledDictionary
} from '../src/main/services/dictionaryAssets.ts';

async function writeSettings(root, tokenizerDictionary) {
  const dataDir = path.join(root, 'data');
  await mkdir(dataDir, { recursive: true });
  await writeFile(path.join(dataDir, 'settings.json'), JSON.stringify({ tokenizerDictionary }), 'utf8');
}

async function createInstalledDictionary(root, id = 'ipadic') {
  const dictionary = path.join(root, `lindera-${id}`);
  await mkdir(dictionary, { recursive: true });
  for (const file of REQUIRED_DICTIONARY_FILES) {
    await writeFile(
      path.join(dictionary, file),
      file === 'metadata.json' ? JSON.stringify({ format_version: 3 }) : 'fixture',
      'utf8'
    );
  }
  const spec = findTokenizerDictionary(id);
  const version = getEngineBindingVersion();
  assert.ok(spec?.sha256);
  await writeFile(path.join(dictionary, '.okashi-dict-pin'), `${version}:${spec.sha256}`, 'utf8');
  await writeFile(path.join(dictionary, 'NOTICE.txt'), 'fixture notice', 'utf8');
  return dictionary;
}

test('bundled IPADIC is exposed as installed/usable while user effective choice is preserved', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'okashi-bundled-status-'));
  const previousRoot = process.env.OKASHI_APP_ROOT;
  const previousBundle = process.env.OKASHI_BUNDLED_DICT_DIR;
  try {
    const workspace = path.join(root, 'workspace');
    const bundled = path.join(root, 'resources', 'dicts');
    const dictionary = await createInstalledDictionary(bundled);
    await writeSettings(workspace, { ja: 'unidic', effectiveJa: 'ipadic', zh: 'jieba', effectiveZh: 'cc-cedict' });
    process.env.OKASHI_APP_ROOT = workspace;
    process.env.OKASHI_BUNDLED_DICT_DIR = bundled;

    const status = await getDictionaryStatus();
    const ipadic = status.items.find((item) => item.id === 'ipadic');
    assert.equal(ipadic?.bundled, true);
    assert.equal(ipadic?.installed, true);
    assert.equal(ipadic?.usable, true);
    assert.equal(ipadic?.effective, true);
    assert.equal(ipadic?.selected, false, 'desired unidic 必须保留，内置 IPADIC 不覆盖用户选择');
    assert.deepEqual(status.ja, { desired: 'unidic', effective: 'ipadic', rebuildRequired: true });
    assert.equal(status.items.filter((item) => item.bundled).length, 1, '只有 IPADIC 可标记为随包词典');

    const encoded = JSON.parse(JSON.stringify(status));
    assert.equal(encoded.items.find((item) => item.id === 'ipadic').bundled, true);
    assert.equal(await readFile(path.join(dictionary, 'NOTICE.txt'), 'utf8'), 'fixture notice');
  } finally {
    if (previousRoot === undefined) delete process.env.OKASHI_APP_ROOT;
    else process.env.OKASHI_APP_ROOT = previousRoot;
    if (previousBundle === undefined) delete process.env.OKASHI_BUNDLED_DICT_DIR;
    else process.env.OKASHI_BUNDLED_DICT_DIR = previousBundle;
    await rm(root, { recursive: true, force: true });
  }
});

test('active bundled IPADIC cannot be deleted before another Japanese dictionary is applied', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'okashi-bundled-status-'));
  const previousRoot = process.env.OKASHI_APP_ROOT;
  const previousBundle = process.env.OKASHI_BUNDLED_DICT_DIR;
  try {
    const workspace = path.join(root, 'workspace');
    const bundled = path.join(root, 'resources', 'dicts');
    const dictionary = await createInstalledDictionary(bundled);
    await writeSettings(workspace, {});
    process.env.OKASHI_APP_ROOT = workspace;
    process.env.OKASHI_BUNDLED_DICT_DIR = bundled;

    const result = await removeDictionary('ipadic');
    assert.equal(result.removed, false);
    assert.match(result.reason, /请先下载并应用另一套日语词典/);
    assert.equal(await readFile(path.join(dictionary, 'NOTICE.txt'), 'utf8'), 'fixture notice');
  } finally {
    if (previousRoot === undefined) delete process.env.OKASHI_APP_ROOT;
    else process.env.OKASHI_APP_ROOT = previousRoot;
    if (previousBundle === undefined) delete process.env.OKASHI_BUNDLED_DICT_DIR;
    else process.env.OKASHI_BUNDLED_DICT_DIR = previousBundle;
    await rm(root, { recursive: true, force: true });
  }
});

test('deleting bundled IPADIC disables it, removes a workspace override, and can be restored', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'okashi-bundled-status-'));
  const previousRoot = process.env.OKASHI_APP_ROOT;
  const previousBundle = process.env.OKASHI_BUNDLED_DICT_DIR;
  try {
    const workspace = path.join(root, 'workspace');
    const workspaceDict = path.join(workspace, 'data', 'dicts');
    const bundled = path.join(root, 'resources', 'dicts');
    await writeSettings(workspace, { ja: 'unidic', effectiveJa: 'unidic' });
    await createInstalledDictionary(workspaceDict, 'unidic');
    await createInstalledDictionary(workspaceDict);
    const bundledDictionary = await createInstalledDictionary(bundled);
    process.env.OKASHI_APP_ROOT = workspace;
    process.env.OKASHI_BUNDLED_DICT_DIR = bundled;

    const result = await removeDictionary('ipadic');
    assert.equal(result.removed, true);
    await assert.rejects(readFile(path.join(workspaceDict, 'lindera-ipadic', 'metadata.json')));
    assert.equal(await readFile(path.join(bundledDictionary, 'NOTICE.txt'), 'utf8'), 'fixture notice');
    const disabledStatus = await getDictionaryStatus();
    const disabled = disabledStatus.items.find((item) => item.id === 'ipadic');
    assert.equal(disabled?.deleted, true);
    assert.equal(disabled?.installed, false);
    assert.equal(disabled?.usable, false);
    const persistedDisabled = JSON.parse(await readFile(path.join(workspace, 'data', 'settings.json'), 'utf8'));
    assert.deepEqual(persistedDisabled.tokenizerDictionary.deletedBundledIds, ['ipadic']);

    const restored = await restoreBundledDictionary('ipadic');
    assert.deepEqual(restored, { restored: true });
    const restoredStatus = await getDictionaryStatus();
    const restoredIpadic = restoredStatus.items.find((item) => item.id === 'ipadic');
    assert.equal(restoredIpadic?.deleted, false);
    assert.equal(restoredIpadic?.installed, true);
    assert.equal(restoredIpadic?.usable, true);
    const persistedRestored = JSON.parse(await readFile(path.join(workspace, 'data', 'settings.json'), 'utf8'));
    assert.deepEqual(persistedRestored.tokenizerDictionary.deletedBundledIds, []);
  } finally {
    if (previousRoot === undefined) delete process.env.OKASHI_APP_ROOT;
    else process.env.OKASHI_APP_ROOT = previousRoot;
    if (previousBundle === undefined) delete process.env.OKASHI_BUNDLED_DICT_DIR;
    else process.env.OKASHI_BUNDLED_DICT_DIR = previousBundle;
    await rm(root, { recursive: true, force: true });
  }
});
