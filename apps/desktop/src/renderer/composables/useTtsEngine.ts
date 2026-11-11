import { ref } from 'vue';

import type {
  TtsCacheClearResponse,
  TtsEngineId,
  TtsEngineSummary,
  TtsEnginesResponse,
  TtsStatus,
  TtsVoice,
  TtsVoicesResponse
} from '@shared/types/tts.js';
import { ApiError, apiGet, apiPost } from '../utils/apiClient.js';

/**
 * 失败 → 用户可见文案：服务端 `{error}` 优先，没有则回落 `HTTP <状态码>`。
 *
 * 刻意不用 apiClient 的 `apiErrorMessage`：那个的兜底是「调用点传入的默认文案」，
 * 而本文件的调用点已经套了「读取引擎状态失败: 」这类前缀 —— 换成默认文案会让前缀重复。
 */
const failureText = (error: unknown): string => {
  if (error instanceof ApiError) {
    return error.detail ?? `HTTP ${error.status}`;
  }
  return error instanceof Error && error.message ? error.message : '未知错误';
};

/** 引擎展示名的兜底（清单不可达时仍要把两行画出来，不能空着）。 */
export const ttsEngineLabel = (id: TtsEngineId): string => (id === 'edge' ? 'edge-tts' : 'VOICEVOX');

/**
 * 设置页「语音合成」section 的引擎运行时状态（engines / status / voices）与缓存动作。
 *
 * 多引擎（ADR-0058）：VOICEVOX 是**本地**纯客户端（只按端口探测用户自己启动的引擎），
 * edge-tts 是**在线**端点（探测 = 拉一次声音列表）。本模块只做「取数 + 展示态」：
 * 不启动 / 停止进程、不探测安装路径、不管理模型，也没有轮询与收敛循环。
 * 「检测」是用户主动发起的重新取数（`loadAll({ feedback: true })`）。
 *
 * `status` / `voices` 始终只描述**当前引擎**（服务端按 `settings.engineId` 路由）；
 * 两行的连接状态各自来自 `engines` 摘要。切换引擎后必须重跑 `loadAll`。
 *
 * TTS 设置本体（engineId / voiceByEngine / speed / voicevox.port）**不在这里**：
 * 它们随 `/api/settings` 下发、归 useSettings 所有（与 useDictionaries /
 * useTokenizerDictionaries 对设置页子面板的分工一致）。
 */
export function useTtsEngine() {
  /** 引擎清单：本地 VOICEVOX 一行、在线 edge-tts 一行。 */
  const engines = ref<TtsEngineSummary[]>([]);
  /** 服务端认定的当前引擎（`/api/tts/engines` 回包）；提示文案按它取口径。 */
  const activeEngineId = ref<TtsEngineId>('edge');
  /** 当前引擎的连接状态（含端口与版本）；最近一次探测失败为 null。 */
  const status = ref<TtsStatus | null>(null);
  /** 当前引擎的声音（VOICEVOX = 全部「角色 · 风格」；edge = 日语声音）；未连接时为空。 */
  const voices = ref<TtsVoice[]>([]);
  const error = ref('');
  const notice = ref('');
  /** 取数中：「检测」按钮的 loading 态，同时兼作并发保护（连着点只跑一份）。 */
  const isChecking = ref(false);
  const isClearingCache = ref(false);
  /** 清空缓存的结果（已删除文件数）；null = 尚未点过。 */
  const cacheClearedCount = ref<number | null>(null);

  const loadEngines = async (): Promise<void> => {
    try {
      const payload = await apiGet<TtsEnginesResponse>('/api/tts/engines', '读取引擎清单');
      engines.value = payload.engines;
      // 换引擎后旧的「已连接 VOICEVOX」不再成立：提示只能描述当前引擎。
      if (payload.activeEngineId !== activeEngineId.value) {
        notice.value = '';
      }
      activeEngineId.value = payload.activeEngineId;
    } catch (loadError) {
      engines.value = [];
      error.value = `读取引擎清单失败: ${failureText(loadError)}`;
    }
  };

  /** 只刷新当前引擎的连接状态（`/api/tts/status` 由服务端按 engineId 路由）。 */
  const loadStatus = async (): Promise<void> => {
    try {
      status.value = await apiGet<TtsStatus>('/api/tts/status', '读取引擎状态');
    } catch (loadError) {
      status.value = null;
      error.value = `读取引擎状态失败: ${failureText(loadError)}`;
    }
  };

  /**
   * 只刷新声音列表。失败静默降级为空列表：连接状态与引擎清单已经承担了
   * 「为什么拿不到」的报错面，这里再报一次就是重复噪音。
   */
  const loadVoices = async (): Promise<void> => {
    try {
      const payload = await apiGet<TtsVoicesResponse>('/api/tts/voices', '读取声音清单');
      voices.value = payload.voices;
    } catch {
      voices.value = [];
    }
  };

  /**
   * 「检测」成功后的提示文案。连不上不算操作失败，但成功时要给一句可读的回执；
   * 离线时不写 notice（引擎行的徽标 + 下方分引擎的引导已经表达）。
   */
  const connectedNoticeText = (id: TtsEngineId): string => {
    const summary = engines.value.find((engine) => engine.id === id) ?? null;
    const isActive = id === activeEngineId.value;
    const state = (isActive ? status.value?.state : undefined) ?? summary?.state ?? 'offline';
    if (state !== 'online') {
      return '';
    }
    const version = (isActive ? status.value?.version : null) ?? summary?.version ?? null;
    return `已连接 ${summary?.label ?? ttsEngineLabel(id)}${version ? `（版本 ${version}）` : ''}`;
  };

  /**
   * 一次性加载引擎清单 + 当前引擎状态 + 当前引擎声音（section 挂载、切换引擎、检测共用）。
   *
   * `feedback` = 用户主动点「检测」：成功后把结果写进 notice（挂载时的静默加载不写，
   * 否则一进设置页就冒一条「已连接」，像刚发生了什么）。`feedbackEngineId` 指出这次检测
   * 针对哪一行 —— 用户可以检测**非当前**引擎（两行状态都来自同一次 engines 请求）。
   */
  const loadAll = async (options?: { feedback?: boolean; feedbackEngineId?: TtsEngineId }): Promise<void> => {
    if (isChecking.value) {
      return;
    }
    isChecking.value = true;
    error.value = '';
    if (options?.feedback) {
      notice.value = '';
    }
    try {
      await Promise.all([loadEngines(), loadStatus(), loadVoices()]);
      if (options?.feedback) {
        notice.value = connectedNoticeText(options.feedbackEngineId ?? activeEngineId.value);
      }
    } finally {
      isChecking.value = false;
    }
  };

  const clearCache = async (): Promise<void> => {
    if (isClearingCache.value) {
      return;
    }
    isClearingCache.value = true;
    error.value = '';
    try {
      cacheClearedCount.value = (await apiPost<TtsCacheClearResponse>('/api/tts/cache/clear', '清空缓存')).removed;
    } catch (clearError) {
      error.value = `清空缓存失败: ${failureText(clearError)}`;
    } finally {
      isClearingCache.value = false;
    }
  };

  return {
    engines,
    activeEngineId,
    status,
    voices,
    error,
    notice,
    isChecking,
    isClearingCache,
    cacheClearedCount,
    loadAll,
    loadStatus,
    loadVoices,
    clearCache
  };
}
