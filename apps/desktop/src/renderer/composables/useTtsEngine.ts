import { ref, type Ref } from 'vue';

import type {
  TtsCacheClearResponse,
  TtsEngineId,
  TtsEngineSummary,
  TtsEnginesResponse,
  TtsLanguage,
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

const EDGE_LABELS: Record<TtsLanguage, string> = {
  ja: 'edge-tts',
  en: 'edge-tts（英语）',
  zh: 'edge-tts（中文）',
  ko: 'edge-tts（韩语）'
};

/** 引擎展示名的兜底（清单不可达时仍要把行画出来，不能空着）。 */
export const ttsEngineLabel = (id: TtsEngineId, language: TtsLanguage = 'ja'): string => {
  if (id === 'voicevox') {
    return 'VOICEVOX';
  }
  return EDGE_LABELS[language];
};

/**
 * 设置页「语音合成」section 的引擎运行时状态（engines / status / voices）与缓存动作。
 *
 * 逐语言：`language` 是当前 Tab 的语言；每次请求都带 `?lang=`。英语只有 edge，
 * 日语有 VOICEVOX + edge。`status` / `voices` 只描述该语言的当前引擎。
 *
 * TTS 设置本体（languages / voicevox.port）**不在这里**：它们随 `/api/settings`
 * 下发、归 useSettings 所有（与 useDictionaries / useTokenizerDictionaries 分工一致）。
 */
export function useTtsEngine(language: Ref<TtsLanguage>) {
  const engines = ref<TtsEngineSummary[]>([]);
  /** 服务端认定的该语言当前引擎（`/api/tts/engines` 回包）；提示文案按它取口径。 */
  const activeEngineId = ref<TtsEngineId>('edge');
  /** 该语言当前引擎的连接状态（含端口与版本）；最近一次探测失败为 null。 */
  const status = ref<TtsStatus | null>(null);
  /** 该语言当前引擎的声音；未连接时为空。 */
  const voices = ref<TtsVoice[]>([]);
  const error = ref('');
  const notice = ref('');
  /** 取数中：「检测」按钮的 loading 态，同时兼作当前请求的并发保护。 */
  const isChecking = ref(false);
  const isClearingCache = ref(false);
  /** 清空缓存的结果（已删除文件数）；null = 尚未点过。 */
  const cacheClearedCount = ref<number | null>(null);

  /**
   * 请求世代：切换语言 / 连续点「检测」时，旧响应不得覆盖新状态。
   * 与 useSearch 的 generation 守卫同形。
   */
  let loadGeneration = 0;

  const loadEngines = async (generation: number, lang: TtsLanguage): Promise<void> => {
    try {
      const payload = await apiGet<TtsEnginesResponse>(`/api/tts/engines?lang=${lang}`, '读取引擎清单');
      if (generation !== loadGeneration) {
        return;
      }
      engines.value = payload.engines;
      // 换引擎后旧的「已连接」提示不再成立：提示只能描述当前引擎。
      if (payload.activeEngineId !== activeEngineId.value) {
        notice.value = '';
      }
      activeEngineId.value = payload.activeEngineId;
    } catch (loadError) {
      if (generation !== loadGeneration) {
        return;
      }
      engines.value = [];
      error.value = `读取引擎清单失败: ${failureText(loadError)}`;
    }
  };

  const loadStatus = async (generation: number, lang: TtsLanguage): Promise<void> => {
    try {
      const payload = await apiGet<TtsStatus>(`/api/tts/status?lang=${lang}`, '读取引擎状态');
      if (generation !== loadGeneration) {
        return;
      }
      status.value = payload;
    } catch (loadError) {
      if (generation !== loadGeneration) {
        return;
      }
      status.value = null;
      error.value = `读取引擎状态失败: ${failureText(loadError)}`;
    }
  };

  /**
   * 只刷新声音列表。失败静默降级为空列表：连接状态与引擎清单已经承担了
   * 「为什么拿不到」的报错面，这里再报一次就是重复噪音。
   */
  const loadVoices = async (generation: number, lang: TtsLanguage): Promise<void> => {
    try {
      const payload = await apiGet<TtsVoicesResponse>(`/api/tts/voices?lang=${lang}`, '读取声音清单');
      if (generation !== loadGeneration) {
        return;
      }
      voices.value = payload.voices;
    } catch {
      if (generation === loadGeneration) {
        voices.value = [];
      }
    }
  };

  /**
   * 「检测」成功后的提示文案。连不上不算操作失败，但成功时要给一句可读的回执；
   * 离线时不写 notice。
   */
  const connectedNoticeText = (id: TtsEngineId): string => {
    const summary = engines.value.find((engine) => engine.id === id) ?? null;
    const isActive = id === activeEngineId.value;
    const state = (isActive ? status.value?.state : undefined) ?? summary?.state ?? 'offline';
    if (state !== 'online') {
      return '';
    }
    const version = (isActive ? status.value?.version : null) ?? summary?.version ?? null;
    return `已连接 ${summary?.label ?? ttsEngineLabel(id, language.value)}${version ? `（版本 ${version}）` : ''}`;
  };

  /**
   * 一次性加载该语言的引擎清单 + 当前引擎状态 + 当前引擎声音。
   *
   * `feedback` = 用户主动点「检测」：成功后把结果写进 notice。`feedbackEngineId`
   * 指出这次检测针对哪一行 —— 用户可以检测非当前引擎。
   */
  const loadAll = async (options?: { feedback?: boolean; feedbackEngineId?: TtsEngineId }): Promise<void> => {
    const lang = language.value;
    const generation = (loadGeneration += 1);
    isChecking.value = true;
    error.value = '';
    if (options?.feedback) {
      notice.value = '';
    }
    try {
      await Promise.all([loadEngines(generation, lang), loadStatus(generation, lang), loadVoices(generation, lang)]);
      if (generation !== loadGeneration) {
        return;
      }
      if (options?.feedback) {
        notice.value = connectedNoticeText(options.feedbackEngineId ?? activeEngineId.value);
      }
    } finally {
      if (generation === loadGeneration) {
        isChecking.value = false;
      }
    }
  };

  /** 只刷新该语言当前引擎的连接状态（不重建声音列表）。 */
  const loadStatusOnly = async (): Promise<void> => {
    await loadStatus(loadGeneration, language.value);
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
    loadStatus: loadStatusOnly,
    loadVoices: () => loadVoices(loadGeneration, language.value),
    clearCache
  };
}
