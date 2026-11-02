/**
 * 已安装分词语种探测（`inspectInstalledLanguages`）测试。
 *
 * 判据是**目录完整性**（五个必需文件），不是 `inspectDictionary().upToDate`：
 * pin 与绑定版本不一致、或手工解压没写 pin 的目录，引擎实际能加载，
 * enrich 就不该跳过该语言。这里把这条口径和「缺文件 = 不可用」一起钉住。
 *
 * 全部用例都在临时目录里跑，不触碰仓库的 data/dicts。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inspectInstalledLanguages } from '../src/index.js';

/** 词典格式 v2（v5.3.0 起）：`dict.da` 已拆为 `dict.trie` + `dict.valsidx`。 */
const REQUIRED_FILES = ['metadata.json', 'dict.trie', 'dict.valsidx', 'dict.words', 'matrix.mtx'] as const;

function makeTempDictDir(): { root: string; dictDir: string; dispose: () => void } {
  const root = mkdtempSync(path.join(os.tmpdir(), 'okashi-dict-availability-'));
  const dictDir = path.join(root, 'dicts');
  mkdirSync(dictDir, { recursive: true });
  return {
    root,
    dictDir,
    dispose: () => rmSync(root, { recursive: true, force: true })
  };
}

/** 铺一个「文件齐备」的词典目录（可选写 pin）。 */
function seedDictionaryDir(dictDir: string, id: string, pin?: string): string {
  const dir = path.join(dictDir, `lindera-${id}`);
  mkdirSync(dir, { recursive: true });
  for (const file of REQUIRED_FILES) {
    writeFileSync(path.join(dir, file), 'placeholder', 'utf8');
  }
  if (pin !== undefined) {
    writeFileSync(path.join(dir, '.okashi-dict-pin'), pin, 'utf8');
  }
  return dir;
}

function sorted(languages: ReadonlySet<string>): string[] {
  return [...languages].sort();
}

test('inspectInstalledLanguages：空目录 → 只有 en', () => {
  const ws = makeTempDictDir();
  try {
    const available = inspectInstalledLanguages({ dictDir: ws.dictDir, jaDictKind: 'ipadic' });
    assert.deepEqual(sorted(available), ['en']);
  } finally {
    ws.dispose();
  }
});

test('inspectInstalledLanguages：词典根目录不存在 → 只有 en', () => {
  const ws = makeTempDictDir();
  try {
    const missing = path.join(ws.root, 'no-such-dir');
    const available = inspectInstalledLanguages({ dictDir: missing, jaDictKind: 'ipadic' });
    assert.deepEqual(sorted(available), ['en']);
  } finally {
    ws.dispose();
  }
});

test('inspectInstalledLanguages：ja 随 jaDictKind 走（ipadic 与 unidic 互不顶替）', () => {
  const ws = makeTempDictDir();
  try {
    seedDictionaryDir(ws.dictDir, 'unidic');

    assert.deepEqual(sorted(inspectInstalledLanguages({ dictDir: ws.dictDir, jaDictKind: 'unidic' })), ['en', 'ja']);
    assert.deepEqual(sorted(inspectInstalledLanguages({ dictDir: ws.dictDir, jaDictKind: 'ipadic' })), ['en']);
    // 同一种词典换成 NEologd 目录同样不该命中
    assert.deepEqual(sorted(inspectInstalledLanguages({ dictDir: ws.dictDir, jaDictKind: 'ipadic-neologd' })), ['en']);
  } finally {
    ws.dispose();
  }
});

test('inspectInstalledLanguages：ko / zh 走固定目录（不随 jaDictKind 变化）', () => {
  const ws = makeTempDictDir();
  try {
    seedDictionaryDir(ws.dictDir, 'ko-dic');
    seedDictionaryDir(ws.dictDir, 'cc-cedict');

    assert.deepEqual(sorted(inspectInstalledLanguages({ dictDir: ws.dictDir, jaDictKind: 'ipadic' })), [
      'en',
      'ko',
      'zh'
    ]);
    assert.deepEqual(sorted(inspectInstalledLanguages({ dictDir: ws.dictDir, jaDictKind: 'unidic' })), [
      'en',
      'ko',
      'zh'
    ]);
  } finally {
    ws.dispose();
  }
});

test('inspectInstalledLanguages：三语词典齐备 → ja/ko/zh/en 全在', () => {
  const ws = makeTempDictDir();
  try {
    seedDictionaryDir(ws.dictDir, 'ipadic');
    seedDictionaryDir(ws.dictDir, 'ko-dic');
    seedDictionaryDir(ws.dictDir, 'cc-cedict');

    const available = inspectInstalledLanguages({ dictDir: ws.dictDir, jaDictKind: 'ipadic' });
    assert.deepEqual(sorted(available), ['en', 'ja', 'ko', 'zh']);
  } finally {
    ws.dispose();
  }
});

test('inspectInstalledLanguages：缺任一必需文件 → 该语言不可用（其余语言不受影响）', () => {
  const ws = makeTempDictDir();
  try {
    const koDir = seedDictionaryDir(ws.dictDir, 'ko-dic');
    seedDictionaryDir(ws.dictDir, 'ipadic');
    rmSync(path.join(koDir, 'dict.words'), { force: true });

    assert.deepEqual(sorted(inspectInstalledLanguages({ dictDir: ws.dictDir, jaDictKind: 'ipadic' })), ['en', 'ja']);
  } finally {
    ws.dispose();
  }
});

test('inspectInstalledLanguages：目录齐备但 pin 陈旧 / 缺 pin → 仍算可用（不拿 upToDate 当判据）', () => {
  const ws = makeTempDictDir();
  try {
    seedDictionaryDir(ws.dictDir, 'ipadic', '5.0.1:old-but-loadable');
    seedDictionaryDir(ws.dictDir, 'ko-dic'); // 手工解压：没有 pin 文件

    const available = inspectInstalledLanguages({ dictDir: ws.dictDir, jaDictKind: 'ipadic' });
    assert.deepEqual(sorted(available), ['en', 'ja', 'ko']);
  } finally {
    ws.dispose();
  }
});
