/**
 * VVM 模型管理。
 *
 * 清单：GitHub API `repos/VOICEVOX/voicevox_vvm` —— **release tag 就是
 * VOICEVOX CORE 的版本号**，所以拉清单前先取引擎 `GET /core_versions`，
 * 按 `releases/tags/<coreVersion>` 取该 tag 的 assets；仅当该 tag 不存在
 * （404）才回落 `releases/latest`，并以 `manifestSource` 标记来源。
 * ⚠️ 不能无条件用 latest：实测 core 0.16.0 的引擎装上 latest（0.16.4）才有的
 * `n0.vvm`（需 core ≥0.16.2）后 `GET /speakers` 直接 500、角色枚举整体不可用，
 * 把该文件移出 model/ 即恢复（ADR-0037 决策 5）。
 * asset 形如 `N.vvm` / `nN.vvm` / `sN.vvm`，带 `digest: sha256:...`。
 * 本地盘点：读 `<engine>/vv-engine/model/*.vvm`（桌面版约定），与清单比对出
 * installed / missing / unknown_local 三态。⚠️ **只补缺、永不覆盖**：本地已存在
 * 该文件名一律 `installed`，不因 sha 与清单不同而提供「更新」下载 —— 引擎自带
 * 构建与仓库 asset 字节不同是常态（实测 s0.vvm：编辑器自带 e97971e3… vs
 * core 0.16.0 tag asset 7f9c76d0…，同一 core 版本、不同构建），覆盖自带模型
 * 对用户零收益，且换模型能把引擎 `/speakers` 打挂（ADR-0037 决策 5）。
 *
 * 下载管线与 `packages/jp-nlp/src/dict-install.ts` 同构（流式 fetch + sha256 校验 +
 * 磁盘预检 + 进度回调），但下载函数在包内自带（`download.ts`），不制造包间耦合。
 * 先落 `data/tts-models/` 暂存，校验通过再复制进引擎 `model/`；引擎目录不可写
 * （Program Files 安装）→ 明确报错并引导手动放置（暂存文件保留）。
 *
 * 生效需重启引擎：本进程 spawn 的 → 自动 kill+spawn，**重启后必须健康检查
 * `GET /speakers`**（不是 /version —— 版本错配时 /version 仍 200）；检查失败
 * → 把本次安装/导入的模型移进隔离目录 `data/tts-models/quarantine/`（保留不删，
 * 便于排查）→ 再次重启 → 再检查，据结果返回 `rolled_back` / `engine_broken`。
 * 用户自启的 → 返回 `restart_required`，由 UI 提示 / 提供「代为重启」与
 * 「回滚该模型」（quarantineModel + 同一套重启健康检查）。
 */

import { copyFile, mkdir, readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';

import { availableBytes, downloadToFile, sha256File } from './download.js';
import { TtsError } from './errors.js';
import type { VoicevoxEngineManager } from './engine-manager.js';
import type { VoicevoxEngineClient } from './voicevox-client.js';
import type { FetchLike } from './types.js';

export const DEFAULT_GITHUB_API_BASE = 'https://api.github.com';
export const DEFAULT_VVM_REPO = 'VOICEVOX/voicevox_vvm';
export const DEFAULT_STAGING_DIR = path.join('data', 'tts-models');

/** 暂存文件与安装副本短暂并存的保守倍数。 */
const DISK_SPACE_SAFETY_FACTOR = 2.0;

export interface VvmReleaseAsset {
  /** 如 `0.vvm` / `n0.vvm` / `s1.vvm`。 */
  name: string;
  downloadUrl: string;
  /** release 上标注的字节数（0 = 未知，跳过空间预检）。 */
  size: number;
  /** `digest: sha256:<hex>` 解析出的校验值；release 未带 digest 时为 null。 */
  sha256: string | null;
}

/** 清单来源：按引擎 core 版本匹配到的 tag，或回落的 latest（可能不兼容）。 */
export type VvmManifestSource = 'core-matched' | 'latest-fallback';

export interface VvmManifest {
  /** release tag（如 `0.16.0`）。 */
  tag: string;
  assets: VvmReleaseAsset[];
  /** core-matched = tag 与引擎 core 版本一致；latest-fallback = 未能匹配（UI 据此警示）。 */
  manifestSource: VvmManifestSource;
  /** 匹配所用的引擎 core 版本；引擎离线/未提供时为 null。 */
  engineCoreVersion: string | null;
}

export interface InstalledVvm {
  name: string;
  sha256: string;
}

export type VvmModelState = 'installed' | 'missing' | 'unknown_local';

export interface VvmModelStatus {
  name: string;
  state: VvmModelState;
  /** 清单侧信息（unknown_local 无）。 */
  asset?: VvmReleaseAsset;
  /** 本地文件的实测 sha256（missing 无）。仅供排查，**不参与状态判定**。 */
  installedSha256?: string;
}

export type VvmProgressPhase = 'checking' | 'downloading' | 'verifying' | 'installing' | 'done';

export interface VvmDownloadProgress {
  phase: VvmProgressPhase;
  receivedBytes: number;
  totalBytes: number;
  /** 0-100；totalBytes 未知时为 -1。 */
  percent: number;
}

export interface VvmInstallResult {
  /** 复制进引擎 model/ 的最终路径。 */
  installedPath: string;
  /** 暂存目录里校验过的副本（引擎目录不可写时报错信息会指向它）。 */
  stagingPath: string;
  sha256: string;
  /** false = release 没带 digest，无法校验（照装但调用方应提示）。 */
  verified: boolean;
}

/**
 * 重启引擎的结果（对象形，携带回滚证据供 UI 呈现）：
 * - `restarted`：我们执行的重启成功且 `/speakers` 健康检查通过；
 * - `restart_required`：引擎是用户自启的，我们不动它（UI 提示手动重启 +
 *   提供「回滚该模型」按钮，model 字段即回滚目标）；
 * - `rolled_back`：重启后 `/speakers` 非 200 → 已把本次安装/导入的模型移进
 *   quarantine 并再次重启，`/speakers` 恢复 200；
 * - `engine_broken`：回滚后（或无可回滚模型时）`/speakers` 仍非 200，
 *   需要用户手动处理（quarantinePath / modelDir 供 UI 给出路径）。
 */
export type RestartEngineOutcome =
  | { result: 'restarted' }
  | { result: 'restart_required'; model: string | null }
  | { result: 'rolled_back'; model: string; reason: string; quarantinePath: string }
  | {
      result: 'engine_broken';
      model: string | null;
      reason: string;
      quarantinePath: string | null;
      modelDir: string | null;
    };

export interface RestartEngineOptions {
  mock?: boolean;
  /** 健康检查与回滚判定用它；未提供时跳过健康检查（只重启）。 */
  client?: VoicevoxEngineClient;
  /** 本次安装/导入落进 model/ 的模型（健康检查失败时的自动回滚目标）。 */
  installedModel?: { name: string; modelDir: string } | null;
}

export interface VvmModelManagerOptions {
  fetch?: FetchLike;
  githubApiBase?: string;
  repo?: string;
  /** 下载暂存目录，默认 `data/tts-models/`。 */
  stagingDir?: string;
}

/**
 * 清单与本地盘点的纯比对（无 IO，单测主力）。
 *
 * `installed` 只要求文件名：状态判定不读内容，调用方可以不提供 sha（设置页清单
 * 路径就是这么用的 —— 对 GB 级模型目录算 sha256 会占死主进程事件循环）。
 */
export function compareModels(
  manifest: VvmManifest,
  installed: readonly { name: string; sha256?: string }[]
): VvmModelStatus[] {
  const installedByName = new Map(installed.map((item) => [item.name, item]));
  const manifestNames = new Set(manifest.assets.map((asset) => asset.name));
  const result: VvmModelStatus[] = [];

  for (const asset of manifest.assets) {
    const local = installedByName.get(asset.name);
    if (!local) {
      result.push({ name: asset.name, state: 'missing', asset });
      continue;
    }
    // 本地已存在该文件名 → 一律 installed，sha 不参与判定（只补缺、永不覆盖）：
    // 引擎自带构建与仓库 asset 字节不同是常态（实测 s0.vvm 同 core 版本两种 sha），
    // 「sha 不同 = 可更新」会把仓库版本递给用户覆盖编辑器自带模型（ADR-0037 决策 5）。
    result.push({ name: asset.name, state: 'installed', asset, installedSha256: local.sha256 });
  }

  for (const local of installed) {
    if (!manifestNames.has(local.name)) {
      result.push({ name: local.name, state: 'unknown_local', installedSha256: local.sha256 });
    }
  }
  return result;
}

export class VvmModelManager {
  private readonly fetchImpl: FetchLike;
  private readonly apiBase: string;
  private readonly repo: string;
  readonly stagingDir: string;

  constructor(options: VvmModelManagerOptions = {}) {
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.apiBase = (options.githubApiBase ?? DEFAULT_GITHUB_API_BASE).replace(/\/+$/, '');
    this.repo = options.repo ?? DEFAULT_VVM_REPO;
    this.stagingDir = options.stagingDir ?? DEFAULT_STAGING_DIR;
  }

  /**
   * 拉 release 清单并解析 digest。
   *
   * 提供 `coreVersions`（引擎 `GET /core_versions` 的返回）时按其中的最高
   * core 版本取 `releases/tags/<coreVersion>`（manifestSource = core-matched）；
   * **仅当该 tag 404** 才回落 `releases/latest`（manifestSource = latest-fallback，
   * UI 必须警示可能不兼容）。tag 请求的其他失败（网络/限流/5xx）直接抛，不回落
   * —— 那不是「tag 不存在」的证据，回落会静默换上一份错配清单。
   * `coreVersions` 缺省 / null / 空（引擎离线）时直接取 latest。
   */
  async fetchManifest(options: { coreVersions?: string[] | null } = {}): Promise<VvmManifest> {
    const coreVersion = pickCoreVersion(options.coreVersions);
    if (coreVersion !== null) {
      const tagUrl = `${this.apiBase}/repos/${this.repo}/releases/tags/${encodeURIComponent(coreVersion)}`;
      const tagBody = await this.fetchRelease(tagUrl);
      if (tagBody !== null) {
        const manifest = parseManifest(tagBody);
        return { ...manifest, manifestSource: 'core-matched', engineCoreVersion: coreVersion };
      }
    }
    const latestUrl = `${this.apiBase}/repos/${this.repo}/releases/latest`;
    const latestBody = await this.fetchRelease(latestUrl);
    if (latestBody === null) {
      throw new TtsError('engine_error', `拉取 VVM 清单失败：HTTP 404（${latestUrl}）`);
    }
    const manifest = parseManifest(latestBody);
    return { ...manifest, manifestSource: 'latest-fallback', engineCoreVersion: coreVersion };
  }

  /** GET 一个 release 端点；404 返回 null（供 tag 回落判定），其余异常照抛。 */
  private async fetchRelease(url: string): Promise<unknown | null> {
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'okashi-tts' }
      });
    } catch (error) {
      throw new TtsError('engine_error', `拉取 VVM 清单失败（网络不可达）：${url}`, { cause: error });
    }
    if (response.status === 404) {
      return null;
    }
    if (!response.ok) {
      throw new TtsError('engine_error', `拉取 VVM 清单失败：HTTP ${response.status}（${url}）`);
    }
    try {
      return await response.json();
    } catch (error) {
      throw new TtsError('bad_response', 'VVM 清单不是合法 JSON', { cause: error });
    }
  }

  /**
   * 只列 `<engine>/vv-engine/model/*.vvm` 的文件名（目录不存在视为空）。
   * 状态判定只用文件名；设置页清单走这里，**不读文件字节**。
   */
  async listInstalledModelNames(modelDir: string): Promise<string[]> {
    try {
      const entries = await readdir(modelDir);
      return entries.filter((entry) => entry.toLowerCase().endsWith('.vvm'));
    } catch {
      return [];
    }
  }

  /** 盘点 + 逐个算 sha256（诊断用，代价是读完整个目录；设置页清单不要用）。 */
  async listInstalledModels(modelDir: string): Promise<InstalledVvm[]> {
    const names = await this.listInstalledModelNames(modelDir);
    const result: InstalledVvm[] = [];
    for (const name of names) {
      result.push({ name, sha256: await sha256File(path.join(modelDir, name)) });
    }
    return result;
  }

  /** 清单 + 本地盘点 → 三态（installed / missing / unknown_local）比对。 */
  async getModelStatus(modelDir: string, options: { coreVersions?: string[] | null } = {}): Promise<VvmModelStatus[]> {
    const [manifest, installed] = await Promise.all([this.fetchManifest(options), this.listInstalledModels(modelDir)]);
    return compareModels(manifest, installed);
  }

  /**
   * 下载并安装一个 VVM：磁盘预检 → 流式下载到暂存（.part）→ sha256 校验 →
   * 原子改名 → 复制进引擎 model/。校验失败/下载中断时清理半成品；
   * 引擎目录不可写时暂存文件**保留**，报错信息引导手动复制。
   */
  async installModel(options: {
    asset: VvmReleaseAsset;
    modelDir: string;
    onProgress?: (progress: VvmDownloadProgress) => void;
  }): Promise<VvmInstallResult> {
    const { asset, modelDir } = options;
    const report = (progress: VvmDownloadProgress): void => options.onProgress?.(progress);

    report({ phase: 'checking', receivedBytes: 0, totalBytes: asset.size, percent: -1 });
    await mkdir(this.stagingDir, { recursive: true });

    const estimate = asset.size > 0 ? Math.round(asset.size * DISK_SPACE_SAFETY_FACTOR) : 0;
    const free = await availableBytes(this.stagingDir);
    if (estimate > 0 && free !== null && free < estimate) {
      throw new TtsError(
        'engine_error',
        `磁盘空间不足：安装 ${asset.name} 约需 ${(estimate / 1e6).toFixed(0)}MB，可用 ${(free / 1e6).toFixed(0)}MB（${this.stagingDir}）`
      );
    }

    const stagingPath = path.join(this.stagingDir, asset.name);
    const partialPath = `${stagingPath}.part`;

    let sha256: string;
    try {
      const result = await downloadToFile({
        url: asset.downloadUrl,
        destPath: partialPath,
        fetch: this.fetchImpl,
        onChunk: (received, total) => {
          report({
            phase: 'downloading',
            receivedBytes: received,
            totalBytes: total,
            percent: total > 0 ? Math.min(99, Math.floor((received / total) * 100)) : -1
          });
        }
      });
      sha256 = result.sha256;

      report({ phase: 'verifying', receivedBytes: result.totalBytes, totalBytes: result.totalBytes, percent: 100 });
      if (asset.sha256 && sha256 !== asset.sha256) {
        throw new TtsError(
          'bad_response',
          `sha256 校验失败，已丢弃下载产物：${asset.name}\n  期望 ${asset.sha256}\n  实际 ${sha256}`
        );
      }
      await rename(partialPath, stagingPath);
    } catch (error) {
      // 半成品绝不留下，否则下次会被当成可复用的暂存副本。
      await rm(partialPath, { force: true }).catch(() => undefined);
      throw error;
    }

    report({ phase: 'installing', receivedBytes: asset.size, totalBytes: asset.size, percent: 100 });
    const installedPath = await this.copyIntoModelDir(stagingPath, asset.name, modelDir);

    report({ phase: 'done', receivedBytes: asset.size, totalBytes: asset.size, percent: 100 });
    return { installedPath, stagingPath, sha256, verified: asset.sha256 !== null };
  }

  /** 导入本地 .vvm（第三方角色）：复制进引擎 model/，返回实测 sha256。 */
  async importLocalModel(options: {
    sourcePath: string;
    modelDir: string;
  }): Promise<{ installedPath: string; sha256: string }> {
    const { sourcePath, modelDir } = options;
    if (!sourcePath.toLowerCase().endsWith('.vvm')) {
      throw new TtsError('bad_response', `不是 .vvm 文件：${sourcePath}`);
    }
    const sha256 = await sha256File(sourcePath).catch((error: unknown) => {
      throw new TtsError('bad_response', `读取本地模型失败：${sourcePath}`, { cause: error });
    });
    const installedPath = await this.copyIntoModelDir(sourcePath, path.basename(sourcePath), modelDir);
    return { installedPath, sha256 };
  }

  /** 隔离目录（回滚落点）：`<stagingDir>/quarantine/`，文件保留不删、便于排查。 */
  get quarantineDir(): string {
    return path.join(this.stagingDir, 'quarantine');
  }

  /**
   * 把一个模型文件从引擎 model/ 移进隔离目录（回滚 / 手动摘除共用）。
   * 优先 rename；跨盘（引擎在 D:、工作区在别处）rename 抛 EXDEV → 复制+删除兜底。
   * 同名旧隔离文件先清掉（不挡住回滚）；源文件不存在时报错（调用方要能感知）。
   */
  async quarantineModel(options: { name: string; modelDir: string; quarantineDir?: string }): Promise<string> {
    const quarantineDir = options.quarantineDir ?? this.quarantineDir;
    const sourcePath = path.join(options.modelDir, options.name);
    const destPath = path.join(quarantineDir, options.name);
    await mkdir(quarantineDir, { recursive: true });
    await rm(destPath, { force: true });
    try {
      await rename(sourcePath, destPath);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EXDEV') {
        throw new TtsError('engine_error', `移出模型失败：${sourcePath}`, { cause: error });
      }
      try {
        await copyFile(sourcePath, destPath);
        await rm(sourcePath, { force: true });
      } catch (fallbackError) {
        throw new TtsError('engine_error', `移出模型失败（跨盘复制兜底）：${sourcePath}`, { cause: fallbackError });
      }
    }
    return destPath;
  }

  /**
   * 模型安装后重启引擎：
   * - 用户自启的 → `restart_required`（绝不动它），带本次安装/导入的模型名，
   *   UI 据此提供「回滚该模型」按钮；
   * - 本进程 spawn 的 → kill + 重新 spawn，**随后健康检查 `GET /speakers`**
   *   （不是 /version：版本错配的 .vvm 会让 /speakers 500 而 /version 仍 200）。
   *   检查失败且知道本次装的是哪个模型 → 自动移进 quarantine → 再次重启 →
   *   再检查：恢复 200 → `rolled_back`；仍失败 → `engine_broken`（带路径证据）。
   */
  async restartEngine(
    manager: VoicevoxEngineManager,
    options: RestartEngineOptions = {}
  ): Promise<RestartEngineOutcome> {
    const installedModel = options.installedModel ?? null;
    if (!manager.wasSpawnedByUs()) {
      return { result: 'restart_required', model: installedModel?.name ?? null };
    }
    // 先取身份再停：stopEngine 会清掉 spawn 记录，mock 模式信息必须先留住。
    const mock = manager.getSpawnedInfo()?.mock ?? options.mock ?? false;
    await this.spawnCycle(manager, mock);

    if (!options.client) {
      return { result: 'restarted' };
    }
    const firstCheck = await checkSpeakersHealth(options.client);
    if (firstCheck.ok) {
      return { result: 'restarted' };
    }

    if (!installedModel) {
      return {
        result: 'engine_broken',
        model: null,
        reason: firstCheck.reason,
        quarantinePath: null,
        modelDir: null
      };
    }

    let quarantinePath: string;
    try {
      quarantinePath = await this.quarantineModel({
        name: installedModel.name,
        modelDir: installedModel.modelDir
      });
    } catch (error) {
      return {
        result: 'engine_broken',
        model: installedModel.name,
        reason: `重启后角色枚举异常，且自动移出模型失败：${firstCheck.reason}；${error instanceof Error ? error.message : String(error)}`,
        quarantinePath: null,
        modelDir: installedModel.modelDir
      };
    }

    await this.spawnCycle(manager, mock);
    const secondCheck = await checkSpeakersHealth(options.client);
    if (secondCheck.ok) {
      return {
        result: 'rolled_back',
        model: installedModel.name,
        reason: firstCheck.reason,
        quarantinePath
      };
    }
    return {
      result: 'engine_broken',
      model: installedModel.name,
      reason: `移出 ${installedModel.name} 并重启后角色枚举仍异常：${secondCheck.reason}`,
      quarantinePath,
      modelDir: installedModel.modelDir
    };
  }

  /** 一次完整的 kill + spawn + 轮询上线（重启与回滚后二次重启共用）。 */
  private async spawnCycle(manager: VoicevoxEngineManager, mock: boolean): Promise<void> {
    await manager.stopEngine();
    await manager.ensureRunning({ mock });
  }

  /** 复制进引擎 model/；不可写（Program Files 安装）时明确报错并引导手动放置。 */
  private async copyIntoModelDir(sourcePath: string, fileName: string, modelDir: string): Promise<string> {
    const installedPath = path.join(modelDir, fileName);
    try {
      await mkdir(modelDir, { recursive: true });
      await copyFile(sourcePath, installedPath);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'EACCES' || code === 'EPERM') {
        throw new TtsError(
          'engine_error',
          `引擎模型目录不可写：${modelDir}\n  文件已在 ${sourcePath}，请手动复制进该目录后重启引擎`,
          { cause: error }
        );
      }
      throw error;
    }
    return installedPath;
  }
}

/**
 * 从 `GET /core_versions` 里选出匹配清单用的 core 版本。
 * 口径：多值时取**语义化数值比较的最高值**（接口不保证顺序；也不能按字符串
 * 比 —— 字典序下 `0.9.0` > `0.16.0` 是错的）。空数组/无有效值 → null
 * （调用方回落 `releases/latest` 并标记 latest-fallback）。
 */
export function pickCoreVersion(versions: string[] | null | undefined): string | null {
  let best: string | null = null;
  for (const entry of versions ?? []) {
    if (typeof entry !== 'string') {
      continue;
    }
    const candidate = entry.trim();
    if (!candidate) {
      continue;
    }
    if (best === null || compareCoreVersions(candidate, best) > 0) {
      best = candidate;
    }
  }
  return best;
}

/** 点分数值版本逐段比较（缺段按 0，非数值段按 0；只用于 core 版本选型，不做完整 semver）。 */
export function compareCoreVersions(a: string, b: string): number {
  const segmentsA = a.split('.');
  const segmentsB = b.split('.');
  const length = Math.max(segmentsA.length, segmentsB.length);
  for (let i = 0; i < length; i += 1) {
    const parsedA = Number.parseInt(segmentsA[i] ?? '0', 10);
    const parsedB = Number.parseInt(segmentsB[i] ?? '0', 10);
    const valueA = Number.isNaN(parsedA) ? 0 : parsedA;
    const valueB = Number.isNaN(parsedB) ? 0 : parsedB;
    if (valueA !== valueB) {
      return valueA - valueB;
    }
  }
  return 0;
}

/**
 * `/speakers` 健康探测（重启后判据）。200 且结构可解析才算健康 ——
 * 版本错配的 .vvm 会让 /speakers 500 而 /version 仍 200（实测事故，ADR-0037）。
 */
async function checkSpeakersHealth(
  client: VoicevoxEngineClient
): Promise<{ ok: true } | { ok: false; reason: string }> {
  try {
    await client.speakers();
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

/** 解析 GitHub release JSON → 清单主体（来源字段由 fetchManifest 标注）；结构不符抛 bad_response。 */
function parseManifest(body: unknown): Omit<VvmManifest, 'manifestSource' | 'engineCoreVersion'> {
  if (typeof body !== 'object' || body === null) {
    throw new TtsError('bad_response', 'VVM 清单响应不是对象');
  }
  const raw = body as Record<string, unknown>;
  if (typeof raw.tag_name !== 'string' || !Array.isArray(raw.assets)) {
    throw new TtsError('bad_response', 'VVM 清单缺少 tag_name/assets');
  }
  const assets: VvmReleaseAsset[] = [];
  for (const entry of raw.assets) {
    const rawAsset = entry as Record<string, unknown>;
    if (typeof rawAsset?.name !== 'string' || !rawAsset.name.toLowerCase().endsWith('.vvm')) {
      continue;
    }
    if (typeof rawAsset.browser_download_url !== 'string') {
      throw new TtsError('bad_response', `VVM 清单 ${rawAsset.name} 缺少 browser_download_url`);
    }
    const digest = typeof rawAsset.digest === 'string' ? rawAsset.digest : '';
    const digestMatch = /^sha256:([0-9a-f]{64})$/i.exec(digest);
    assets.push({
      name: rawAsset.name,
      downloadUrl: rawAsset.browser_download_url,
      size: typeof rawAsset.size === 'number' ? rawAsset.size : 0,
      sha256: digestMatch ? digestMatch[1].toLowerCase() : null
    });
  }
  return { tag: raw.tag_name, assets };
}
