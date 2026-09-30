/**
 * VoicevoxEngineManager 单测：fs / 注册表 / spawn / fetch 全部注入 fake。
 *
 * 覆盖：路径解析三优先级（手填 > 注册表 > 默认路径）、目录下
 * `vv-engine\run.exe` 优先于 `VOICEVOX.exe`、modelDir 推导、
 * ensureRunning（在线短路 / spawn + 轮询上线 / 启动超时 / 未安装）、
 * spawn 身份记录与 stopEngine（kill 后等下线）、--enable_mock 参数、
 * 生命周期收口（超时 kill + 清身份 / 引擎自崩清身份 / 用户自启绝不误杀 /
 * 迟到 exit 不误清新身份）。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import {
  TtsError,
  VoicevoxEngineClient,
  VoicevoxEngineManager,
  type FsProbe,
  type SpawnLike,
  type SpawnedChild
} from '../src/index.js';

/** fake fs：exists 集合里的路径返回 true。用正斜杠统一比较，免 Windows 分隔符干扰。 */
function fakeFs(existing: string[]): FsProbe {
  const set = new Set(existing.map((item) => item.replaceAll('\\', '/')));
  return {
    existsSync: (target) => set.has(target.replaceAll('\\', '/'))
  };
}

interface FakeEngine {
  online: boolean;
  versionCalls: number;
  failTimesBeforeOnline: number;
}

function fakeClient(engine: FakeEngine): VoicevoxEngineClient {
  return new VoicevoxEngineClient({
    fetch: async (input) => {
      const url = String(input);
      if (url.endsWith('/version')) {
        engine.versionCalls += 1;
        if (engine.failTimesBeforeOnline > 0) {
          engine.failTimesBeforeOnline -= 1;
          throw new TypeError('fetch failed');
        }
        if (!engine.online) {
          throw new TypeError('fetch failed');
        }
        return new Response('"0.25.2"', { status: 200 });
      }
      throw new Error(`unexpected url: ${url}`);
    }
  });
}

interface SpawnRecord {
  command: string;
  args: string[];
  options: { detached: boolean; stdio: 'ignore' };
}

function fakeSpawn(engine: FakeEngine): { spawnImpl: SpawnLike; records: SpawnRecord[]; child: SpawnedChild } {
  const records: SpawnRecord[] = [];
  const child: SpawnedChild = {
    pid: 4321,
    unref: () => undefined,
    kill: () => {
      engine.online = false;
      return true;
    }
  };
  const spawnImpl: SpawnLike = (command, args, options) => {
    records.push({ command, args, options });
    // 引擎进程拉起后，下一次 /version 探测即上线。
    engine.online = true;
    return child;
  };
  return { spawnImpl, records, child };
}

function makeManager(overrides: {
  engine?: FakeEngine;
  manualPath?: string;
  fs?: FsProbe;
  registry?: string[];
  env?: NodeJS.ProcessEnv;
  spawn?: SpawnLike;
  platform?: string;
  pollIntervalMs?: number;
  startTimeoutMs?: number;
}): { manager: VoicevoxEngineManager; engine: FakeEngine } {
  const engine = overrides.engine ?? { online: false, versionCalls: 0, failTimesBeforeOnline: 0 };
  const manager = new VoicevoxEngineManager({
    client: fakeClient(engine),
    manualPath: overrides.manualPath,
    fs: overrides.fs ?? fakeFs([]),
    spawn: overrides.spawn,
    readRegistryCandidates: () => overrides.registry ?? [],
    env: overrides.env ?? {},
    platform: overrides.platform ?? 'win32',
    pollIntervalMs: overrides.pollIntervalMs ?? 1,
    startTimeoutMs: overrides.startTimeoutMs ?? 500
  });
  return { manager, engine };
}

const LOCALAPPDATA = 'C:/Users/test/AppData/Local';
const DEFAULT_DIR = path.join(LOCALAPPDATA, 'Programs', 'VOICEVOX');

// ── 路径解析 ────────────────────────────────────────────────────────────

test('手填 exe 文件命中 → source=manual，vv-engine 父目录为安装根', () => {
  const manual = 'D:/VOICEVOX/vv-engine/run.exe';
  const { manager } = makeManager({
    manualPath: manual,
    fs: fakeFs([manual]),
    registry: ['C:/Program Files/VOICEVOX'],
    env: { LOCALAPPDATA }
  });
  const resolution = manager.resolveEnginePath();
  assert.equal(resolution?.source, 'manual');
  assert.equal(resolution?.exePath, manual);
  assert.equal(resolution?.installDir, 'D:/VOICEVOX');
  assert.equal(resolution?.modelDir, path.join('D:/VOICEVOX', 'vv-engine', 'model'));
});

test('手填目录 → 目录下优先 vv-engine/run.exe 而非 VOICEVOX.exe', () => {
  const dir = 'D:/VOICEVOX';
  const { manager } = makeManager({
    manualPath: dir,
    fs: fakeFs([path.join(dir, 'vv-engine', 'run.exe'), path.join(dir, 'VOICEVOX.exe')])
  });
  const resolution = manager.resolveEnginePath();
  assert.equal(resolution?.exePath, path.join(dir, 'vv-engine', 'run.exe'));
});

test('手填目录无 vv-engine/run.exe → 退回 VOICEVOX.exe，modelDir 仍按桌面版约定', () => {
  const dir = 'D:/VOICEVOX';
  const { manager } = makeManager({
    manualPath: dir,
    fs: fakeFs([path.join(dir, 'VOICEVOX.exe')])
  });
  const resolution = manager.resolveEnginePath();
  assert.equal(resolution?.exePath, path.join(dir, 'VOICEVOX.exe'));
  assert.equal(resolution?.installDir, path.dirname(path.join(dir, 'VOICEVOX.exe')));
  assert.equal(resolution?.modelDir, path.join(dir, 'vv-engine', 'model'));
});

test('手填无效 → 落注册表；注册表空 → 落默认路径', () => {
  const registryDir = 'C:/Program Files/VOICEVOX';
  const { manager } = makeManager({
    manualPath: 'D:/不存在/run.exe',
    fs: fakeFs([path.join(registryDir, 'vv-engine', 'run.exe'), path.join(DEFAULT_DIR, 'VOICEVOX.exe')]),
    registry: [registryDir],
    env: { LOCALAPPDATA }
  });
  const resolution = manager.resolveEnginePath();
  assert.equal(resolution?.source, 'registry');
  assert.equal(resolution?.exePath, path.join(registryDir, 'vv-engine', 'run.exe'));
});

test('注册表无命中 → 默认路径 %LOCALAPPDATA%/Programs/VOICEVOX', () => {
  const { manager } = makeManager({
    fs: fakeFs([path.join(DEFAULT_DIR, 'VOICEVOX.exe')]),
    registry: [],
    env: { LOCALAPPDATA }
  });
  const resolution = manager.resolveEnginePath();
  assert.equal(resolution?.source, 'default');
  assert.equal(resolution?.exePath, path.join(DEFAULT_DIR, 'VOICEVOX.exe'));
});

test('全部无命中 → null（上层报 not_installed）', () => {
  const { manager } = makeManager({ env: { LOCALAPPDATA } });
  assert.equal(manager.resolveEnginePath(), null);
});

test('非 win32 跳过注册表优先级', () => {
  const registryDir = 'C:/Program Files/VOICEVOX';
  const { manager } = makeManager({
    fs: fakeFs([path.join(registryDir, 'vv-engine', 'run.exe')]),
    registry: [registryDir],
    env: {},
    platform: 'linux'
  });
  assert.equal(manager.resolveEnginePath(), null, '非 win32 不读注册表，且无 LOCALAPPDATA 时即 null');
});

// ── ensureRunning / stopEngine ──────────────────────────────────────────

test('ensureRunning：引擎已在线 → 不 spawn，alreadyRunning=true', async () => {
  const engine: FakeEngine = { online: true, versionCalls: 0, failTimesBeforeOnline: 0 };
  const { spawnImpl, records } = fakeSpawn(engine);
  const { manager } = makeManager({ engine, spawn: spawnImpl });
  const result = await manager.ensureRunning();
  assert.equal(result.alreadyRunning, true);
  assert.equal(result.version, '0.25.2');
  assert.equal(records.length, 0, '在线时不得 spawn');
  assert.equal(manager.wasSpawnedByUs(), false);
});

test('ensureRunning：离线 → spawn（detached/stdio ignore）+ 轮询至上线，记录 spawn 身份', async () => {
  const engine: FakeEngine = { online: false, versionCalls: 0, failTimesBeforeOnline: 1 };
  const { spawnImpl, records } = fakeSpawn(engine);
  const exe = 'D:/VOICEVOX/vv-engine/run.exe';
  const { manager } = makeManager({ engine, manualPath: exe, fs: fakeFs([exe]), spawn: spawnImpl });

  const result = await manager.ensureRunning();
  assert.equal(result.alreadyRunning, false);
  assert.equal(result.pid, 4321);
  assert.equal(records.length, 1);
  assert.equal(records[0].command, exe);
  assert.deepEqual(records[0].args, []);
  assert.deepEqual(records[0].options, { detached: true, stdio: 'ignore' });

  const info = manager.getSpawnedInfo();
  assert.equal(manager.wasSpawnedByUs(), true);
  assert.equal(info?.pid, 4321);
  assert.equal(info?.exePath, exe);
  assert.equal(info?.mock, false);
});

test('ensureRunning：mock 模式带 --enable_mock 启动', async () => {
  const engine: FakeEngine = { online: false, versionCalls: 0, failTimesBeforeOnline: 0 };
  const { spawnImpl, records } = fakeSpawn(engine);
  const exe = 'D:/VOICEVOX/vv-engine/run.exe';
  const { manager } = makeManager({ engine, manualPath: exe, fs: fakeFs([exe]), spawn: spawnImpl });

  await manager.ensureRunning({ mock: true });
  assert.deepEqual(records[0].args, ['--enable_mock']);
  assert.equal(manager.getSpawnedInfo()?.mock, true);
});

test('ensureRunning：一直不上线 → 启动超时抛 engine_offline', async () => {
  const engine: FakeEngine = { online: false, versionCalls: 0, failTimesBeforeOnline: Number.MAX_SAFE_INTEGER };
  const spawnImpl: SpawnLike = () => ({ pid: 1, kill: () => true });
  const exe = 'D:/VOICEVOX/vv-engine/run.exe';
  const { manager } = makeManager({
    engine,
    manualPath: exe,
    fs: fakeFs([exe]),
    spawn: spawnImpl,
    startTimeoutMs: 30
  });
  await assert.rejects(
    () => manager.ensureRunning(),
    (error: unknown) => error instanceof TtsError && error.kind === 'engine_offline' && /超时/.test(error.message)
  );
});

test('ensureRunning：无任何安装 → 抛 engine_offline（not_installed 语义）', async () => {
  const engine: FakeEngine = { online: false, versionCalls: 0, failTimesBeforeOnline: 0 };
  const { manager } = makeManager({ engine, env: {} });
  await assert.rejects(
    () => manager.ensureRunning(),
    (error: unknown) => error instanceof TtsError && error.kind === 'engine_offline' && /未找到/.test(error.message)
  );
});

test('stopEngine：kill 后轮询至下线并清空身份；未 spawn 过返回 false', async () => {
  const engine: FakeEngine = { online: false, versionCalls: 0, failTimesBeforeOnline: 0 };
  const { spawnImpl } = fakeSpawn(engine);
  const exe = 'D:/VOICEVOX/vv-engine/run.exe';
  const { manager } = makeManager({ engine, manualPath: exe, fs: fakeFs([exe]), spawn: spawnImpl });

  assert.equal(await manager.stopEngine(), false, '没 spawn 过不得动用户的引擎');

  await manager.ensureRunning();
  assert.equal(manager.wasSpawnedByUs(), true);
  assert.equal(await manager.stopEngine(), true);
  assert.equal(manager.wasSpawnedByUs(), false);
  assert.equal(manager.getSpawnedInfo(), null);
});

// ── 生命周期收口：超时清理 / 自崩清理 / 归属回归 / 迟到 exit ──────────────

/** 带事件面的 fake child：捕获 `on()` 注册的监听器，`emit()` 手动触发（模拟引擎自崩 / 迟到的 exit）。 */
interface EventfulFakeChild extends SpawnedChild {
  killCalls: number;
  emit(event: 'exit' | 'error'): void;
}

function eventfulFakeChild(pid: number, onKill: () => void = () => undefined): EventfulFakeChild {
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const child: EventfulFakeChild = {
    pid,
    killCalls: 0,
    unref: () => undefined,
    kill: () => {
      child.killCalls += 1;
      onKill();
      return true;
    },
    on: (event, listener) => {
      const list = listeners.get(event) ?? [];
      list.push(listener);
      listeners.set(event, list);
      return child;
    },
    emit: (event) => {
      for (const listener of listeners.get(event) ?? []) {
        listener();
      }
    }
  };
  return child;
}

test('启动超时：kill 刚 spawn 的 child 并清空身份（不留孤儿、不说谎）', async () => {
  const engine: FakeEngine = { online: false, versionCalls: 0, failTimesBeforeOnline: Number.MAX_SAFE_INTEGER };
  const child = eventfulFakeChild(1);
  const spawnImpl: SpawnLike = () => child;
  const exe = 'D:/VOICEVOX/vv-engine/run.exe';
  const { manager } = makeManager({
    engine,
    manualPath: exe,
    fs: fakeFs([exe]),
    spawn: spawnImpl,
    startTimeoutMs: 30
  });

  await assert.rejects(
    () => manager.ensureRunning(),
    (error: unknown) => error instanceof TtsError && error.kind === 'engine_offline' && /超时/.test(error.message)
  );
  assert.ok(child.killCalls >= 1, '超时的 child 必须被 kill');
  assert.equal(manager.wasSpawnedByUs(), false, '超时后不得留下假身份');
  assert.equal(manager.getSpawnedInfo(), null);
});

test('引擎自崩：exit 监听清身份，随后 stopEngine 返回 false 且不再 kill', async () => {
  const engine: FakeEngine = { online: false, versionCalls: 0, failTimesBeforeOnline: 0 };
  const child = eventfulFakeChild(4321, () => {
    engine.online = false;
  });
  const spawnImpl: SpawnLike = () => {
    engine.online = true;
    return child;
  };
  const exe = 'D:/VOICEVOX/vv-engine/run.exe';
  const { manager } = makeManager({ engine, manualPath: exe, fs: fakeFs([exe]), spawn: spawnImpl });

  await manager.ensureRunning();
  assert.equal(manager.wasSpawnedByUs(), true);

  engine.online = false;
  child.emit('exit');
  assert.equal(manager.wasSpawnedByUs(), false, '引擎自崩后不得对已死引擎说谎');

  const killCallsBefore = child.killCalls;
  assert.equal(await manager.stopEngine(), false, '已死引擎视同没 spawn 过，不得再动手');
  assert.equal(child.killCalls, killCallsBefore);
});

test('归属回归：用户自启引擎（alreadyRunning）→ 不记身份、stopEngine 返回 false 且不 kill', async () => {
  const engine: FakeEngine = { online: true, versionCalls: 0, failTimesBeforeOnline: 0 };
  const child = eventfulFakeChild(999);
  const spawnImpl: SpawnLike = () => child;
  const { manager } = makeManager({ engine, spawn: spawnImpl });

  const result = await manager.ensureRunning();
  assert.equal(result.alreadyRunning, true);
  assert.equal(manager.wasSpawnedByUs(), false);
  assert.equal(await manager.stopEngine(), false);
  assert.equal(child.killCalls, 0, '绝不动用户的引擎');
});

test('迟到 exit 不误清新身份：旧 child 的 exit 不影响之后重新 spawn 的归属', async () => {
  const engine: FakeEngine = { online: false, versionCalls: 0, failTimesBeforeOnline: 0 };
  const children: EventfulFakeChild[] = [];
  const spawnImpl: SpawnLike = () => {
    const child = eventfulFakeChild(1000 + children.length, () => {
      engine.online = false;
    });
    children.push(child);
    engine.online = true;
    return child;
  };
  const exe = 'D:/VOICEVOX/vv-engine/run.exe';
  const { manager } = makeManager({ engine, manualPath: exe, fs: fakeFs([exe]), spawn: spawnImpl });

  await manager.ensureRunning();
  const a = children[0];
  assert.equal(manager.wasSpawnedByUs(), true);

  engine.online = false;
  a.emit('exit');
  assert.equal(manager.wasSpawnedByUs(), false);

  await manager.ensureRunning();
  const b = children[1];
  assert.equal(manager.wasSpawnedByUs(), true);
  assert.equal(manager.getSpawnedInfo()?.pid, b.pid);

  a.emit('exit');
  assert.equal(manager.wasSpawnedByUs(), true, '新 child 的身份不得被旧 child 迟到的 exit 清掉');
  assert.equal(manager.getSpawnedInfo()?.pid, b.pid);
});
