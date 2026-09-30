/**
 * VOICEVOX 引擎生命周期管理。
 *
 * 路径解析三优先级：手填 > Windows 注册表 Uninstall 项（模糊匹配 VOICEVOX）>
 * 默认路径 `%LOCALAPPDATA%\Programs\VOICEVOX`。目录下优先 `vv-engine\run.exe`
 * （纯引擎），旧版退回 `VOICEVOX.exe`。
 *
 * `ensureRunning()`：在线直接返回；否则 detached spawn + 轮询 `/version`
 * 至上线（默认 500ms 间隔、30s 上限）。本进程 spawn 的引擎身份会被记录，
 * 供 VVM 模型安装后的「自动重启 or 提示用户重启」归属判断。
 *
 * 所有外部副作用（fs / 注册表 / spawn / env / 平台）均可注入，单测不打真系统。
 */

import { spawn } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

import { TtsError } from './errors.js';
import type { VoicevoxEngineClient } from './voicevox-client.js';

/** 引擎上线轮询的默认参数（实测冷启动 ~1s，30s 上限绰绰有余）。 */
export const DEFAULT_START_TIMEOUT_MS = 30_000;
export const DEFAULT_POLL_INTERVAL_MS = 500;
/** 停引擎时等待 `/version` 下线的上限。 */
export const DEFAULT_STOP_TIMEOUT_MS = 10_000;

export type EnginePathSource = 'manual' | 'registry' | 'default';

export interface EnginePathResolution {
  /** 实际 spawn 的 exe（`vv-engine\run.exe` 或 `VOICEVOX.exe`）。 */
  exePath: string;
  /** 引擎安装根目录（`vv-engine` 的父目录）。 */
  installDir: string;
  /** VVM 模型目录（`<installDir>/vv-engine/model`，桌面版约定）。 */
  modelDir: string;
  source: EnginePathSource;
}

export interface SpawnedEngineInfo {
  pid: number | undefined;
  exePath: string;
  mock: boolean;
  startedAt: number;
}

/** 可注入的 spawn 形状（只用到这几个成员）。 */
export interface SpawnedChild {
  pid?: number;
  kill(signal?: string | number): unknown;
  unref?(): unknown;
  // 可选成员：测试替身（fake child）没有事件面，挂监听处一律用可选链跳过。
  on?(event: 'exit' | 'error', listener: (...args: unknown[]) => void): unknown;
}

export type SpawnLike = (
  command: string,
  args: string[],
  options: { detached: boolean; stdio: 'ignore' }
) => SpawnedChild;

export interface FsProbe {
  existsSync(target: string): boolean;
}

export interface VoicevoxEngineManagerOptions {
  client: VoicevoxEngineClient;
  /** 手填引擎路径（exe 文件或安装目录），最高优先级。 */
  manualPath?: string;
  spawn?: SpawnLike;
  fs?: FsProbe;
  /** 注册表候选安装目录读取（默认：win32 下 `reg query` Uninstall 项，其他平台返回空）。 */
  readRegistryCandidates?: () => string[];
  env?: NodeJS.ProcessEnv;
  platform?: string;
  pollIntervalMs?: number;
  startTimeoutMs?: number;
  stopTimeoutMs?: number;
}

export interface EnsureRunningResult {
  /** true = 引擎本来就在线（不是本进程拉起的）。 */
  alreadyRunning: boolean;
  version: string;
  pid?: number;
}

const UNINSTALL_KEYS = [
  String.raw`HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall`,
  String.raw`HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall`
] as const;

function defaultSpawn(command: string, args: string[], options: { detached: boolean; stdio: 'ignore' }): SpawnedChild {
  return spawn(command, args, options);
}

/**
 * 默认注册表读取：`reg query <Uninstall> /s /f VOICEVOX`，
 * 从 InstallLocation / DisplayIcon / UninstallString 提取候选安装目录。
 * 非 win32 或查询失败一律返回空数组（不炸路径解析）。
 */
function defaultReadRegistryCandidates(): string[] {
  if (process.platform !== 'win32') {
    return [];
  }
  const candidates: string[] = [];
  for (const key of UNINSTALL_KEYS) {
    let output: string;
    try {
      output = execFileSync('reg', ['query', key, '/s', '/f', 'VOICEVOX'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true
      });
    } catch {
      continue;
    }
    for (const line of output.split(/\r?\n/)) {
      const match = /^\s+(?:InstallLocation|DisplayIcon|UninstallString)\s+REG_SZ\s+(.+?)\s*$/.exec(line);
      if (!match) {
        continue;
      }
      let value = match[1].replace(/^"|"$/g, '');
      // DisplayIcon / UninstallString 指向 exe；InstallLocation 指向目录。
      if (/\.exe$/i.test(value)) {
        value = path.dirname(value);
      }
      if (value) {
        candidates.push(value);
      }
    }
  }
  return [...new Set(candidates)];
}

export class VoicevoxEngineManager {
  private readonly client: VoicevoxEngineClient;
  private readonly manualPath?: string;
  private readonly spawnImpl: SpawnLike;
  private readonly fs: FsProbe;
  private readonly readRegistryCandidates: () => string[];
  private readonly env: NodeJS.ProcessEnv;
  private readonly platform: string;
  private readonly pollIntervalMs: number;
  private readonly startTimeoutMs: number;
  private readonly stopTimeoutMs: number;

  private spawned: (SpawnedEngineInfo & { child: SpawnedChild }) | null = null;

  constructor(options: VoicevoxEngineManagerOptions) {
    this.client = options.client;
    this.manualPath = options.manualPath;
    this.spawnImpl = options.spawn ?? defaultSpawn;
    this.fs = options.fs ?? { existsSync };
    this.readRegistryCandidates = options.readRegistryCandidates ?? defaultReadRegistryCandidates;
    this.env = options.env ?? process.env;
    this.platform = options.platform ?? process.platform;
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.startTimeoutMs = options.startTimeoutMs ?? DEFAULT_START_TIMEOUT_MS;
    this.stopTimeoutMs = options.stopTimeoutMs ?? DEFAULT_STOP_TIMEOUT_MS;
  }

  /**
   * 解析引擎 exe 路径。找不到返回 null（上层据此报 `not_installed`）。
   * 手填可以是 exe 文件或安装目录；手填无效时继续向后探测（不让一个坏配置
   * 把可用的自动探测也堵死）。
   */
  resolveEnginePath(): EnginePathResolution | null {
    if (this.manualPath) {
      const manual = this.resolveManual(this.manualPath);
      if (manual) {
        return manual;
      }
    }
    if (this.platform === 'win32') {
      for (const dir of this.readRegistryCandidates()) {
        const resolution = this.resolveFromDir(dir, 'registry');
        if (resolution) {
          return resolution;
        }
      }
    }
    const localAppData = this.env.LOCALAPPDATA;
    if (localAppData) {
      return this.resolveFromDir(path.join(localAppData, 'Programs', 'VOICEVOX'), 'default');
    }
    return null;
  }

  /** 本进程是否 spawn 过引擎（VVM 安装后自动重启的归属判据）。 */
  wasSpawnedByUs(): boolean {
    return this.spawned !== null;
  }

  /** 本进程 spawn 的引擎身份；没 spawn 过为 null。 */
  getSpawnedInfo(): SpawnedEngineInfo | null {
    if (!this.spawned) {
      return null;
    }
    const { pid, exePath, mock, startedAt } = this.spawned;
    return { pid, exePath, mock, startedAt };
  }

  /**
   * 确保引擎在线：在线直接返回；否则 spawn（detached、stdio 忽略、unref），
   * 轮询 `/version` 至上线。`mock: true` 以 `--enable_mock` 启动（不加载模型
   * 即返回合成音，开发联调与真引擎冒烟测试底座）。
   */
  async ensureRunning(options: { mock?: boolean } = {}): Promise<EnsureRunningResult> {
    const existing = await this.tryVersion();
    if (existing !== null) {
      return { alreadyRunning: true, version: existing };
    }

    const resolution = this.resolveEnginePath();
    if (!resolution) {
      throw new TtsError(
        'engine_offline',
        '未找到 VOICEVOX 引擎安装（手填路径无效、注册表与默认路径均无命中），请到 https://voicevox.hiroshiba.jp/ 安装'
      );
    }

    const args = options.mock ? ['--enable_mock'] : [];
    const child = this.spawnImpl(resolution.exePath, args, { detached: true, stdio: 'ignore' });
    child.unref?.();
    // 引擎自崩时清掉身份，wasSpawnedByUs() 不得对已死引擎说谎。
    // 必须比对身份：迟到的旧 child exit 不得清掉之后重新 spawn 的新身份。
    child.on?.('exit', () => {
      if (this.spawned?.child === child) {
        this.spawned = null;
      }
    });
    // spawn 已消失的 exe 会异步 emit 'error'（existsSync 预检只是 TOCTOU 保护）；
    // 无人监听会炸掉宿主进程，这里吞掉，失败由下面的轮询超时统一给出。
    child.on?.('error', () => {});
    this.spawned = {
      pid: child.pid,
      exePath: resolution.exePath,
      mock: options.mock === true,
      startedAt: Date.now(),
      child
    };

    const deadline = Date.now() + this.startTimeoutMs;
    for (;;) {
      const version = await this.tryVersion();
      if (version !== null) {
        return { alreadyRunning: false, version, pid: child.pid };
      }
      if (Date.now() >= deadline) {
        // 先回收再抛错（顺序颠倒会让清理不可达）：超时不留孤儿、不留假身份。
        try {
          child.kill();
        } catch {
          // 进程可能已自行退出，清身份即可。
        }
        if (this.spawned?.child === child) {
          this.spawned = null;
        }
        throw new TtsError('engine_offline', `VOICEVOX 引擎启动超时（${this.startTimeoutMs}ms 内未上线）`);
      }
      await sleep(this.pollIntervalMs);
    }
  }

  /**
   * 停止本进程 spawn 的引擎（kill 后轮询 `/version` 至下线）。
   * 不是本进程 spawn 的返回 false，绝不动用户的引擎。
   */
  async stopEngine(): Promise<boolean> {
    if (!this.spawned) {
      return false;
    }
    const { child } = this.spawned;
    try {
      child.kill();
    } catch {
      // 进程可能已退出，继续等下线确认。
    }
    const deadline = Date.now() + this.stopTimeoutMs;
    for (;;) {
      const version = await this.tryVersion();
      if (version === null) {
        this.spawned = null;
        return true;
      }
      if (Date.now() >= deadline) {
        // kill 已发出但引擎迟迟不下线：身份记录照样清掉，把异常留给上层。
        this.spawned = null;
        throw new TtsError('engine_error', `VOICEVOX 引擎停止超时（${this.stopTimeoutMs}ms 内未下线）`);
      }
      await sleep(this.pollIntervalMs);
    }
  }

  /** `/version` 探测：在线返回版本字符串，任何失败返回 null。 */
  private async tryVersion(): Promise<string | null> {
    try {
      return await this.client.version();
    } catch {
      return null;
    }
  }

  private resolveManual(manualPath: string): EnginePathResolution | null {
    if (/\.exe$/i.test(manualPath)) {
      if (!this.fs.existsSync(manualPath)) {
        return null;
      }
      return this.resolutionFromExe(manualPath, 'manual');
    }
    return this.resolveFromDir(manualPath, 'manual');
  }

  /** 目录下优先 `vv-engine\run.exe`，无则 `VOICEVOX.exe`。 */
  private resolveFromDir(dir: string, source: EnginePathSource): EnginePathResolution | null {
    const runExe = path.join(dir, 'vv-engine', 'run.exe');
    if (this.fs.existsSync(runExe)) {
      return this.resolutionFromExe(runExe, source);
    }
    const appExe = path.join(dir, 'VOICEVOX.exe');
    if (this.fs.existsSync(appExe)) {
      return this.resolutionFromExe(appExe, source);
    }
    return null;
  }

  private resolutionFromExe(exePath: string, source: EnginePathSource): EnginePathResolution {
    const exeDir = path.dirname(exePath);
    // `vv-engine\run.exe`：安装根是 vv-engine 的父目录；`VOICEVOX.exe`：安装根即 exe 所在目录。
    const installDir = path.basename(exeDir).toLowerCase() === 'vv-engine' ? path.dirname(exeDir) : exeDir;
    return {
      exePath,
      installDir,
      modelDir: path.join(installDir, 'vv-engine', 'model'),
      source
    };
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
