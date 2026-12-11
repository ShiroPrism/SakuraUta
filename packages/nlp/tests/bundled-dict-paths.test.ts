import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  REQUIRED_DICTIONARY_FILES,
  installDictionary,
  inspectInstalledLanguages,
  isPathInsideDirectory,
  resolveDictionaryDirectory
} from '../src/index.js';

async function createUsableDictionary(root: string, id: string): Promise<string> {
  const directory = path.join(root, `lindera-${id}`);
  await mkdir(directory, { recursive: true });
  await Promise.all(
    REQUIRED_DICTIONARY_FILES.map((file) =>
      writeFile(
        path.join(directory, file),
        file === 'metadata.json' ? JSON.stringify({ format_version: 3 }) : 'fixture',
        'utf8'
      )
    )
  );
  return directory;
}

test('workspace dictionary wins over bundled IPADIC without copying', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'okashi-bundled-dict-'));
  try {
    const workspace = path.join(root, 'workspace');
    const bundled = path.join(root, 'bundled');
    const workspaceDir = await createUsableDictionary(workspace, 'ipadic');
    const bundledDir = await createUsableDictionary(bundled, 'ipadic');

    const resolved = resolveDictionaryDirectory({ dictDir: workspace, bundledDictDir: bundled, id: 'ipadic' });
    assert.deepEqual(resolved, { directory: workspaceDir, source: 'workspace' });
    assert.notEqual(resolved.directory, bundledDir);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('bundled root is only considered for IPADIC and is a real read-only path', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'okashi-bundled-dict-'));
  try {
    const workspace = path.join(root, 'workspace');
    const bundled = path.join(root, 'bundled');
    const bundledIpadic = await createUsableDictionary(bundled, 'ipadic');
    const malformedUnidic = await createUsableDictionary(bundled, 'unidic');

    assert.deepEqual(resolveDictionaryDirectory({ dictDir: workspace, bundledDictDir: bundled, id: 'ipadic' }), {
      directory: bundledIpadic,
      source: 'bundled'
    });
    assert.equal(
      resolveDictionaryDirectory({ dictDir: workspace, bundledDictDir: bundled, id: 'unidic' }),
      null,
      '随包目录即使混入其他 lindera-*，也只能解析 IPADIC'
    );
    assert.equal(isPathInsideDirectory(malformedUnidic, bundled), true);
    assert.equal(
      resolveDictionaryDirectory({ dictDir: bundled, bundledDictDir: bundled, id: 'unidic' }),
      null,
      'OKASHI_DICT_DIR 指向只读根时，也不能借工作区分支读取额外的 UniDic'
    );
    assert.deepEqual(resolveDictionaryDirectory({ dictDir: bundled, bundledDictDir: bundled, id: 'ipadic' }), {
      directory: bundledIpadic,
      source: 'bundled'
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('language availability sees bundled IPADIC but not another bundled language', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'okashi-bundled-dict-'));
  try {
    const workspace = path.join(root, 'workspace');
    const bundled = path.join(root, 'bundled');
    await createUsableDictionary(bundled, 'ipadic');
    await createUsableDictionary(bundled, 'cc-cedict');

    const available = inspectInstalledLanguages({
      dictDir: workspace,
      bundledDictDir: bundled,
      jaDictKind: 'ipadic',
      zhDictKind: 'cc-cedict'
    });
    assert.equal(available.has('ja'), true);
    assert.equal(available.has('zh'), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('installer refuses to write inside the bundled dictionary root', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'okashi-bundled-dict-'));
  const previous = process.env.OKASHI_BUNDLED_DICT_DIR;
  try {
    process.env.OKASHI_BUNDLED_DICT_DIR = path.join(root, 'resources', 'dicts');
    await assert.rejects(
      installDictionary({
        id: 'ipadic',
        version: '7.2.0',
        dictDir: process.env.OKASHI_BUNDLED_DICT_DIR,
        cacheDir: path.join(root, 'cache')
      }),
      /不能写入随包只读目录/
    );
  } finally {
    if (previous === undefined) {
      delete process.env.OKASHI_BUNDLED_DICT_DIR;
    } else {
      process.env.OKASHI_BUNDLED_DICT_DIR = previous;
    }
    await rm(root, { recursive: true, force: true });
  }
});
