import { computed, onUnmounted, ref } from 'vue';

import type {
  TtsCacheClearResponse,
  TtsModelRestartResponse,
  TtsModelsResponse,
  TtsStatus,
  TtsVoice,
  TtsVoicesResponse
} from '@shared/types/tts.js';

const API_BASE = 'http://localhost:3001/api/tts';
const POLL_INTERVAL_MS = 1000;
/**
 * 「动作后」状态刷新的收敛期限：与 EngineManager 的 spawn 轮询上限一致
 * （DEFAULT_START_TIMEOUT_MS = 30s，实测冷启动 ~1s）。收敛式设计（轮询到
 * online 或超时才收工），不是固定 sleep 后取一次样 —— 见 change-log/0.32.2.md。
 */
const STATUS_CONVERGE_TIMEOUT_MS = 30_000;

/** 读错误正文的 `{ error }` 字段（ttsHandlers 的错误形状），失败时回退到 HTTP 状态码。 */
const readErrorMessage = async (response: Response): Promise<string> => {
  const payload = (await response.json().catch(() => null)) as { error?: string } | null;
  return payload?.error ?? `HTTP ${response.status}`;
};

/**
 * 设置页「语音合成」section 的引擎 / 声线 / VVM 模型 / 缓存数据。
 *
 * 长任务（VVM 下载 60–130MB）的进度机制与分词词典下载**刻意同构**：
 * 「POST 起任务 + 定时轮询状态端点（`GET /api/tts/models` 内嵌 install 快照）」，
 * 不引入 SSE/WebSocket。轮询只在确实有安装在跑时开启，结束即停。
 *
 * TTS 设置本体（enginePath / voiceId / speed）**不在这里** —— 它们随 `/api/settings`
 * 下发、归 `useSettings` 所有，本模块只管引擎侧的运行时状态（与 useDictionaries /
 * useTokenizerDictionaries 对设置页子面板的分工一致）。
 */
export function useTtsEngine() {
  const status = ref<TtsStatus | null>(null);
  const voices = ref<TtsVoice[]>([]);
  const models = ref<TtsModelsResponse | null>(null);

  const isLoadingModels = ref(false);
  const isStartingEngine = ref(false);
  const isRestartingEngine = ref(false);
  const isRollingBack = ref(false);
  const isImporting = ref(false);
  const isClearingCache = ref(false);
  /** 清空缓存的结果（已删除文件数）；null = 尚未点过。 */
  const cacheClearedCount = ref<number | null>(null);
  /** 本地导入成功后待重启生效的模型名（下载完成的提示直接读 install 快照，不需要这份）。 */
  const importedPendingRestart = ref<string | null>(null);
  /**
   * 最近一次重启/回滚的完整结果（rolled_back / engine_broken / restart_required
   * 需要持续可见的路径证据与「回滚该模型」按钮，不能被后续操作清掉的 notice 承载）。
   */
  const lastRestartOutcome = ref<TtsModelRestartResponse | null>(null);
  const error = ref('');
  const notice = ref('');

  let pollTimer: number | null = null;

  const stopPolling = (): void => {
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
  };

  // ── 收敛式状态刷新（动作后 / 挂载时专用，非常驻）──────────────────────────
  // 世代号：新动作取代旧循环；卸载时递增使在飞的循环退出。
  let statusWatchGeneration = 0;
  let statusWatchTimer: number | null = null;
  let statusWatchResolve: (() => void) | null = null;

  const cancelStatusWatch = (): void => {
    statusWatchGeneration += 1;
    if (statusWatchTimer !== null) {
      window.clearTimeout(statusWatchTimer);
      statusWatchTimer = null;
    }
    if (statusWatchResolve !== null) {
      const resolve = statusWatchResolve;
      statusWatchResolve = null;
      resolve();
    }
  };

  const sleepCancellable = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      statusWatchResolve = resolve;
      statusWatchTimer = window.setTimeout(() => {
        statusWatchTimer = null;
        statusWatchResolve = null;
        resolve();
      }, ms);
    });

  const applyModelsPayload = (payload: TtsModelsResponse): void => {
    const wasInstallRunning = models.value?.install?.running === true;
    models.value = payload;
    if (payload.install?.running) {
      startPolling();
    } else {
      stopPolling();
      if (wasInstallRunning) {
        // 安装任务刚结束（done 或 error）：models/install 也属「动作完成后必须
        // 重新探测」清单 —— 下载是分钟级长任务，期间引擎可能被重启/杀掉，
        // 结束时重探一次 status（安装本身不动引擎进程，单次探测即可）。
        void loadStatus();
      }
    }
  };

  const loadModels = async (options?: { silent?: boolean }): Promise<void> => {
    if (!options?.silent) {
      isLoadingModels.value = true;
    }
    try {
      const response = await fetch(`${API_BASE}/models`);
      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }
      applyModelsPayload((await response.json()) as TtsModelsResponse);
    } catch (loadError) {
      if (!options?.silent) {
        error.value = `读取模型清单失败: ${loadError instanceof Error ? loadError.message : '未知错误'}`;
      }
    } finally {
      isLoadingModels.value = false;
    }
  };

  const startPolling = (): void => {
    if (pollTimer !== null) {
      return;
    }
    pollTimer = window.setInterval(() => {
      void loadModels({ silent: true });
    }, POLL_INTERVAL_MS);
  };

  const loadVoices = async (): Promise<void> => {
    try {
      const response = await fetch(`${API_BASE}/voices`);
      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }
      const payload = (await response.json()) as TtsVoicesResponse;
      voices.value = payload.voices;
    } catch {
      voices.value = [];
    }
  };

  const loadStatus = async (): Promise<void> => {
    try {
      const response = await fetch(`${API_BASE}/status`);
      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }
      status.value = (await response.json()) as TtsStatus;
      if (status.value.state === 'online') {
        await loadVoices();
      } else {
        voices.value = [];
      }
    } catch (loadError) {
      error.value = `读取引擎状态失败: ${loadError instanceof Error ? loadError.message : '未知错误'}`;
    }
  };

  /**
   * 收敛式刷新：立即探测一次 status，之后每秒重探，直到 online 或 30s 超时；
   * 收口（无论 online 还是超时离线）再刷新一次 models —— 引擎上线后 core 版本
   * 才可探测，清单会从 latest-fallback 换成 core-matched（下载解禁也随之更新）。
   *
   * 只在「会改变引擎进程状态的动作后」与「挂载时」调用；有界（30s）、可被新
   * 动作取代（世代号）、卸载即停 —— **不是常驻定时器**，别拿它做每秒心跳。
   * 修的实机缺陷：重启过程中引擎短暂离线时被单次取样到，之后 status 与 models
   * 都停在旧快照（引擎实际已恢复在线，设置页仍显示「未运行」）。
   */
  const refreshUntilConverged = async (): Promise<void> => {
    const generation = ++statusWatchGeneration;
    const deadline = Date.now() + STATUS_CONVERGE_TIMEOUT_MS;
    for (;;) {
      await loadStatus();
      if (generation !== statusWatchGeneration) {
        return;
      }
      if (status.value?.state === 'online' || Date.now() >= deadline) {
        await loadModels({ silent: true });
        return;
      }
      await sleepCancellable(POLL_INTERVAL_MS);
      if (generation !== statusWatchGeneration) {
        return;
      }
    }
  };

  /**
   * 进入 section 时的一次性加载（组件 onMounted 调用）。
   * status 走收敛式刷新：section 可能在引擎重启中途被重新挂载（旧实例的刷新
   * 随卸载作废），单次取样会停在「短暂离线」的旧快照上。
   */
  const loadAll = async (): Promise<void> => {
    error.value = '';
    await Promise.all([refreshUntilConverged(), loadModels()]);
  };

  const startEngine = async (): Promise<void> => {
    if (isStartingEngine.value) {
      return;
    }
    isStartingEngine.value = true;
    error.value = '';
    notice.value = '';
    try {
      const response = await fetch(`${API_BASE}/engine/start`, { method: 'POST' });
      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }
      status.value = (await response.json()) as TtsStatus;
      if (status.value.state === 'online') {
        notice.value = '引擎已启动';
        await loadVoices();
        // 引擎上线后 core 版本才可探测：清单要按 core 匹配 tag 重取
        //（latest-fallback 的下载禁用也随之解除）。
        await loadModels({ silent: true });
      } else {
        // ensureRunning 理论上等到 /version 才回包；仍未在线的少数路径
        // 收敛式重探，而不是就此停在离线快照。
        void refreshUntilConverged();
      }
    } catch (startError) {
      error.value = `启动引擎失败: ${startError instanceof Error ? startError.message : '未知错误'}`;
    } finally {
      isStartingEngine.value = false;
    }
  };

  const installModel = async (name: string): Promise<void> => {
    error.value = '';
    notice.value = '';
    lastRestartOutcome.value = null;
    try {
      const response = await fetch(`${API_BASE}/models/install`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name })
      });
      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }
      // 立即回读一次，让 install 快照（running）与轮询就位。
      await loadModels({ silent: true });
    } catch (installError) {
      error.value = `下载模型失败: ${installError instanceof Error ? installError.message : '未知错误'}`;
    }
  };

  const importModel = async (): Promise<void> => {
    if (isImporting.value) {
      return;
    }
    if (!window.okashi?.pickVvmModelFile) {
      error.value = '当前模式不支持系统文件选择，请在桌面应用中使用该功能';
      return;
    }
    isImporting.value = true;
    error.value = '';
    notice.value = '';
    lastRestartOutcome.value = null;
    try {
      const selectedPath = await window.okashi.pickVvmModelFile();
      if (!selectedPath) {
        return;
      }
      const response = await fetch(`${API_BASE}/models/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: selectedPath })
      });
      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }
      importedPendingRestart.value = selectedPath.split(/[\\/]/).pop() ?? selectedPath;
      await loadModels({ silent: true });
      // 导入不动引擎进程，但它属「动作完成后必须重新探测」清单：单次重探即可。
      void loadStatus();
    } catch (importError) {
      error.value = `导入模型失败: ${importError instanceof Error ? importError.message : '未知错误'}`;
    } finally {
      isImporting.value = false;
    }
  };

  /**
   * 重启/回滚结果 → 文案。rolled_back / engine_broken **必须显式呈现**
   * （模型与引擎 core 版本不兼容不是静默成功的事），完整结果同时存进
   * `lastRestartOutcome` 供面板渲染带路径证据的持久横幅。
   */
  const applyRestartOutcome = (payload: TtsModelRestartResponse): void => {
    lastRestartOutcome.value = payload;
    switch (payload.result) {
      case 'restarted':
        notice.value = '引擎已重启，新模型生效';
        importedPendingRestart.value = null;
        break;
      case 'restart_required':
        notice.value = payload.model
          ? `请手动重启 VOICEVOX 引擎，「${payload.model}」才会生效。重启后若角色列表异常（引擎 /speakers 报错），回到本页点「回滚该模型」把它移出并恢复。`
          : '请手动重启 VOICEVOX 引擎，新模型才会生效';
        break;
      case 'rolled_back':
        notice.value = `模型「${payload.model}」与引擎 core 版本不兼容（角色枚举异常），已自动移出并重启引擎恢复。文件保留在隔离目录：${payload.quarantinePath ?? 'data/tts-models/quarantine'}`;
        importedPendingRestart.value = null;
        break;
      case 'engine_broken':
        error.value = `引擎角色枚举（/speakers）异常且无法自动恢复，需要手动处理：确认引擎 model 目录（${payload.modelDir ?? '未知'}）里没有与 core 版本不兼容的 .vvm 后重启引擎。已隔离文件：${payload.quarantinePath ?? '（无）'}${payload.reason ? `；原因：${payload.reason}` : ''}`;
        importedPendingRestart.value = null;
        break;
    }
  };

  const restartEngine = async (): Promise<void> => {
    if (isRestartingEngine.value) {
      return;
    }
    isRestartingEngine.value = true;
    error.value = '';
    notice.value = '';
    try {
      const response = await fetch(`${API_BASE}/models/restart-engine`, { method: 'POST' });
      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }
      const payload = (await response.json()) as TtsModelRestartResponse;
      applyRestartOutcome(payload);
      // 四种结果（restarted / restart_required / rolled_back / engine_broken）
      // 一律收敛式重探：重启期间引擎短暂离线，中途取样会把 status 与 models
      // 停在旧快照上（实机缺陷：回滚成功、引擎已在线，设置页仍显示「未运行」）。
      // 后台收敛、不阻塞 isRestartingEngine（engine_broken 时不该转 30s 圈）。
      void refreshUntilConverged();
    } catch (restartError) {
      error.value = `重启引擎失败: ${restartError instanceof Error ? restartError.message : '未知错误'}`;
    } finally {
      isRestartingEngine.value = false;
    }
  };

  /** 「回滚该模型」：把 model/ 里的一个 .vvm 移进隔离目录（引擎归 App 时顺带重启验证）。 */
  const rollbackModel = async (name: string): Promise<void> => {
    if (isRollingBack.value) {
      return;
    }
    isRollingBack.value = true;
    error.value = '';
    notice.value = '';
    try {
      const response = await fetch(`${API_BASE}/models/rollback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name })
      });
      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }
      const payload = (await response.json()) as TtsModelRestartResponse;
      applyRestartOutcome(payload);
      if (payload.result === 'restart_required') {
        // 服务端已把文件移进隔离目录，只等用户重启引擎验证。
        notice.value = payload.reason ?? notice.value;
      }
      // 回滚可能顺带重启引擎（引擎归 App 时）：同样收敛式重探，不停旧快照。
      void refreshUntilConverged();
    } catch (rollbackError) {
      error.value = `回滚模型失败: ${rollbackError instanceof Error ? rollbackError.message : '未知错误'}`;
    } finally {
      isRollingBack.value = false;
    }
  };

  const clearCache = async (): Promise<void> => {
    if (isClearingCache.value) {
      return;
    }
    isClearingCache.value = true;
    error.value = '';
    try {
      const response = await fetch(`${API_BASE}/cache/clear`, { method: 'POST' });
      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }
      cacheClearedCount.value = ((await response.json()) as TtsCacheClearResponse).removed;
    } catch (clearError) {
      error.value = `清空缓存失败: ${clearError instanceof Error ? clearError.message : '未知错误'}`;
    } finally {
      isClearingCache.value = false;
    }
  };

  const install = computed(() => models.value?.install ?? null);
  const isInstalling = computed(() => Boolean(install.value?.running));
  /** 安装完成待重启生效的模型名（下载 done 或本地导入成功）。 */
  const pendingRestartName = computed(() => {
    if (importedPendingRestart.value) {
      return importedPendingRestart.value;
    }
    const snapshot = install.value;
    return snapshot && !snapshot.running && snapshot.phase === 'done' && !snapshot.error ? snapshot.name : null;
  });

  onUnmounted(() => {
    stopPolling();
    cancelStatusWatch();
  });

  return {
    status,
    voices,
    models,
    install,
    isInstalling,
    pendingRestartName,
    isLoadingModels,
    isStartingEngine,
    isRestartingEngine,
    isRollingBack,
    isImporting,
    isClearingCache,
    cacheClearedCount,
    lastRestartOutcome,
    error,
    notice,
    loadAll,
    loadStatus,
    loadModels,
    startEngine,
    installModel,
    importModel,
    restartEngine,
    rollbackModel,
    clearCache
  };
}
