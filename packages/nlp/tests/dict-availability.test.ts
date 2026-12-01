/**
 * 已安装分词语种探测（`inspectInstalledLanguages`）测试。
 *
 * 判据是**目录完整性**（五个必需文件），不是 `inspectDictionary().upToDate`：
 * pin 与绑定版本不一致、或手工解压没写 pin 的目录，引擎实际能加载，
 * enrich 就不该跳过该语言。这里把这条口径和「缺文件 = 不可用」一起钉住。
 *
 * ja 随 `jaDictKind`、zh 随 `zhDictKind`、ko 固定 `ko-dic`；三者互不顶替。
 * 全部用例都在临时目录里跑，不触碰仓库的 data/dicts。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inspectInstalledLanguages } from '../src/index.js';

/** 词典格式 v3（lindera v7.0.0 起）。 */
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

/** 铺一个「文件齐备」的 v3 词典目录（可选写 pin）。 */
function seedDictionaryDir(dictDir: string, id: string, pin?: string): string {
  const dir = path.join(dictDir, `lindera-${id}`);
  mkdirSync(dir, { recursive: true });
  for (const file of REQUIRED_FILES) {
    const content = file === 'metadata.json' ? JSON.stringify({ format_version: 3 }) : 'placeholder';
    writeFileSync(path.join(dir, file), content, 'utf8');
  }
  if (pin !== undefined) {
    writeFileSync(path.join(dir, '.okashi-dict-pin'), pin, 'utf8');
  }
  return dir;
}

function sorted(languages: ReadonlySet<string>): string[] {
  return [...languages].sort();
}

function inspect(dictDir: string, jaDictKind = 'ipadic', zhDictKind = 'cc-cedict'): ReadonlySet<string> {
  return inspectInstalledLanguages({ dictDir, jaDictKind, zhDictKind });
}

test('inspectInstalledLanguages：空目录 → 只有 en', () => {
  const ws = makeTempDictDir();
  try {
    assert.deepEqual(sorted(inspect(ws.dictDir)), ['en']);
  } finally {
    ws.dispose();
  }
});

test('inspectInstalledLanguages：词典根目录不存在 → 只有 en', () => {
  const ws = makeTempDictDir();
  try {
    assert.deepEqual(sorted(inspect(path.join(ws.root, 'no-such-dir'))), ['en']);
  } finally {
    ws.dispose();
  }
});

test('inspectInstalledLanguages：ja 随 jaDictKind 走（ipadic 与 unidic 互不顶替）', () => {
  const ws = makeTempDictDir();
  try {
    seedDictionaryDir(ws.dictDir, 'unidic');

    assert.deepEqual(sorted(inspect(ws.dictDir, 'unidic')), ['en', 'ja']);
    assert.deepEqual(sorted(inspect(ws.dictDir, 'ipadic')), ['en']);
    assert.deepEqual(sorted(inspect(ws.dictDir, 'ipadic-neologd')), ['en']);
  } finally {
    ws.dispose();
  }
});

test('inspectInstalledLanguages：ko 固定 ko-dic，zh 随 zhDictKind 走（cc-cedict / jieba 互不顶替）', () => {
  const ws = makeTempDictDir();
  try {
    seedDictionaryDir(ws.dictDir, 'ko-dic');
    seedDictionaryDir(ws.dictDir, 'cc-cedict');

    assert.deepEqual(sorted(inspect(ws.dictDir, 'ipadic', 'cc-cedict')), ['en', 'ko', 'zh']);
    // jieba 未安装：即使语言集合里没有 zh，也不能认为 cc-cedict 顶替 jieba
    assert.deepEqual(sorted(inspect(ws.dictDir, 'ipadic', 'jieba')), ['en', 'ko']);

    seedDictionaryDir(ws.dictDir, 'jieba');
    assert.deepEqual(sorted(inspect(ws.dictDir, 'ipadic', 'jieba')), ['en', 'ko', 'zh']);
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

    assert.deepEqual(sorted(inspect(ws.dictDir)), ['en', 'ja', 'ko', 'zh']);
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

    assert.deepEqual(sorted(inspect(ws.dictDir)), ['en', 'ja']);
  } finally {
    ws.dispose();
  }
});

test('inspectInstalledLanguages：目录齐备但 pin 陈旧 / 缺 pin → 仍算可用（不拿 upToDate 当判据）', () => {
  const ws = makeTempDictDir();
  try {
    seedDictionaryDir(ws.dictDir, 'ipadic', '5.0.1:old-but-loadable');
    seedDictionaryDir(ws.dictDir, 'ko-dic');

    assert.deepEqual(sorted(inspect(ws.dictDir)), ['en', 'ja', 'ko']);
  } finally {
    ws.dispose();
  }
});
