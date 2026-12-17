/**
 * TTS 服务（主进程侧薄适配）——设置页「语音合成」与朗读端点的数据面。
 *
 * 逐语言：每种语言有自己的当前引擎、声音与语速。
 *   - `voicevox`：本地纯连接引擎 —— 用户自己启动官方客户端，本应用只按端口连它；
 *     不探测安装路径、不 spawn / stop 引擎、不管理模型。只有日语可用。
 *   - `edge`：在线、免安装（微软 Edge 朗读端点），输出 MP3。日语 / 英语都可用。
 *
 * 共享基础设施：VOICEVOX 端口、合成缓存。失败策略：**不静默回退到另一个引擎或
 * 另一个语言的声音**（声音不同会破坏「听到的音 = 选择的音」）。
 *
 * 依赖顺序：与 `searchRuntime` 同级，只被 `server/apiServer.ts` 引用，
 * 不进入既有依赖链（见 apps/desktop/AGENTS.md「新增 main/ 子模块时的约束」）。
 */

import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import {
  EdgeTtsEngine,
  TtsCache,
  TtsError,
  VoicevoxEngineClient,
  VoicevoxTtsEngine,
  edgeCacheKey,
  isRetryableTtsError,
  isTtsError,
  voicevoxCacheKey,
  type SynthesizeResult,
  type TtsEngine,
  type Voice
} from '@okashi/tts';

import {
  type TtsEnginesResponse,
  type TtsEngineState,
  type TtsEngineSummary,
  type TtsLanguage,
  type TtsLanguageSettings,
  type TtsSettings,
  type TtsStatus,
  type TtsVoice,
  type TtsVoicesResponse
} from '@shared/types/tts.js';
import { EdgeTtsWorkerClient } from './edgeTtsWorkerClient.js';
import { findWorkspaceRoot, readTtsSettings } from './workspaceConfig.js';

/** 主机固定回环：VOICEVOX 引擎只监听本机。 */
const VOICEVOX_HOST = '127.0.0.1';

/** Anki 单词音频的 Edge 重试策略：1 次初始请求 + 3 次递增退避。 */
const ANKI_EDGE_RETRY_DELAYS_MS = [750, 1500, 3000] as const;

/** 可选单词音频的整体时限：避免多次 60s Edge 超时拖住制卡。 */
const ANKI_SPEECH_DEADLINE_MS = 25_000;

/**
 * Anki 单词音频：已配置 VOICEVOX，但引擎未启动 / 无法连接。
 *
 * 普通朗读仍按 `TtsError('engine_offline')` 处理；Anki 需要可操作的领域区分，
 * 且不得自动启动引擎或在引擎之间回退。
 */
export class AnkiVoicevoxOfflineError extends Error {
  readonly code = 'anki_word_voicevox_offline';
  readonly port: number | null;

  constructor(message: string, options?: { cause?: unknown; port?: number }) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'AnkiVoicevoxOfflineError';
    this.port = options?.port ?? null;
  }
}

/**
 * `speakAnkiWord` 的可选运行时覆盖（测试 / 已解析依赖的调用方）。
 * 生产调用不传，使用模块内真实的设置读取、引擎与缓存。
 */
export interface AnkiSpeechRuntimeOverrides {
  readTtsSettings?: () => Promise<TtsSettings>;
  getCache?: () => Promise<TtsCache>;
  getEdgeEngine?: (language: TtsLanguage) => TtsEngine;
  sleep?: (delayMs: number) => Promise<void>;
  edgeRetryDelaysMs?: readonly number[];
  deadlineMs?: number;
}

/** 一次 VOICEVOX 装配（client/engine 二件套），端口是它的缓存键。 */
interface VoicevoxRuntime {
  port: number;
  client: VoicevoxEngineClient;
  engine: VoicevoxTtsEngine;
  /**
   * 引擎版本备忘（`GET /version` 的最近一次成功读数）。缓存键的 engine 维度
   * 用它（口径 `voicevox:<引擎版本>`），speak 不为构键新增网络往返；
   * 观测到离线时清零（期间引擎可能被换掉/升级）。
   */
  engineVersion: string | null;
}

let voicevoxRuntime: VoicevoxRuntime | null = null;
let cache: TtsCache | null = null;
/** Anki 单词音频的同配置同文本在途请求去重（仅共享进行中的合成，不缓存结果）。 */
const ankiWordInflight = new Map<string, Promise<SynthesizeResult>>();

/**
 * edge 的声线列表与合成共用一个 client；两种语言各一个 engine，
 * 只改变 localePrefix 与展示分组。client 内部按 locale 分桶缓存。
 */
const edgeClient = new EdgeTtsWorkerClient();
const edgeEngines: Record<TtsLanguage, TtsEngine> = {
  ja: new EdgeTtsEngine({ client: edgeClient, localePrefix: 'ja-JP', group: '日语' }),
  en: new EdgeTtsEngine({
    client: edgeClient,
    localePrefix: 'en-',
    group: (voice) => voice.locale
  }),
  zh: new EdgeTtsEngine({
    client: edgeClient,
    localePrefix: 'zh-',
    group: (voice) => voice.locale
  }),
  ko: new EdgeTtsEngine({ client: edgeClient, localePrefix: 'ko-', group: '韩语' })
};

/**
 * 当前 VOICEVOX 装配；端口变了就重建。
 *
 * 没有子进程要收：旧 runtime 只是一组 HTTP 引用，直接换即可
 * （所以也不需要并发闸 —— 最坏情况是同一个端口被建两次）。
 */
async function getVoicevoxRuntime(portOverride?: number): Promise<VoicevoxRuntime> {
  const port = portOverride ?? (await readTtsSettings()).voicevox.port;
  if (voicevoxRuntime && voicevoxRuntime.port === port) {
    return voicevoxRuntime;
  }
  const client = new VoicevoxEngineClient({ baseUrl: `http://${VOICEVOX_HOST}:${port}` });
  const next: VoicevoxRuntime = {
    port,
    client,
    engine: new VoicevoxTtsEngine({ client }),
    engineVersion: null
  };
  voicevoxRuntime = next;
  return next;
}

async function getCache(): Promise<TtsCache> {
  if (!cache) {
    const root = await findWorkspaceRoot(process.cwd());
    cache = new TtsCache({ dir: path.resolve(root, 'data', 'tts-cache') });
  }
  return cache;
}

/**
 * VOICEVOX 连接状态；`engine_offline` 由 `status()` 归一为 offline（不抛），
 * 其余错误（`engine_error` / `bad_response`）照旧上抛，由 HTTP 层映射成 502。
 */
async function currentVoicevoxStatus(rt: VoicevoxRuntime): Promise<{ state: TtsEngineState; version: string | null }> {
  const status = await rt.engine.status();
  const version = status.version ?? null;
  rt.engineVersion = status.state === 'online' ? version : null;
  return { state: status.state, version };
}

function voicevoxSummary(
  probe: PromiseSettledResult<{ state: TtsEngineState; version: string | null }>
): TtsEngineSummary {
  return probe.status === 'fulfilled'
    ? {
        id: 'voicevox',
        label: 'VOICEVOX',
        kind: 'local',
        state: probe.value.state,
        version: probe.value.version
      }
    : { id: 'voicevox', label: 'VOICEVOX', kind: 'local', state: 'offline', version: null };
}

const EDGE_SUMMARY_LABELS: Record<TtsLanguage, string> = {
  ja: 'edge-tts',
  en: 'edge-tts（英语）',
  zh: 'edge-tts（中文）',
  ko: 'edge-tts（韩语）'
};

function edgeSummary(language: TtsLanguage, probe: PromiseSettledResult<{ state: TtsEngineState }>): TtsEngineSummary {
  const label = EDGE_SUMMARY_LABELS[language];
  return probe.status === 'fulfilled'
    ? {
        id: 'edge',
        label,
        kind: 'online',
        state: probe.value.state,
        version: null
      }
    : {
        id: 'edge',
        label,
        kind: 'online',
        state: 'offline',
        version: null
      };
}

/**
 * `GET /api/tts/engines?lang=`：该语言支持的引擎摘要 + 当前 engineId。
 *
 * 日语探测 VOICEVOX + edge；英语只探测英语 edge。两个探测并行且相互隔离：
 * edge 失败只把 edge 行置 offline，不能拖垮 VOICEVOX 行，反之亦然。
 */
export async function getEngines(language: TtsLanguage): Promise<TtsEnginesResponse> {
  const settings = await readTtsSettings();
  const activeEngineId = settings.languages[language].engineId;
  const voicevoxPromise = language === 'ja' ? getVoicevoxRuntime().then(currentVoicevoxStatus) : Promise.resolve(null);
  const [voicevoxProbe, edgeProbe] = await Promise.allSettled([voicevoxPromise, edgeEngines[language].status()]);

  const engines: TtsEngineSummary[] = [];
  if (language === 'ja') {
    engines.push(
      voicevoxSummary(voicevoxProbe as PromiseSettledResult<{ state: TtsEngineState; version: string | null }>)
    );
  }
  engines.push(edgeSummary(language, edgeProbe));
  return { language, activeEngineId, engines };
}

/** `GET /api/tts/status?lang=`：该语言当前引擎的连接态 + 版本 + 端口。 */
export async function getStatus(language: TtsLanguage): Promise<TtsStatus> {
  const settings = await readTtsSettings();
  if (settings.languages[language].engineId === 'edge') {
    const status = await edgeEngines[language].status();
    return { language, state: status.state, version: null, port: null };
  }
  const rt = await getVoicevoxRuntime();
  const { state, version } = await currentVoicevoxStatus(rt);
  return { language, state, version, port: rt.port };
}

/**
 * `GET /api/tts/voices?lang=`：该语言当前引擎的声音。
 * 引擎离线返回空 + 状态（不炸设置页）；其余错误照旧上抛。
 */
export async function listVoices(language: TtsLanguage): Promise<TtsVoicesResponse> {
  const settings = await readTtsSettings();
  if (settings.languages[language].engineId === 'edge') {
    try {
      const voices = await edgeEngines[language].listVoices();
      return { language, state: 'online', voices: voices.map(toSharedVoice) };
    } catch (error) {
      if (isTtsError(error) && error.kind === 'engine_offline') {
        return { language, state: 'offline', voices: [] };
      }
      throw error;
    }
  }

  const rt = await getVoicevoxRuntime();
  try {
    const voices = await rt.engine.listVoices();
    return { language, state: 'online', voices: voices.map(toSharedVoice) };
  } catch (error) {
    if (isTtsError(error) && error.kind === 'engine_offline') {
      // 引擎离线过：版本备忘不可再信（期间引擎可能被换掉/升级）。
      rt.engineVersion = null;
      return { language, state: 'offline', voices: [] };
    }
    throw error;
  }
}

/**
 * `POST /api/tts/speak`：按语言的当前引擎合成。
 * 声音/语速来自 settings.json 该语言槽；保存的声音 id 不存在时取该语言清单第一个声音。
 */
export async function speak(language: TtsLanguage, text: string): Promise<SynthesizeResult> {
  const settings = await readTtsSettings();
  const languageSettings = settings.languages[language];
  return languageSettings.engineId === 'edge'
    ? speakEdge(language, text, languageSettings)
    : speakVoicevox(text, languageSettings, settings.voicevox.port);
}

/**
 * `POST /api/tts/speak`（`purpose: 'anki-word'`）与 Anki 制卡 worker 的单词音频入口。
 *
 * 与 `speak` 共用同一套语言配置、声音选择与磁盘缓存：
 *   - Edge：只对 `retryable` 的暂时性错误做有限重试（1 初始 + 3 递增退避），不切换引擎；
 *     永久错误立即上抛。
 *   - VOICEVOX：已配置但引擎未启动 / 不可达时立即抛 `AnkiVoicevoxOfflineError`，不重试、
 *     不自动启动引擎。
 */
export async function speakAnkiWord(
  language: TtsLanguage,
  text: string,
  overrides: AnkiSpeechRuntimeOverrides = {}
): Promise<SynthesizeResult> {
  const settings = await (overrides.readTtsSettings ?? readTtsSettings)();
  const inflightKey = ankiWordInflightKey(language, text, settings);
  const existing = ankiWordInflight.get(inflightKey);
  if (existing) {
    return existing;
  }

  const pending = withAnkiDeadline(overrides.deadlineMs ?? ANKI_SPEECH_DEADLINE_MS, (signal) =>
    speakAnkiWordWithDeadline(language, text, settings, overrides, signal)
  ).finally(() => {
    if (ankiWordInflight.get(inflightKey) === pending) {
      ankiWordInflight.delete(inflightKey);
    }
  });
  ankiWordInflight.set(inflightKey, pending);
  return pending;
}

/** 按语言槽、引擎、声音偏好、语速、VOICEVOX 端口与文本区分在途请求。 */
function ankiWordInflightKey(language: TtsLanguage, text: string, settings: TtsSettings): string {
  const slot = settings.languages[language];
  return JSON.stringify([
    language,
    slot.engineId,
    slot.speed,
    slot.voiceByEngine[slot.engineId] ?? '',
    slot.engineId === 'voicevox' ? settings.voicevox.port : null,
    text
  ]);
}

async function speakAnkiWordWithDeadline(
  language: TtsLanguage,
  text: string,
  settings: TtsSettings,
  overrides: AnkiSpeechRuntimeOverrides,
  signal: AbortSignal
): Promise<SynthesizeResult> {
  const languageSettings = settings.languages[language];
  if (languageSettings.engineId !== 'edge') {
    try {
      return await speakVoicevox(text, languageSettings, settings.voicevox.port);
    } catch (error) {
      if (signal.aborted) {
        throw createAnkiDeadlineError();
      }
      if (isTtsError(error) && error.kind === 'engine_offline') {
        throw new AnkiVoicevoxOfflineError(
          `VOICEVOX 引擎未启动或无法连接（127.0.0.1:${settings.voicevox.port}）。请先启动 VOICEVOX 官方客户端后重试。`,
          { cause: error, port: settings.voicevox.port }
        );
      }
      throw error;
    }
  }

  const engine = (overrides.getEdgeEngine ?? ((lang) => edgeEngines[lang]))(language);
  const ttsCache = await (overrides.getCache ?? getCache)();
  return speakEdgeWithAnkiRetries(language, text, languageSettings, engine, ttsCache, {
    sleep: overrides.sleep ?? ((delayMs) => delay(delayMs)),
    delaysMs: overrides.edgeRetryDelaysMs ?? ANKI_EDGE_RETRY_DELAYS_MS,
    signal
  });
}

/** Anki 单词音频的整体时限：到点先拒绝调用方，再取消可终止的 Edge worker。 */
async function withAnkiDeadline<T>(deadlineMs: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(createAnkiDeadlineError());
      controller.abort();
    }, deadlineMs);
  });
  try {
    return await Promise.race([run(controller.signal), timeout]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

function createAnkiDeadlineError(): TtsError {
  return new TtsError('engine_error', '单词发音生成超时，请稍后重试或取消单词发音。', { retryable: false });
}

/**
 * VOICEVOX 合成路径（输出 WAV）。
 * 缓存键的 engine 维度 = `voicevox:<引擎版本>`（与 CLI 共用 `voicevoxCacheKey`）：
 * 引擎升级必须让旧缓存失效，且两端同键共用同一份缓存文件。
 */
async function speakVoicevox(text: string, settings: TtsLanguageSettings, port?: number): Promise<SynthesizeResult> {
  const rt = await getVoicevoxRuntime(port);
  let voices: Voice[];
  try {
    voices = await rt.engine.listVoices();
  } catch (error) {
    if (isTtsError(error) && error.kind === 'engine_offline') {
      rt.engineVersion = null;
    }
    throw error;
  }
  const preferredId = settings.voiceByEngine.voicevox;
  const voice = voices.find((item) => item.id === preferredId) ?? voices[0];
  if (!voice) {
    throw new TtsError('engine_error', '引擎没有可用声音');
  }
  const engineVersion = await engineVersionForCacheKey(rt);
  const key = voicevoxCacheKey({
    engineVersion,
    voiceId: voice.id,
    speed: settings.speed,
    text
  });
  const ttsCache = await getCache();
  const hit = await ttsCache.get(key);
  if (hit) {
    return { data: hit, mimeType: 'audio/wav' };
  }
  const result = await rt.engine.synthesize({ text, voiceId: voice.id, speed: settings.speed });
  await ttsCache.set(key, result.data);
  return result;
}

/** 英语默认优先 Aria（en-US），中文优先 Xiaoxiao（zh-CN），韩语优先 SunHi（ko-KR），再回落该语言第一个声音。 */
function pickEdgeVoice(voices: Voice[], language: TtsLanguage, preferredId: string | undefined): Voice | undefined {
  const preferred = preferredId ? voices.find((item) => item.id === preferredId) : undefined;
  if (preferred) {
    return preferred;
  }
  if (language === 'en') {
    return (
      voices.find((item) => item.id === 'en-US-AriaNeural') ??
      voices.find((item) => item.group === 'en-US') ??
      voices[0]
    );
  }
  if (language === 'zh') {
    return (
      voices.find((item) => item.id === 'zh-CN-XiaoxiaoNeural') ??
      voices.find((item) => item.group === 'zh-CN') ??
      voices[0]
    );
  }
  if (language === 'ko') {
    return (
      voices.find((item) => item.id === 'ko-KR-SunHiNeural') ??
      voices.find((item) => item.group === 'ko-KR') ??
      voices[0]
    );
  }
  return voices[0];
}

/**
 * edge 合成路径（输出 MP3）：声音 id = ShortName，缓存键
 * `edge:v1|ShortName|speed|text`。失败不落盘、不回退到 VOICEVOX 或另一种语言。
 */
async function speakEdge(
  language: TtsLanguage,
  text: string,
  settings: TtsLanguageSettings
): Promise<SynthesizeResult> {
  const ttsCache = await getCache();
  return speakEdgeOnce(language, text, settings, edgeEngines[language], ttsCache);
}

/** 单次 Edge 合成尝试：选声线 → 查缓存 → 合成后落盘。 */
async function speakEdgeOnce(
  language: TtsLanguage,
  text: string,
  settings: TtsLanguageSettings,
  engine: TtsEngine,
  ttsCache: TtsCache,
  signal?: AbortSignal
): Promise<SynthesizeResult> {
  const voices = await engine.listVoices();
  const voice = pickEdgeVoice(voices, language, settings.voiceByEngine.edge);
  if (!voice) {
    throw new TtsError('engine_error', 'edge-tts 没有可用声音');
  }
  const key = edgeCacheKey({ voiceId: voice.id, speed: settings.speed, text });
  const hit = await ttsCache.get(key);
  if (hit) {
    return { data: hit, mimeType: 'audio/mpeg' };
  }
  const result = await engine.synthesize({
    text,
    voiceId: voice.id,
    speed: settings.speed,
    ...(signal ? { signal } : {})
  });
  await ttsCache.set(key, result.data);
  return result;
}

interface EdgeAnkiRetryOptions {
  sleep: (delayMs: number) => Promise<void>;
  delaysMs: readonly number[];
  signal: AbortSignal;
}

/**
 * Anki 单词音频的 Edge 重试：初始 1 次 + 至多 `delaysMs.length` 次递增退避。
 * 只重试带 `retryable` 标记的 TtsError；永久错误与重试耗尽都保持原类型上抛。
 */
async function speakEdgeWithAnkiRetries(
  language: TtsLanguage,
  text: string,
  settings: TtsLanguageSettings,
  engine: TtsEngine,
  ttsCache: TtsCache,
  options: EdgeAnkiRetryOptions
): Promise<SynthesizeResult> {
  let retries = 0;
  for (;;) {
    if (options.signal.aborted) {
      throw createAnkiDeadlineError();
    }
    try {
      return await speakEdgeOnce(language, text, settings, engine, ttsCache, options.signal);
    } catch (error) {
      if (options.signal.aborted) {
        throw createAnkiDeadlineError();
      }
      if (!isRetryableTtsError(error) || retries >= options.delaysMs.length) {
        throw withAnkiRetryExhaustedContext(error, retries);
      }
      const delayMs = options.delaysMs[retries];
      retries += 1;
      await options.sleep(delayMs);
      if (options.signal.aborted) {
        throw createAnkiDeadlineError();
      }
    }
  }
}

/** 重试耗尽时保留原错误类型，并补充已重试次数以便界面给出可操作提示。 */
function withAnkiRetryExhaustedContext(error: unknown, retries: number): unknown {
  if (retries === 0 || !isTtsError(error)) {
    return error;
  }
  return new TtsError(error.kind, `已重试 ${retries} 次仍失败：${error.message}`, {
    cause: error,
    retryable: error.retryable
  });
}

/** `POST /api/tts/cache/clear`。 */
export async function clearCache(): Promise<number> {
  const ttsCache = await getCache();
  return ttsCache.clear();
}

// ---------------------------------------------------------------------------
// 内部工具
// ---------------------------------------------------------------------------

/**
 * 缓存键用的引擎版本：优先复用状态探测记下的备忘（不新增网络往返）；
 * 本进程还没探过就现取一次 —— 调用点保证引擎在线（离线不该走到合成路径）。
 */
async function engineVersionForCacheKey(rt: VoicevoxRuntime): Promise<string> {
  if (rt.engineVersion === null) {
    rt.engineVersion = await rt.client.version();
  }
  return rt.engineVersion;
}

function toSharedVoice(voice: Voice): TtsVoice {
  return {
    id: voice.id,
    name: voice.name,
    engineId: voice.engineId,
    group: voice.group,
    styleName: voice.styleName
  };
}
