/**
 * 词典安装器（ADR-0020）测试。
 *
 * 重点是**失败路径**：下载/校验/解压任一环节出错时，
 *   1. 半成品 zip 与 stage 目录必须被清理（否则下次会被误判为"缓存命中"）；
 *   2. **既有可用词典目录不得被破坏**——用户点了一次失败的下载，
 *      不该把正在用的词典弄坏。
 *
 * 全部用例都在临时目录里跑，不触碰仓库的 data/dicts。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installDictionary, inspectDictionary, dictionaryAssetName } from '../src/index.js';

/** 与 catalog 里 ipadic 的 pin 保持一致，用于构造"命中/不命中"两种情形。 */
const IPADIC_VERSION = '7.2.0';
const IPADIC_SHA = '0c022e2bfcf9c406ac0a8e0f3e6fdf00ebf57c24c6c571e868b99df484f39e71';

/** 词典格式 v3（lindera v7.0.0 起）。 */
const REQUIRED_FILES = ['metadata.json', 'dict.trie', 'dict.valsidx', 'dict.words', 'matrix.mtx'] as const;

function makeTempWorkspace(): { root: string; dictDir: string; cacheDir: string; dispose: () => void } {
  const root = mkdtempSync(path.join(os.tmpdir(), 'okashi-dict-install-'));
  const dictDir = path.join(root, 'dicts');
  const cacheDir = path.join(root, 'cache');
  mkdirSync(dictDir, { recursive: true });
  mkdirSync(cacheDir, { recursive: true });
  return {
    root,
    dictDir,
    cacheDir,
    dispose: () => rmSync(root, { recursive: true, force: true })
  };
}

/** 铺一个"看起来已正确安装"的 v3 词典目录（含必需文件与 pin）。 */
function seedInstalledDictionary(dictDir: string, id: string, pin: string, formatVersion = 3): string {
  const dir = path.join(dictDir, `lindera-${id}`);
  mkdirSync(dir, { recursive: true });
  for (const file of REQUIRED_FILES) {
    const content = file === 'metadata.json' ? JSON.stringify({ format_version: formatVersion }) : 'placeholder';
    writeFileSync(path.join(dir, file), content, 'utf8');
  }
  writeFileSync(path.join(dir, '.okashi-dict-pin'), pin, 'utf8');
  return dir;
}

test('inspectDictionary：空目录 → 未安装、无需跳过', async () => {
  const ws = makeTempWorkspace();
  try {
    const state = await inspectDictionary({ id: 'ipadic', version: IPADIC_VERSION, dictDir: ws.dictDir });
    assert.equal(state.installed, false);
    assert.equal(state.upToDate, false);
    assert.equal(state.installedVersion, undefined);
  } finally {
    ws.dispose();
  }
});

test('inspectDictionary：目录完整且 pin 命中 → upToDate（可跳过下载）', async () => {
  const ws = makeTempWorkspace();
  try {
    seedInstalledDictionary(ws.dictDir, 'ipadic', `${IPADIC_VERSION}:${IPADIC_SHA}`);
    const state = await inspectDictionary({ id: 'ipadic', version: IPADIC_VERSION, dictDir: ws.dictDir });
    assert.equal(state.installed, true);
    assert.equal(state.upToDate, true);
    assert.equal(state.installedVersion, IPADIC_VERSION);
  } finally {
    ws.dispose();
  }
});

test('inspectDictionary：目录完整但缺 pin → 不算就绪（来源不可确认）', async () => {
  const ws = makeTempWorkspace();
  try {
    const dir = seedInstalledDictionary(ws.dictDir, 'ipadic', '');
    rmSync(path.join(dir, '.okashi-dict-pin'), { force: true });
    const state = await inspectDictionary({ id: 'ipadic', version: IPADIC_VERSION, dictDir: ws.dictDir });
    assert.equal(state.installed, true, '文件齐备应算 installed');
    assert.equal(state.upToDate, false, '但缺 pin 不应被当作可跳过');
  } finally {
    ws.dispose();
  }
});

test('inspectDictionary：目录缺必需文件 → 视为未安装', async () => {
  const ws = makeTempWorkspace();
  try {
    seedInstalledDictionary(ws.dictDir, 'ipadic', `${IPADIC_VERSION}:${IPADIC_SHA}`);
    rmSync(path.join(ws.dictDir, 'lindera-ipadic', 'dict.words'), { force: true });
    const state = await inspectDictionary({ id: 'ipadic', version: IPADIC_VERSION, dictDir: ws.dictDir });
    assert.equal(state.installed, false);
    assert.equal(state.upToDate, false);
  } finally {
    ws.dispose();
  }
});

test('inspectDictionary：v2 旧格式词典目录 → 视为未安装', async () => {
  const ws = makeTempWorkspace();
  try {
    seedInstalledDictionary(ws.dictDir, 'ipadic', `${IPADIC_VERSION}:${IPADIC_SHA}`, 2);
    const state = await inspectDictionary({ id: 'ipadic', version: IPADIC_VERSION, dictDir: ws.dictDir });
    assert.equal(state.installed, false);
    assert.equal(state.upToDate, false);
  } finally {
    ws.dispose();
  }
});

test('installDictionary：缓存 zip 的 sha256 不匹配 → 拒绝安装、删除坏 zip、既有词典不受损', async () => {
  const ws = makeTempWorkspace();
  try {
    const existingDir = seedInstalledDictionary(ws.dictDir, 'ipadic', '5.0.1:old-but-working');
    // 放一个内容错误的"缓存 zip"
    const bogusZip = path.join(ws.cacheDir, dictionaryAssetName('ipadic', IPADIC_VERSION));
    writeFileSync(bogusZip, 'not a real zip', 'utf8');

    await assert.rejects(
      () => installDictionary({ id: 'ipadic', version: IPADIC_VERSION, dictDir: ws.dictDir, cacheDir: ws.cacheDir }),
      /校验失败/
    );

    // 坏 zip 必须被删除，否则下次会被当成缓存命中
    assert.equal(existsSync(bogusZip), false, '坏 zip 应被删除');
    // 既有词典必须原样在，且仍能通过完整性检查
    assert.equal(existsSync(path.join(existingDir, 'dict.words')), true, '既有词典不应被破坏');
    assert.equal(existsSync(path.join(existingDir, '.okashi-dict-pin')), true, '既有 pin 不应被删除');
    // 不留 stage 残留
    assert.equal(
      readdirSync(ws.dictDir).some((name) => name.startsWith('.stage-')),
      false
    );
  } finally {
    ws.dispose();
  }
});

test('installDictionary：下载不可用（HTTP 失败）→ 报错且不留 .part 残留', async () => {
  const ws = makeTempWorkspace();
  try {
    // sudachidict 在 v5.0.1 没有官方资产 —— 正好用来触发真实的 HTTP 失败路径。
    await assert.rejects(() =>
      installDictionary({
        id: 'sudachidict',
        version: '5.0.1',
        dictDir: ws.dictDir,
        cacheDir: ws.cacheDir
      })
    );
    const leftovers = readdirSync(ws.cacheDir).filter((name) => name.endsWith('.part'));
    assert.deepEqual(leftovers, [], `不应留下半成品 zip，实际：${leftovers.join(', ')}`);
    assert.equal(
      readdirSync(ws.dictDir).some((name) => name.startsWith('.stage-')),
      false
    );
  } finally {
    ws.dispose();
  }
});

test('installDictionary：未知词典 id 直接报错', async () => {
  const ws = makeTempWorkspace();
  try {
    await assert.rejects(
      () => installDictionary({ id: 'klingon', version: '5.0.1', dictDir: ws.dictDir, cacheDir: ws.cacheDir }),
      /未知的分词词典/
    );
  } finally {
    ws.dispose();
  }
});

test('installDictionary：pin 命中时幂等跳过（不重新下载、不改目录 mtime 语义）', async () => {
  const ws = makeTempWorkspace();
  try {
    seedInstalledDictionary(ws.dictDir, 'ipadic', `${IPADIC_VERSION}:${IPADIC_SHA}`);
    const result = await installDictionary({
      id: 'ipadic',
      version: IPADIC_VERSION,
      dictDir: ws.dictDir,
      cacheDir: ws.cacheDir
    });
    assert.equal(result.installed, false, '应幂等跳过');
    // 跳过时不应把 zip 下载进 cache
    assert.deepEqual(readdirSync(ws.cacheDir), []);
  } finally {
    ws.dispose();
  }
});

test('installDictionary：进度回调会报告 checking，并在跳过时以 done 收尾', async () => {
  const ws = makeTempWorkspace();
  try {
    seedInstalledDictionary(ws.dictDir, 'ipadic', `${IPADIC_VERSION}:${IPADIC_SHA}`);
    const phases: string[] = [];
    await installDictionary({
      id: 'ipadic',
      version: IPADIC_VERSION,
      dictDir: ws.dictDir,
      cacheDir: ws.cacheDir,
      onProgress: (progress) => phases.push(progress.phase)
    });
    assert.equal(phases[0], 'checking');
    assert.equal(phases.at(-1), 'done');
  } finally {
    ws.dispose();
  }
});

test('installDictionary：优先通过自定义 fetchImpl 下载并校验 HTTP 状态', async () => {
  const ws = makeTempWorkspace();
  const requestedUrls: string[] = [];
  const stubFetch: typeof fetch = async (input) => {
    requestedUrls.push(String(input));
    return new Response('not found', { status: 404, statusText: 'Not Found' });
  };
  try {
    await assert.rejects(
      () =>
        installDictionary({
          id: 'ipadic',
          version: IPADIC_VERSION,
          dictDir: ws.dictDir,
          cacheDir: ws.cacheDir,
          fetchImpl: stubFetch
        }),
      /HTTP 404/
    );
    assert.equal(requestedUrls.length, 1);
    assert.match(requestedUrls[0], /lindera-ipadic-.*\.zip$/);
    assert.deepEqual(readdirSync(ws.cacheDir), []);
  } finally {
    ws.dispose();
  }
});
