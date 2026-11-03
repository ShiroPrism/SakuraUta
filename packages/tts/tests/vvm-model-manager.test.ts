/**
 * VvmModelManager 单测：GitHub API / 下载全部 fake fetch，文件操作用临时目录。
 *
 * 覆盖：清单解析（digest 提取、非 .vvm 资产过滤）、**core 版本 → release tag
 * 选型**（含 404 回落 latest 与 manifestSource 标记）、三态比对矩阵
 * （installed / missing / unknown_local —— **本地已存在一律 installed，只补缺
 * 不覆盖**）、下载安装全流程
 * （进度相位、sha256 校验、暂存 → 复制）、digest 不匹配拒绝（引擎目录零污染）、
 * 本地导入、restartEngine 的 spawn 身份分支、**重启后 /speakers 健康检查 +
 * quarantine 自动回滚**（rolled_back / engine_broken）。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  TtsError,
  VvmModelManager,
  VoicevoxEngineClient,
  VoicevoxEngineManager,
  compareModels,
  pickCoreVersion,
  type FetchLike,
  type SpawnLike,
  type VvmManifest,
  type VvmReleaseAsset
} from '../src/index.js';

function makeTempDir(): { dir: string; dispose: () => void } {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-vvm-'));
  return { dir, dispose: () => rmSync(dir, { recursive: true, force: true }) };
}

function sha256(content: Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

const MODEL_A = Buffer.from('fake-vvm-model-a');
const MODEL_A_SHA = sha256(MODEL_A);
const MODEL_A_NEW = Buffer.from('fake-vvm-model-a-v2');
const MODEL_A_NEW_SHA = sha256(MODEL_A_NEW);

function releaseBody(): string {
  return JSON.stringify({
    tag_name: '0.17.0',
    assets: [
      {
        name: '0.vvm',
        browser_download_url: 'https://github.com/VOICEVOX/voicevox_vvm/releases/download/0.17.0/0.vvm',
        size: MODEL_A_NEW.length,
        digest: `sha256:${MODEL_A_NEW_SHA}`
      },
      {
        name: 'n0.vvm',
        browser_download_url: 'https://example.test/n0.vvm',
        size: 100,
        digest: 'sha256:' + '0'.repeat(64)
      },
      {
        name: 'README.md',
        browser_download_url: 'https://example.test/README.md',
        size: 10,
        digest: null
      }
    ]
  });
}

function manifestFetch(): FetchLike {
  return async (input) => {
    const url = String(input);
    if (url.includes('/releases/latest')) {
      return new Response(releaseBody(), { status: 200 });
    }
    throw new Error(`unexpected url: ${url}`);
  };
}

// ── 清单解析 ────────────────────────────────────────────────────────────

test('fetchManifest：解析 tag 与 .vvm 资产，digest 提取 sha256，非 .vvm 资产被过滤', async () => {
  const manager = new VvmModelManager({ fetch: manifestFetch() });
  const manifest = await manager.fetchManifest();
  assert.equal(manifest.tag, '0.17.0');
  assert.equal(manifest.assets.length, 2, 'README.md 不进清单');
  assert.equal(manifest.assets[0].name, '0.vvm');
  assert.equal(manifest.assets[0].sha256, MODEL_A_NEW_SHA);
  assert.equal(manifest.assets[0].size, MODEL_A_NEW.length);
  assert.equal(manifest.manifestSource, 'latest-fallback', '未提供 core 版本时只能取 latest 并如实标记');
  assert.equal(manifest.engineCoreVersion, null);
});

test('fetchManifest：HTTP 非 2xx → engine_error；非法 JSON → bad_response', async () => {
  const failing = new VvmModelManager({ fetch: async () => new Response('nope', { status: 403 }) });
  await assert.rejects(
    () => failing.fetchManifest(),
    (error: unknown) => error instanceof TtsError && error.kind === 'engine_error'
  );
  const bogus = new VvmModelManager({ fetch: async () => new Response('{oops', { status: 200 }) });
  await assert.rejects(
    () => bogus.fetchManifest(),
    (error: unknown) => error instanceof TtsError && error.kind === 'bad_response'
  );
});

// ── core 版本 → release tag 选型（根因修复：latest 会给出错配模型）──────────

/** 记录请求过的 URL；`tags/<v>` 按表命中，其余走 latest。 */
function taggedReleaseFetch(tagBodies: Record<string, string>): { fetch: FetchLike; urls: string[] } {
  const urls: string[] = [];
  const fetch: FetchLike = async (input) => {
    const url = String(input);
    urls.push(url);
    const tagMatch = /\/releases\/tags\/(.+)$/.exec(url);
    if (tagMatch) {
      const body = tagBodies[decodeURIComponent(tagMatch[1])];
      return body === undefined ? new Response('Not Found', { status: 404 }) : new Response(body, { status: 200 });
    }
    if (url.includes('/releases/latest')) {
      return new Response(releaseBody(), { status: 200 });
    }
    throw new Error(`unexpected url: ${url}`);
  };
  return { fetch, urls };
}

function coreReleaseBody(tag: string, names: string[]): string {
  return JSON.stringify({
    tag_name: tag,
    assets: names.map((name) => ({
      name,
      browser_download_url: `https://example.test/${tag}/${name}`,
      size: 10,
      digest: null
    }))
  });
}

test('pickCoreVersion：取语义化最高值（不是字典序、不依赖数组顺序）；空/无效 → null', () => {
  assert.equal(pickCoreVersion(['0.16.0']), '0.16.0');
  assert.equal(pickCoreVersion(['0.9.0', '0.16.0']), '0.16.0', '字典序会把 0.9.0 排后面');
  assert.equal(pickCoreVersion(['0.16.2', '0.15.4', '0.16.10']), '0.16.10');
  assert.equal(pickCoreVersion([]), null);
  assert.equal(pickCoreVersion(null), null);
  assert.equal(pickCoreVersion(undefined), null);
  assert.equal(pickCoreVersion(['', '  ']), null);
});

test('fetchManifest：提供 core 版本 → 取 releases/tags/<core>，manifestSource=core-matched', async () => {
  const { fetch, urls } = taggedReleaseFetch({
    '0.16.0': coreReleaseBody('0.16.0', ['0.vvm', '1.vvm'])
  });
  const manager = new VvmModelManager({ fetch });
  const manifest = await manager.fetchManifest({ coreVersions: ['0.16.0'] });
  assert.equal(manifest.tag, '0.16.0');
  assert.equal(manifest.manifestSource, 'core-matched');
  assert.equal(manifest.engineCoreVersion, '0.16.0');
  assert.deepEqual(
    manifest.assets.map((asset) => asset.name),
    ['0.vvm', '1.vvm']
  );
  assert.equal(urls.length, 1, '不得顺带请求 latest');
  assert.ok(urls[0].endsWith('/releases/tags/0.16.0'));
});

test('fetchManifest：多 core 值 → 用最高值选 tag', async () => {
  const { fetch, urls } = taggedReleaseFetch({
    '0.16.0': coreReleaseBody('0.16.0', ['0.vvm'])
  });
  const manager = new VvmModelManager({ fetch });
  const manifest = await manager.fetchManifest({ coreVersions: ['0.15.0', '0.16.0'] });
  assert.equal(manifest.tag, '0.16.0');
  assert.equal(manifest.manifestSource, 'core-matched');
  assert.equal(manifest.engineCoreVersion, '0.16.0');
  assert.ok(urls[0].endsWith('/releases/tags/0.16.0'));
});

test('fetchManifest：core tag 404 → 回落 latest，manifestSource=latest-fallback 且保留 core 版本', async () => {
  // 实测背景：core 0.16.0 装机时 latest=0.16.4 含 n0.vvm（需 core ≥0.16.2），
  // 装上即打挂 /speakers —— 所以 core tag 命中时 n0.vvm 根本不该出现在清单里。
  const { fetch, urls } = taggedReleaseFetch({});
  const manager = new VvmModelManager({ fetch });
  const manifest = await manager.fetchManifest({ coreVersions: ['0.16.0'] });
  assert.equal(manifest.tag, '0.17.0', '回落到 latest 的 tag');
  assert.equal(manifest.manifestSource, 'latest-fallback');
  assert.equal(manifest.engineCoreVersion, '0.16.0', 'UI 警示需要知道是哪个 core 没匹配上');
  assert.equal(urls.length, 2);
  assert.ok(urls[0].endsWith('/releases/tags/0.16.0'));
  assert.ok(urls[1].endsWith('/releases/latest'));
});

test('fetchManifest：core tag 非 404 失败（限流/5xx）→ 直接抛，不静默回落 latest', async () => {
  const urls: string[] = [];
  const manager = new VvmModelManager({
    fetch: async (input) => {
      const url = String(input);
      urls.push(url);
      if (url.includes('/releases/tags/')) {
        return new Response('rate limited', { status: 403 });
      }
      return new Response(releaseBody(), { status: 200 });
    }
  });
  await assert.rejects(
    () => manager.fetchManifest({ coreVersions: ['0.16.0'] }),
    (error: unknown) => error instanceof TtsError && error.kind === 'engine_error' && /HTTP 403/.test(error.message)
  );
  assert.equal(urls.length, 1, '失败后不得再请求 latest');
});

test('fetchManifest：core 版本命中 0.16.0 时清单里没有 n0.vvm（实机事故的形状复现）', async () => {
  const { fetch } = taggedReleaseFetch({
    '0.16.0': coreReleaseBody('0.16.0', ['0.vvm', '1.vvm', '2.vvm'])
  });
  const manager = new VvmModelManager({ fetch });
  const manifest = await manager.fetchManifest({ coreVersions: ['0.16.0'] });
  assert.equal(
    manifest.assets.some((asset) => asset.name === 'n0.vvm'),
    false
  );
});

// ── 三态比对（纯函数） ──────────────────────────────────────────────────

test('compareModels：installed / missing / unknown_local 三态矩阵（sha 不参与状态判定）', () => {
  const asset = (name: string, sha: string | null): VvmReleaseAsset => ({
    name,
    downloadUrl: `https://example.test/${name}`,
    size: 1,
    sha256: sha
  });
  const manifest: VvmManifest = {
    tag: '0.17.0',
    assets: [
      asset('0.vvm', 'a'.repeat(64)),
      asset('1.vvm', 'b'.repeat(64)),
      asset('n0.vvm', 'c'.repeat(64)),
      asset('s0.vvm', null)
    ],
    manifestSource: 'latest-fallback',
    engineCoreVersion: null
  };
  const installed = [
    { name: '0.vvm', sha256: 'a'.repeat(64) }, // 完全一致 → installed
    // sha 与清单 digest 不同 → 仍 installed（不是「可更新」）：引擎自带构建与仓库
    // asset 字节不同是常态，不是臆造场景 —— 实测 s0.vvm（歌唱模型）编辑器自带
    // sha256 = e97971e3…，而 core 0.16.0 tag 的官方 asset = 7f9c76d0…（同一 core
    // 版本、不同构建）。「sha 不同 = 可更新」会诱导用户拿仓库版本覆盖自带模型，
    // 而覆盖模型是能把引擎 /speakers 打挂的操作（ADR-0037 决策 5：只补缺、不覆盖）。
    { name: '1.vvm', sha256: 'd'.repeat(64) },
    { name: 's0.vvm', sha256: 'e'.repeat(64) }, // release 无 digest → 按名字算 installed
    { name: 'third-party.vvm', sha256: 'f'.repeat(64) } // 清单外 → unknown_local
    // n0.vvm 本地没有 → missing
  ];
  const status = compareModels(manifest, installed);
  const byName = new Map(status.map((item) => [item.name, item]));
  assert.equal(byName.get('0.vvm')?.state, 'installed');
  assert.equal(byName.get('1.vvm')?.state, 'installed', '本地已存在一律 installed，不提供覆盖下载');
  assert.equal(byName.get('1.vvm')?.installedSha256, 'd'.repeat(64), 'installedSha256 保留（仅供排查，不参与判定）');
  assert.equal(byName.get('s0.vvm')?.state, 'installed');
  assert.equal(byName.get('n0.vvm')?.state, 'missing');
  assert.equal(byName.get('third-party.vvm')?.state, 'unknown_local');
  assert.deepEqual(
    [...new Set(status.map((item) => item.state))].sort(),
    ['installed', 'missing', 'unknown_local'],
    '状态集合只剩三态（「可更新」已移除，不得残留兼容分支）'
  );
});

test('compareModels：只给文件名（不提供 sha）仍得到同一套三态，installedSha256 缺省', () => {
  const manifest: VvmManifest = {
    tag: '0.17.0',
    assets: [
      {
        name: '0.vvm',
        downloadUrl: 'https://example.test/0.vvm',
        size: 1,
        sha256: 'a'.repeat(64)
      },
      {
        name: 'n0.vvm',
        downloadUrl: 'https://example.test/n0.vvm',
        size: 1,
        sha256: 'b'.repeat(64)
      }
    ],
    manifestSource: 'latest-fallback',
    engineCoreVersion: null
  };
  const status = compareModels(manifest, [{ name: '0.vvm' }, { name: 'third-party.vvm' }]);
  const byName = new Map(status.map((item) => [item.name, item]));
  assert.equal(byName.get('0.vvm')?.state, 'installed');
  assert.equal(byName.get('0.vvm')?.installedSha256, undefined, '未探测 sha 时不得伪造值');
  assert.equal(byName.get('n0.vvm')?.state, 'missing');
  assert.equal(byName.get('third-party.vvm')?.state, 'unknown_local');
  assert.equal(byName.get('third-party.vvm')?.installedSha256, undefined);
});

// ── 本地盘点 ────────────────────────────────────────────────────────────

test('listInstalledModelNames：只列 .vvm 文件名，目录不存在视为空（不读文件内容）', async () => {
  const tmp = makeTempDir();
  try {
    const modelDir = path.join(tmp.dir, 'model');
    mkdirSync(modelDir, { recursive: true });
    writeFileSync(path.join(modelDir, '0.vvm'), MODEL_A);
    writeFileSync(path.join(modelDir, 'notes.txt'), 'not a model');
    // 目录冒充 .vvm：只列名字不得尝试读取内容（读内容会失败）
    mkdirSync(path.join(modelDir, 'broken.vvm'));

    const manager = new VvmModelManager({ fetch: manifestFetch(), stagingDir: tmp.dir });
    assert.deepEqual((await manager.listInstalledModelNames(modelDir)).sort(), ['0.vvm', 'broken.vvm']);
    assert.deepEqual(await manager.listInstalledModelNames(path.join(tmp.dir, 'missing')), []);
  } finally {
    tmp.dispose();
  }
});

test('listInstalledModels：只认 .vvm，目录不存在视为空', async () => {
  const tmp = makeTempDir();
  try {
    const modelDir = path.join(tmp.dir, 'model');
    mkdirSync(modelDir, { recursive: true });
    writeFileSync(path.join(modelDir, '0.vvm'), MODEL_A);
    writeFileSync(path.join(modelDir, 'notes.txt'), 'not a model');

    const manager = new VvmModelManager({ fetch: manifestFetch(), stagingDir: tmp.dir });
    const installed = await manager.listInstalledModels(modelDir);
    assert.deepEqual(installed, [{ name: '0.vvm', sha256: MODEL_A_SHA }]);
    assert.deepEqual(await manager.listInstalledModels(path.join(tmp.dir, 'missing')), []);
  } finally {
    tmp.dispose();
  }
});

// ── 下载安装 ────────────────────────────────────────────────────────────

function downloadFetch(content: Buffer): FetchLike {
  return async (input) => {
    const url = String(input);
    if (url.includes('/releases/latest')) {
      return new Response(releaseBody(), { status: 200 });
    }
    return new Response(new Uint8Array(content), {
      status: 200,
      headers: { 'content-length': String(content.length) }
    });
  };
}

function assetFor(name: string, downloadUrl: string, content: Buffer, sha: string | null): VvmReleaseAsset {
  return { name, downloadUrl, size: content.length, sha256: sha };
}

test('installModel：下载 → 校验 → 暂存 → 复制进 model/，进度相位齐全', async () => {
  const tmp = makeTempDir();
  try {
    const modelDir = path.join(tmp.dir, 'engine', 'vv-engine', 'model');
    mkdirSync(modelDir, { recursive: true });
    const stagingDir = path.join(tmp.dir, 'staging');
    const manager = new VvmModelManager({ fetch: downloadFetch(MODEL_A_NEW), stagingDir });
    const asset = assetFor('0.vvm', 'https://example.test/0.vvm', MODEL_A_NEW, MODEL_A_NEW_SHA);

    const phases: string[] = [];
    const result = await manager.installModel({
      asset,
      modelDir,
      onProgress: (progress) => phases.push(progress.phase)
    });

    assert.deepEqual(readFileSync(result.installedPath), MODEL_A_NEW);
    assert.equal(path.dirname(result.installedPath), modelDir);
    assert.deepEqual(readFileSync(result.stagingPath), MODEL_A_NEW, '暂存副本保留');
    assert.equal(result.sha256, MODEL_A_NEW_SHA);
    assert.equal(result.verified, true);
    assert.equal(existsSync(`${result.stagingPath}.part`), false, '半成品必须改名或清理');
    assert.deepEqual([...new Set(phases)], ['checking', 'downloading', 'verifying', 'installing', 'done']);
  } finally {
    tmp.dispose();
  }
});

test('installModel：digest 不匹配 → 拒绝，model/ 零污染，.part 被清理', async () => {
  const tmp = makeTempDir();
  try {
    const modelDir = path.join(tmp.dir, 'engine', 'vv-engine', 'model');
    mkdirSync(modelDir, { recursive: true });
    const stagingDir = path.join(tmp.dir, 'staging');
    const manager = new VvmModelManager({ fetch: downloadFetch(MODEL_A_NEW), stagingDir });
    const asset = assetFor('0.vvm', 'https://example.test/0.vvm', MODEL_A_NEW, 'f'.repeat(64));

    await assert.rejects(
      () => manager.installModel({ asset, modelDir }),
      (error: unknown) => error instanceof TtsError && error.kind === 'bad_response' && /校验失败/.test(error.message)
    );
    assert.equal(existsSync(path.join(modelDir, '0.vvm')), false, '坏文件不得进引擎目录');
    assert.equal(existsSync(path.join(stagingDir, '0.vvm')), false);
    assert.equal(existsSync(path.join(stagingDir, '0.vvm.part')), false, '半成品必须清理');
  } finally {
    tmp.dispose();
  }
});

test('installModel：release 无 digest → 照装但 verified=false', async () => {
  const tmp = makeTempDir();
  try {
    const modelDir = path.join(tmp.dir, 'model');
    const manager = new VvmModelManager({ fetch: downloadFetch(MODEL_A), stagingDir: path.join(tmp.dir, 'staging') });
    const asset = assetFor('third.vvm', 'https://example.test/third.vvm', MODEL_A, null);
    const result = await manager.installModel({ asset, modelDir });
    assert.equal(result.verified, false);
    assert.deepEqual(readFileSync(result.installedPath), MODEL_A);
  } finally {
    tmp.dispose();
  }
});

test('importLocalModel：复制进 model/ 并返回实测 sha256；非 .vvm 拒绝', async () => {
  const tmp = makeTempDir();
  try {
    const modelDir = path.join(tmp.dir, 'model');
    const source = path.join(tmp.dir, 'downloads', 'some-character.vvm');
    mkdirSync(path.dirname(source), { recursive: true });
    writeFileSync(source, MODEL_A);

    const manager = new VvmModelManager({ fetch: manifestFetch(), stagingDir: path.join(tmp.dir, 'staging') });
    const result = await manager.importLocalModel({ sourcePath: source, modelDir });
    assert.equal(result.sha256, MODEL_A_SHA);
    assert.deepEqual(readFileSync(result.installedPath), MODEL_A);
    assert.equal(path.dirname(result.installedPath), modelDir);

    await assert.rejects(
      () => manager.importLocalModel({ sourcePath: path.join(tmp.dir, 'x.zip'), modelDir }),
      (error: unknown) => error instanceof TtsError && error.kind === 'bad_response'
    );
  } finally {
    tmp.dispose();
  }
});

// ── 重启协调 + /speakers 健康检查 + quarantine 自动回滚 ───────────────────

const SPEAKERS_OK_BODY = JSON.stringify([
  { name: '四国めたん', speaker_uuid: 'uuid-1', styles: [{ id: 2, name: 'ノーマル' }] }
]);

interface EngineHarness {
  client: VoicevoxEngineClient;
  manager: VoicevoxEngineManager;
  spawnCalls: { args: string[] }[];
  /** online = 引擎进程活着；speakersFailRemaining > 0 时 /speakers 回 500（逐次递减）。 */
  state: { online: boolean; speakersFailRemaining: number };
}

/** fake spawn + fake fetch 的引擎测试底座：/version 与 /speakers 分离可控（事故形状：version 200、speakers 500）。 */
function makeEngineHarness(): EngineHarness {
  const spawnCalls: { args: string[] }[] = [];
  const state = { online: false, speakersFailRemaining: 0 };
  const spawnImpl: SpawnLike = (_command, args) => {
    spawnCalls.push({ args: [...args] });
    state.online = true;
    return {
      pid: 7,
      kill: () => {
        state.online = false;
        return true;
      }
    };
  };
  const client = new VoicevoxEngineClient({
    fetch: async (input) => {
      const url = String(input);
      if (!state.online) {
        throw new TypeError('fetch failed');
      }
      if (url.includes('/speakers')) {
        if (state.speakersFailRemaining > 0) {
          state.speakersFailRemaining -= 1;
          return new Response('internal server error', { status: 500 });
        }
        return new Response(SPEAKERS_OK_BODY, { status: 200 });
      }
      if (url.includes('/version')) {
        return new Response('"0.25.2"', { status: 200 });
      }
      throw new Error(`unexpected url: ${url}`);
    }
  });
  const exe = 'D:/VOICEVOX/vv-engine/run.exe';
  const manager = new VoicevoxEngineManager({
    client,
    manualPath: exe,
    fs: { existsSync: (target) => target.replaceAll('\\', '/') === exe },
    spawn: spawnImpl,
    readRegistryCandidates: () => [],
    env: {},
    pollIntervalMs: 1
  });
  return { client, manager, spawnCalls, state };
}

test('restartEngine：用户自启的引擎 → restart_required（带模型名），不动它', async () => {
  // 引擎已经在线（alreadyRunning 分支），manager 没有 spawn 记录。
  const client = new VoicevoxEngineClient({ fetch: async () => new Response('"0.25.2"', { status: 200 }) });
  const manager = new VoicevoxEngineManager({ client, fs: { existsSync: () => false } });
  const vvm = new VvmModelManager({ fetch: manifestFetch() });
  const outcome = await vvm.restartEngine(manager, {
    client,
    installedModel: { name: 'n0.vvm', modelDir: 'D:/whatever/model' }
  });
  assert.equal(outcome.result, 'restart_required');
  assert.equal(outcome.model, 'n0.vvm', 'UI 的「回滚该模型」按钮需要知道回滚目标');
});

test('restartEngine：本进程 spawn 的 → kill + 重新 spawn，mock 身份保留；/speakers 健康 → restarted', async () => {
  const harness = makeEngineHarness();
  await harness.manager.ensureRunning({ mock: true });
  assert.equal(harness.manager.wasSpawnedByUs(), true);

  const vvm = new VvmModelManager({ fetch: manifestFetch() });
  const outcome = await vvm.restartEngine(harness.manager, { client: harness.client });
  assert.deepEqual(outcome, { result: 'restarted' });
  assert.equal(harness.spawnCalls.length, 2, 'kill 后应重新 spawn');
  assert.deepEqual(harness.spawnCalls[1].args, ['--enable_mock'], '重启必须保留 mock 启动模式');
  assert.equal(harness.manager.wasSpawnedByUs(), true, '重启后引擎仍归本进程所有');
});

test('restartEngine：重启后 /speakers 500 → 模型移进 quarantine + 二次重启 → rolled_back', async () => {
  const tmp = makeTempDir();
  try {
    const modelDir = path.join(tmp.dir, 'engine', 'vv-engine', 'model');
    mkdirSync(modelDir, { recursive: true });
    writeFileSync(path.join(modelDir, 'n0.vvm'), MODEL_A);
    const stagingDir = path.join(tmp.dir, 'staging');

    const harness = makeEngineHarness();
    await harness.manager.ensureRunning();
    harness.state.speakersFailRemaining = 1; // 第一次健康检查 500，回滚重启后恢复 200

    const vvm = new VvmModelManager({ fetch: manifestFetch(), stagingDir });
    const outcome = await vvm.restartEngine(harness.manager, {
      client: harness.client,
      installedModel: { name: 'n0.vvm', modelDir }
    });

    assert.equal(outcome.result, 'rolled_back');
    assert.equal(outcome.model, 'n0.vvm');
    assert.match(outcome.reason, /HTTP 500/, '回滚原因要带健康检查的原始报错');
    assert.equal(existsSync(path.join(modelDir, 'n0.vvm')), false, '错配模型必须离开引擎 model/');
    const quarantinePath = path.join(stagingDir, 'quarantine', 'n0.vvm');
    assert.equal(outcome.quarantinePath, quarantinePath);
    assert.deepEqual(readFileSync(quarantinePath), MODEL_A, '隔离文件保留（不删），便于用户排查');
    assert.equal(harness.spawnCalls.length, 3, '初次 spawn + 重启 + 回滚后二次重启');
  } finally {
    tmp.dispose();
  }
});

test('restartEngine：回滚后 /speakers 仍 500 → engine_broken（带 quarantine 与 model 目录路径）', async () => {
  const tmp = makeTempDir();
  try {
    const modelDir = path.join(tmp.dir, 'engine', 'vv-engine', 'model');
    mkdirSync(modelDir, { recursive: true });
    writeFileSync(path.join(modelDir, 'n0.vvm'), MODEL_A);
    const stagingDir = path.join(tmp.dir, 'staging');

    const harness = makeEngineHarness();
    await harness.manager.ensureRunning();
    harness.state.speakersFailRemaining = Number.MAX_SAFE_INTEGER; // 一直 500

    const vvm = new VvmModelManager({ fetch: manifestFetch(), stagingDir });
    const outcome = await vvm.restartEngine(harness.manager, {
      client: harness.client,
      installedModel: { name: 'n0.vvm', modelDir }
    });

    assert.equal(outcome.result, 'engine_broken');
    assert.equal(outcome.model, 'n0.vvm');
    assert.equal(outcome.quarantinePath, path.join(stagingDir, 'quarantine', 'n0.vvm'));
    assert.equal(outcome.modelDir, modelDir, 'UI 手动处理需要两个路径');
    assert.equal(existsSync(path.join(modelDir, 'n0.vvm')), false, '即便没救回来，错配模型也已移出');
    assert.equal(harness.spawnCalls.length, 3);
  } finally {
    tmp.dispose();
  }
});

test('restartEngine：/speakers 500 但不知道装了什么 → engine_broken（model=null，不误移别的文件）', async () => {
  const tmp = makeTempDir();
  try {
    const modelDir = path.join(tmp.dir, 'engine', 'vv-engine', 'model');
    mkdirSync(modelDir, { recursive: true });
    writeFileSync(path.join(modelDir, '0.vvm'), MODEL_A);

    const harness = makeEngineHarness();
    await harness.manager.ensureRunning();
    harness.state.speakersFailRemaining = Number.MAX_SAFE_INTEGER;

    const vvm = new VvmModelManager({ fetch: manifestFetch(), stagingDir: path.join(tmp.dir, 'staging') });
    const outcome = await vvm.restartEngine(harness.manager, { client: harness.client });

    assert.equal(outcome.result, 'engine_broken');
    assert.equal(outcome.model, null);
    assert.equal(outcome.quarantinePath, null);
    assert.equal(existsSync(path.join(modelDir, '0.vvm')), true, '没有回滚目标时不得动 model/ 里任何文件');
    assert.equal(harness.spawnCalls.length, 2, '没有可回滚的模型就不做二次重启');
  } finally {
    tmp.dispose();
  }
});

test('quarantineModel：同盘走 rename；源不存在 → engine_error', async () => {
  const tmp = makeTempDir();
  try {
    const modelDir = path.join(tmp.dir, 'model');
    mkdirSync(modelDir, { recursive: true });
    writeFileSync(path.join(modelDir, 'third.vvm'), MODEL_A);
    const stagingDir = path.join(tmp.dir, 'staging');
    const vvm = new VvmModelManager({ fetch: manifestFetch(), stagingDir });

    const quarantinePath = await vvm.quarantineModel({ name: 'third.vvm', modelDir });
    assert.equal(quarantinePath, path.join(stagingDir, 'quarantine', 'third.vvm'));
    assert.deepEqual(readFileSync(quarantinePath), MODEL_A);
    assert.equal(existsSync(path.join(modelDir, 'third.vvm')), false);

    // 同名旧隔离文件不挡路（覆盖）
    writeFileSync(path.join(modelDir, 'third.vvm'), MODEL_A_NEW);
    const again = await vvm.quarantineModel({ name: 'third.vvm', modelDir });
    assert.deepEqual(readFileSync(again), MODEL_A_NEW);

    await assert.rejects(
      () => vvm.quarantineModel({ name: 'ghost.vvm', modelDir }),
      (error: unknown) => error instanceof TtsError && error.kind === 'engine_error'
    );
  } finally {
    tmp.dispose();
  }
});
