/**
 * TTS 服务（主进程侧薄适配）——设置页「语音合成」与朗读端点的数据面。
 *
 * 职责刻意做薄：引擎生命周期 / HTTP / 缓存 / VVM 管理的全部实现都在
 * `@okashi/tts`（Node 独立可运行、零 Electron 依赖）。本模块只负责：
 *   1. 持有 Client / EngineManager / Cache / VvmManager 单例；
 *   2. 设置读写（settings.json `tts` 节，经 workspaceConfig）与运行态装配
 *      （手填引擎路径变化时重建 Manager，不让一个改过的配置继续驱旧路径）；
 *   3. 模型安装进度的内存态（与 dictionaryAssets 同一种形态，进度由
 *      `GET /api/tts/models` 轮询，不引入第二套进度机制）。
 *
 * 依赖顺序：与 `searchRuntime` 同级，只被 `server/apiServer.ts` 引用，
 * 不进入既有依赖链（见 apps/desktop/AGENTS.md「新增 main/ 子模块时的约束」）。
 */

import path from 'node:path';
import { stat } from 'node:fs/promises';

import {
  TtsCache,
  TtsError,
  VoicevoxEngineClient,
  VoicevoxEngineManager,
  VoicevoxTtsEngine,
  VvmModelManager,
  compareModels,
  pickCoreVersion,
  voicevoxCacheKey,
  vvmCharactersForFile,
  type Voice,
  type VvmDownloadProgress
} from '@okashi/tts';

import type {
  TtsManifestSource,
  TtsModelInfo,
  TtsModelInstallProgress,
  TtsModelRestartResponse,
  TtsModelsResponse,
  TtsStatus,
  TtsVoicesResponse
} from '@shared/types/tts.js';
import { findWorkspaceRoot, readTtsSettings } from './workspaceConfig.js';

/** 一次装配（client/manager/engine 三件套），手填路径是它的缓存键。 */
interface TtsRuntime {
  /** 归一化后的手填路径（'' = 自动探测）。 */
  manualPath: string;
  client: VoicevoxEngineClient;
  manager: VoicevoxEngineManager;
  engine: VoicevoxTtsEngine;
  /**
   * 引擎版本备忘（`GET /version` 的最近一次成功读数）。缓存键的 engine 维度
   * 用它（口径 `voicevox:<引擎版本>`，ADR-0037 决策 6），speak 不为构键新增
   * 网络往返；观测到离线/重启时清零（引擎可能被换掉，旧版本号不可再信）。
   */
  engineVersion: string | null;
}

let runtime: TtsRuntime | null = null;
let cache: TtsCache | null = null;
let vvmManager: VvmModelManager | null = null;
/** 并发闸：并发调用共用同一次构建，杜绝双 spawn（不是任务句柄抽象，ADR-0037 决策 5）。 */
let runtimeInflight: Promise<TtsRuntime> | null = null;

/** 当前装配；手填路径变了就重建 —— 重建前回收旧 Manager spawn 的引擎（用户自启的 stopEngine 会拒绝，绝不误杀）。 */
async function getRuntime(): Promise<TtsRuntime> {
  const settings = await readTtsSettings();
  const manualPath = settings.enginePath.trim();
  if (runtime && runtime.manualPath === manualPath) {
    return runtime;
  }
  if (runtimeInflight) {
    return runtimeInflight;
  }
  runtimeInflight = (async () => {
    const next = buildRuntime(manualPath);
    const prev = runtime;
    // 先换后停：stopEngine 最长 10s，先停后换会让这期间的所有 TTS 请求无处可去。
    runtime = next;
    if (prev && prev !== next) {
      await stopQuietly(prev.manager);
    }
    return next;
  })().finally(() => {
    runtimeInflight = null;
  });
  return runtimeInflight;
}

function buildRuntime(manualPath: string): TtsRuntime {
  const client = new VoicevoxEngineClient();
  const manager = new VoicevoxEngineManager({ client, manualPath: manualPath || undefined });
  return {
    manualPath,
    client,
    manager,
    engine: new VoicevoxTtsEngine({ manager, client }),
    engineVersion: null
  };
}

/** 停旧引擎失败不得阻塞新装配：一次引擎卡死不能让 TTS 整体不可用。 */
async function stopQuietly(manager: VoicevoxEngineManager): Promise<void> {
  try {
    await manager.stopEngine();
  } catch (error) {
    console.error('[tts] 停止旧引擎失败（不阻塞新装配）：', error);
  }
}

async function getCache(): Promise<TtsCache> {
  if (!cache) {
    const root = await findWorkspaceRoot(process.cwd());
    cache = new TtsCache({ dir: path.resolve(root, 'data', 'tts-cache') });
  }
  return cache;
}

async function getVvmManager(): Promise<VvmModelManager> {
  if (!vvmManager) {
    const root = await findWorkspaceRoot(process.cwd());
    vvmManager = new VvmModelManager({ stagingDir: path.resolve(root, 'data', 'tts-models') });
  }
  return vvmManager;
}

/** `GET /api/tts/status`：三态 + 版本 + spawn 归属 + 解析出的路径。 */
export async function getStatus(): Promise<TtsStatus> {
  const rt = await getRuntime();
  const resolution = rt.manager.resolveEnginePath();
  let state: TtsStatus['state'];
  let version: string | null = null;
  if (!resolution) {
    state = 'not_installed';
    rt.engineVersion = null;
  } else {
    try {
      version = await rt.client.version();
      rt.engineVersion = version;
      state = 'online';
    } catch {
      rt.engineVersion = null;
      state = 'offline';
    }
  }
  return {
    state,
    version,
    spawnedByUs: rt.manager.wasSpawnedByUs(),
    enginePath: resolution?.exePath ?? null,
    enginePathSource: resolution?.source ?? null
  };
}

/** `GET /api/tts/voices`：角色级清单；引擎离线返回空 + 状态（不炸设置页）。 */
export async function listVoices(): Promise<TtsVoicesResponse> {
  const rt = await getRuntime();
  try {
    const voices = await rt.engine.listVoices();
    return { state: 'online', voices: voices.map(toSharedVoice) };
  } catch (error) {
    if (error instanceof TtsError && error.kind === 'engine_offline') {
      return { state: rt.manager.resolveEnginePath() ? 'offline' : 'not_installed', voices: [] };
    }
    throw error;
  }
}

/**
 * `POST /api/tts/speak`：缓存命中直发，未命中走合成。
 * 声线/语速来自 settings.json；voiceId 空或失效时取清单第一个角色
 * （PRD：默认 = 首次连上引擎时 `/speakers` 第一个角色）。
 * `kind` 只影响调用方传什么文本（word = reading 假名 / line = 原文），
 * 合成与缓存键不含 kind —— 同文本同声线同语速即同一份音频。
 * 缓存键的 engine 维度 = `voicevox:<引擎版本>`（与 CLI 共用
 * `voicevoxCacheKey`，ADR-0037 决策 6）—— 不是角色 UUID：引擎升级必须
 * 让旧缓存失效，且两端同键共用同一份缓存文件。
 */
export async function speak(text: string): Promise<Buffer> {
  const rt = await getRuntime();
  const settings = await readTtsSettings();
  let voices: Voice[];
  try {
    voices = await rt.engine.listVoices();
  } catch (error) {
    if (error instanceof TtsError && error.kind === 'engine_offline') {
      // 引擎离线过：版本备忘不可再信（期间引擎可能被换掉/升级）。
      rt.engineVersion = null;
    }
    throw error;
  }
  const voice = voices.find((item) => item.id === settings.voiceId) ?? voices[0];
  if (!voice) {
    throw new TtsError('engine_error', '引擎没有可用声线');
  }
  const engineVersion = await engineVersionForCacheKey(rt);
  const key = voicevoxCacheKey({
    engineVersion,
    speakerId: voice.styleId,
    speed: settings.speed,
    text
  });
  const ttsCache = await getCache();
  const hit = await ttsCache.get(key);
  if (hit) {
    return hit;
  }
  const wav = await rt.engine.synthesize({ text, voiceId: voice.id, speed: settings.speed });
  await ttsCache.set(key, wav);
  return wav;
}

let startInflight: Promise<TtsStatus> | null = null;

/** `POST /api/tts/engine/start`：代启动（spawn + 轮询上线），返回启动后的状态快照。 */
export async function startEngine(): Promise<TtsStatus> {
  // 并发闸：两个并发代启动会在同一 manager 上双 ensureRunning → 双 spawn，
  // 第二个覆盖 spawn 身份，第一个 child 句柄永久丢失（本次会话内无法再回收）。
  if (startInflight) {
    return startInflight;
  }
  startInflight = (async () => {
    const rt = await getRuntime();
    await rt.manager.ensureRunning();
    return getStatus();
  })().finally(() => {
    startInflight = null;
  });
  return startInflight;
}

/**
 * 退出编排入口（main/index.ts 的 before-quit 闸门 / apiServer 的 SIGINT·SIGTERM
 * best-effort）：停掉本进程 spawn 的引擎。用户自启的引擎 stopEngine 返回 false
 * 且不动手，绝不误杀。幂等：先摘掉 runtime 引用再停，重复/并发调用直接空转；
 * 任何异常都吞掉记日志（退出路径不得抛）。
 */
export async function shutdownTts(): Promise<void> {
  const rt = runtime;
  if (!rt) {
    return;
  }
  runtime = null;
  try {
    await rt.manager.stopEngine();
  } catch (error) {
    console.error('[tts] 退出时停止引擎失败：', error);
  }
}

// ---------------------------------------------------------------------------
// VVM 模型管理
// ---------------------------------------------------------------------------

/** 模型安装任务的内存态（同一时刻只允许一个；与词典下载同一模式）。 */
let installState: TtsModelInstallProgress | null = null;

/**
 * 最近一次安装/导入落进引擎 model/ 的模型 —— 重启后 `/speakers` 健康检查失败时
 * 的自动回滚目标，也是 `restart_required` 分支里 UI「回滚该模型」按钮的素材。
 * 重启成功消费掉（或手动回滚）后清空。
 */
let lastInstalledModel: { name: string; modelDir: string } | null = null;

/**
 * 模型清单快照缓存。`GET /api/tts/models` 同时是安装进度的轮询端点，
 * 但每次轮询都重算「GitHub 清单 + 本地 ~2.6GB .vvm 逐个 sha256」既慢又会
 * 烧穿 GitHub 未认证限额（60 次/小时）——轮询期间真正变化的只有
 * `installState` 与引擎在线态，所以清单比对结果按 TTL 缓存（默认 30s），
 * 并在安装完成 / 本地导入 / 回滚后主动失效。
 *
 * ⚠️ 缓存键必须带**引擎 core 版本**：清单按 `releases/tags/<coreVersion>` 选取，
 * 而引擎重启后 core 版本可能变（用户换了引擎）—— 键不含它就会拿旧 core 的
 * 清单继续比对新引擎。coreKey = ''（引擎离线/探测失败）也是一个独立键。
 */
interface ModelsSnapshotCache {
  fetchedAt: number;
  modelDir: string;
  coreKey: string;
  manifestTag: string | null;
  manifestSource: TtsManifestSource | null;
  engineCoreVersion: string | null;
  models: TtsModelInfo[];
  error: string | null;
}

const MODELS_CACHE_TTL_MS = 30_000;
let modelsCache: ModelsSnapshotCache | null = null;

function invalidateModelsCache(): void {
  modelsCache = null;
}

export function isInstalling(): boolean {
  return installState?.running === true;
}

/** `GET /api/tts/models`：三态清单 + 安装进度快照（清单按引擎 core 版本选 tag）。 */
export async function getModels(): Promise<TtsModelsResponse> {
  const rt = await getRuntime();
  const resolution = rt.manager.resolveEnginePath();
  if (!resolution) {
    modelsCache = null;
    return {
      engineState: 'not_installed',
      manifestTag: null,
      manifestSource: null,
      engineCoreVersion: null,
      models: [],
      install: installState,
      error: null
    };
  }

  const engineState = await currentEngineState(rt);
  const coreVersions = engineState === 'online' ? await probeCoreVersions(rt) : null;
  const snapshot = await getModelsSnapshot(resolution.modelDir, coreVersions);
  return {
    engineState,
    manifestTag: snapshot.manifestTag,
    manifestSource: snapshot.manifestSource,
    engineCoreVersion: snapshot.engineCoreVersion,
    models: snapshot.models,
    install: installState,
    error: snapshot.error
  };
}

async function getModelsSnapshot(modelDir: string, coreVersions: string[] | null): Promise<ModelsSnapshotCache> {
  const coreKey = coreVersions ? coreVersions.join(',') : '';
  if (
    modelsCache &&
    modelsCache.modelDir === modelDir &&
    modelsCache.coreKey === coreKey &&
    Date.now() - modelsCache.fetchedAt < MODELS_CACHE_TTL_MS
  ) {
    return modelsCache;
  }
  const vvm = await getVvmManager();
  let snapshot: ModelsSnapshotCache;
  try {
    // ⚠️ 本地盘点只读文件名：三态判定不依赖文件内容，sha 也不参与判定。
    // 对 GB 级 model/（实机 26 个模型 ~1.65GB）逐个算 sha256 会把 Electron 主进程
    // 事件循环占死十几秒，设置页滚动/窗口输入随之卡顿（2026-11-03 实测）。
    // 响应里的 installedSha256 因此恒为 null（渲染层未使用）。
    const [manifest, installedNames] = await Promise.all([
      vvm.fetchManifest({ coreVersions }),
      vvm.listInstalledModelNames(modelDir)
    ]);
    const models: TtsModelInfo[] = [];
    for (const item of compareModels(
      manifest,
      installedNames.map((name) => ({ name }))
    )) {
      let sizeBytes = item.asset?.size ?? 0;
      if (sizeBytes === 0 && item.state !== 'missing') {
        // 清单里没有该文件（unknown_local）或 release 未标大小：取本地实际大小，
        // 别把「未知」当 0 B 报出去（实机复验的展示瑕疵）。stat 失败保持 0。
        sizeBytes = await localFileSize(path.join(modelDir, item.name));
      }
      models.push({
        name: item.name,
        state: item.state,
        sizeBytes,
        sha256: item.asset?.sha256 ?? null,
        installedSha256: item.installedSha256 ?? null,
        // 官方 README 映射是 best-effort 标签：表外文件为空数组，不参与状态判定。
        characters: vvmCharactersForFile(item.name)
      });
    }
    snapshot = {
      fetchedAt: Date.now(),
      modelDir,
      coreKey,
      manifestTag: manifest.tag,
      manifestSource: manifest.manifestSource,
      engineCoreVersion: manifest.engineCoreVersion,
      models,
      error: null
    };
  } catch (error) {
    // 清单拉取失败（网络不可达）不炸端点：仍然返回本地盘点，界面才能显示
    // 「已安装 N 个模型」与诊断明细。没有清单 → 无法判 missing / 版本匹配，
    // 本地文件一律标 unknown_local（「清单外」），错误信息随响应返回。
    const message = error instanceof Error ? error.message : String(error);
    const installedNames = (await vvm.listInstalledModelNames(modelDir)).sort();
    snapshot = {
      fetchedAt: Date.now(),
      modelDir,
      coreKey,
      manifestTag: null,
      manifestSource: null,
      engineCoreVersion: pickCoreVersion(coreVersions),
      models: await Promise.all(
        installedNames.map(async (name) => ({
          name,
          state: 'unknown_local' as const,
          sizeBytes: await localFileSize(path.join(modelDir, name)),
          sha256: null,
          installedSha256: null,
          characters: vvmCharactersForFile(name)
        }))
      ),
      error: message
    };
  }
  modelsCache = snapshot;
  return snapshot;
}

/**
 * `POST /api/tts/models/install`：启动下载安装（立即返回，进度轮询）。
 * 错误记进 `installState.error` 而不是抛给 HTTP 层 —— 下载是长任务，
 * 失败原因要能留在界面上（与 dictionaryAssets 同一理由）。
 */
export function startModelInstall(name: string): { started: boolean; reason?: string } {
  if (isInstalling()) {
    return { started: false, reason: '已有模型安装任务在进行中，请等它结束。' };
  }
  installState = {
    name,
    running: true,
    phase: 'checking',
    percent: -1,
    receivedBytes: 0,
    totalBytes: 0,
    error: null
  };

  void (async () => {
    const state = installState;
    if (!state) {
      return;
    }
    try {
      const rt = await getRuntime();
      const resolution = rt.manager.resolveEnginePath();
      if (!resolution) {
        throw new TtsError('engine_offline', '未找到 VOICEVOX 引擎安装，无法安装模型');
      }
      const vvm = await getVvmManager();
      // 清单必须按引擎 core 版本选 tag：latest 会给出需要更高 core 的模型
      // （实测 n0.vvm 装到 core 0.16.0 上直接打挂 /speakers，ADR-0037 决策 5）。
      const coreVersions = await probeCoreVersions(rt);
      const manifest = await vvm.fetchManifest({ coreVersions });
      const asset = manifest.assets.find((item) => item.name === name);
      if (!asset) {
        throw new TtsError('bad_response', `官方清单中不存在模型：${name}`);
      }
      const onProgress = (progress: VvmDownloadProgress): void => {
        state.phase = progress.phase;
        state.percent = progress.percent;
        state.receivedBytes = progress.receivedBytes;
        state.totalBytes = progress.totalBytes;
      };
      const result = await vvm.installModel({ asset, modelDir: resolution.modelDir, onProgress });
      state.phase = 'done';
      state.percent = 100;
      if (!result.verified) {
        console.warn(`[tts] ${name} 的 release 未带 digest，未做 sha256 校验（实测值：${result.sha256}）`);
      }
      // 记住回滚目标：重启后 /speakers 健康检查失败时自动把它移进 quarantine。
      lastInstalledModel = { name, modelDir: resolution.modelDir };
      // 安装改变了 model/ 内容：清单快照立即失效，下一次轮询重新比对。
      invalidateModelsCache();
    } catch (error) {
      state.error = error instanceof Error ? error.message : String(error);
      console.error(`[tts] 模型 ${name} 安装失败：`, error);
    } finally {
      state.running = false;
    }
  })();

  return { started: true };
}

/** `POST /api/tts/models/import`：导入本地 .vvm（同步小任务，直接返回结果）。 */
export async function importModel(sourcePath: string): Promise<{ installedPath: string; sha256: string }> {
  const rt = await getRuntime();
  const resolution = rt.manager.resolveEnginePath();
  if (!resolution) {
    throw new TtsError('engine_offline', '未找到 VOICEVOX 引擎安装，无法导入模型');
  }
  const vvm = await getVvmManager();
  const result = await vvm.importLocalModel({ sourcePath, modelDir: resolution.modelDir });
  // 第三方 .vvm 无官方清单可校验，重启后健康检查失败同样走自动回滚。
  lastInstalledModel = { name: path.basename(result.installedPath), modelDir: resolution.modelDir };
  invalidateModelsCache();
  return result;
}

/**
 * `POST /api/tts/models/restart-engine`：本进程 spawn 的自动重启（随后
 * `/speakers` 健康检查，失败自动回滚到 quarantine），否则回 restart_required
 * （带模型名，UI 提供「回滚该模型」按钮）。
 */
export async function restartEngine(): Promise<TtsModelRestartResponse> {
  const rt = await getRuntime();
  const vvm = await getVvmManager();
  const target = lastInstalledModel;
  const outcome = await vvm.restartEngine(rt.manager, { client: rt.client, installedModel: target });
  // 引擎进程被替换过：版本备忘清零，下次构键/探测重新取。
  rt.engineVersion = null;
  if (outcome.result !== 'restart_required') {
    // 我们执行的重启消费掉回滚目标（后续手动回滚走 rollbackModel）。
    lastInstalledModel = null;
  }
  if (outcome.result === 'rolled_back' || outcome.result === 'engine_broken') {
    // 回滚改变了 model/ 内容：快照失效，下一次轮询重新盘点；
    // 安装快照对应的模型已被移出，「已安装待重启」的提示不再成立。
    invalidateModelsCache();
    installState = null;
  }
  switch (outcome.result) {
    case 'restarted':
      return { result: 'restarted', model: target?.name ?? null, reason: null, quarantinePath: null, modelDir: null };
    case 'restart_required':
      return {
        result: 'restart_required',
        model: target?.name ?? null,
        reason: null,
        quarantinePath: null,
        modelDir: target?.modelDir ?? null
      };
    case 'rolled_back':
      return {
        result: 'rolled_back',
        model: outcome.model,
        reason: outcome.reason,
        quarantinePath: outcome.quarantinePath,
        modelDir: target?.modelDir ?? null
      };
    case 'engine_broken':
      return {
        result: 'engine_broken',
        model: outcome.model,
        reason: outcome.reason,
        quarantinePath: outcome.quarantinePath,
        modelDir: outcome.modelDir ?? target?.modelDir ?? null
      };
  }
}

/**
 * `POST /api/tts/models/rollback`：把 model/ 里的一个 .vvm 移进
 * `data/tts-models/quarantine/`（保留不删）。引擎是本进程 spawn 的 → 顺带
 * 重启并做 `/speakers` 健康检查；用户自启的 → 返回 restart_required 请用户
 * 手动重启验证。给「用户自己重启引擎后发现角色列表异常」的恢复路径用。
 */
export async function rollbackModel(name: string): Promise<TtsModelRestartResponse> {
  const rt = await getRuntime();
  const resolution = rt.manager.resolveEnginePath();
  if (!resolution) {
    throw new TtsError('engine_offline', '未找到 VOICEVOX 引擎安装，无法回滚模型');
  }
  const vvm = await getVvmManager();
  const quarantinePath = await vvm.quarantineModel({ name, modelDir: resolution.modelDir });
  if (lastInstalledModel?.name === name) {
    lastInstalledModel = null;
  }
  // 被回滚的模型可能正是最近一次安装任务的产物：清掉「已安装待重启」快照。
  if (installState?.name === name) {
    installState = null;
  }
  invalidateModelsCache();

  if (!rt.manager.wasSpawnedByUs()) {
    return {
      result: 'restart_required',
      model: name,
      reason: `已把 ${name} 移到隔离目录，请手动重启引擎后确认角色列表恢复`,
      quarantinePath,
      modelDir: resolution.modelDir
    };
  }
  const outcome = await vvm.restartEngine(rt.manager, { client: rt.client });
  // 引擎进程被替换过：版本备忘清零，下次构键/探测重新取。
  rt.engineVersion = null;
  if (outcome.result === 'engine_broken') {
    return {
      result: 'engine_broken',
      model: name,
      reason: outcome.reason,
      quarantinePath,
      modelDir: resolution.modelDir
    };
  }
  // restarted（无回滚目标的健康重启）在这里的语义就是「移出后引擎恢复健康」。
  return { result: 'rolled_back', model: name, reason: null, quarantinePath, modelDir: resolution.modelDir };
}

/** `POST /api/tts/cache/clear`。 */
export async function clearCache(): Promise<number> {
  const ttsCache = await getCache();
  return ttsCache.clear();
}

// ---------------------------------------------------------------------------
// 内部工具
// ---------------------------------------------------------------------------

async function currentEngineState(rt: TtsRuntime): Promise<TtsStatus['state']> {
  try {
    const version = await rt.client.version();
    rt.engineVersion = version;
    return 'online';
  } catch {
    rt.engineVersion = null;
    return 'offline';
  }
}

/**
 * 缓存键用的引擎版本：优先复用 status 探测记下的备忘（不新增网络往返）；
 * 本进程还没探过就现取一次 —— 调用点保证引擎在线（离线不该走到合成路径）。
 */
async function engineVersionForCacheKey(rt: TtsRuntime): Promise<string> {
  if (rt.engineVersion === null) {
    rt.engineVersion = await rt.client.version();
  }
  return rt.engineVersion;
}

/** 本地文件实际字节数；不存在/不可读回 0（渲染侧对 0 按「大小未知」处理）。 */
async function localFileSize(filePath: string): Promise<number> {
  try {
    return (await stat(filePath)).size;
  } catch {
    return 0;
  }
}

/**
 * 引擎 `GET /core_versions` 探测：离线/结构异常一律回 null（调用方回落
 * `releases/latest` 并标记 latest-fallback，UI 警示可能不兼容）。
 */
async function probeCoreVersions(rt: TtsRuntime): Promise<string[] | null> {
  try {
    const versions = await rt.client.getCoreVersions();
    return versions.length > 0 ? versions : null;
  } catch {
    return null;
  }
}

function toSharedVoice(voice: Voice): TtsVoicesResponse['voices'][number] {
  return {
    id: voice.id,
    name: voice.name,
    styleId: voice.styleId,
    styleName: voice.styleName,
    speakerUuid: voice.speakerUuid
  };
}
