/**
 * TTS 服务（主进程侧薄适配）——设置页「语音合成」与朗读端点的数据面。
 *
 * 多引擎：同一时刻只有一个**当前引擎**（`TtsSettings.engineId`）。
 *   - `voicevox`：本地纯连接引擎 —— 用户自己启动官方客户端，本应用只按端口连它；
 *     不探测安装路径、不 spawn / stop 引擎、不管理模型。
 *   - `edge`：在线、免安装（微软 Edge 朗读端点），输出 MP3。
 *
 * 因此这里只有：
 *   1. 一个 VOICEVOX runtime（client + engine），端口变化时重建；
 *   2. 一个无状态的 edge 引擎单例（无端口、无生命周期）；
 *   3. 设置读写（settings.json `tts` 节，经 workspaceConfig）；
 *   4. 合成缓存（`data/tts-cache`，与 CLI 共用 `voicevoxCacheKey` / `edgeCacheKey` 构键）。
 *
 * 失败策略：**不静默回退到另一个引擎**（声音不同会破坏「听到的音 = 选择的音」）。
 *
 * 依赖顺序：与 `searchRuntime` 同级，只被 `server/apiServer.ts` 引用，
 * 不进入既有依赖链（见 apps/desktop/AGENTS.md「新增 main/ 子模块时的约束」）。
 */

import path from 'node:path';

import {
  EdgeTtsEngine,
  TtsCache,
  TtsError,
  VoicevoxEngineClient,
  VoicevoxTtsEngine,
  edgeCacheKey,
  isTtsError,
  voicevoxCacheKey,
  type SynthesizeResult,
  type TtsEngine,
  type Voice
} from '@okashi/tts';

import type {
  TtsEnginesResponse,
  TtsEngineState,
  TtsEngineSummary,
  TtsSettings,
  TtsStatus,
  TtsVoice,
  TtsVoicesResponse
} from '@shared/types/tts.js';
import { EdgeTtsWorkerClient } from './edgeTtsWorkerClient.js';
import { findWorkspaceRoot, readTtsSettings } from './workspaceConfig.js';

/** 主机固定回环：VOICEVOX 引擎只监听本机。 */
const VOICEVOX_HOST = '127.0.0.1';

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

/**
 * 在线引擎单例：无端口、无生命周期、无连接要收，装配一次就够
 * （`MsEdgeTtsClient` 的连接按次建立，构造本身不发网络请求）。
 */
const edgeEngine: TtsEngine = new EdgeTtsEngine({ client: new EdgeTtsWorkerClient() });

/**
 * 当前 VOICEVOX 装配；端口变了就重建。
 *
 * 没有子进程要收：旧 runtime 只是一组 HTTP 引用，直接换即可
 * （所以也不需要并发闸 —— 最坏情况是同一个端口被建两次）。
 */
async function getVoicevoxRuntime(): Promise<VoicevoxRuntime> {
  const settings = await readTtsSettings();
  const port = settings.voicevox.port;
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

/**
 * `GET /api/tts/engines`：两行引擎摘要 + 当前 engineId。
 *
 * 两个探测**并行且相互隔离**（`allSettled`）：edge 是网络探测（首次拉声线约 2s，
 * 断网会超时），单独失败只把该行置 offline，不能拖垮另一行、也不能让设置页打不开。
 */
export async function getEngines(): Promise<TtsEnginesResponse> {
  const settings = await readTtsSettings();
  const [voicevoxProbe, edgeProbe] = await Promise.allSettled([
    getVoicevoxRuntime().then(currentVoicevoxStatus),
    edgeEngine.status()
  ]);

  const voicevox: TtsEngineSummary =
    voicevoxProbe.status === 'fulfilled'
      ? {
          id: 'voicevox',
          label: 'VOICEVOX',
          kind: 'local',
          state: voicevoxProbe.value.state,
          version: voicevoxProbe.value.version
        }
      : { id: 'voicevox', label: 'VOICEVOX', kind: 'local', state: 'offline', version: null };

  // `EdgeTtsEngine.status()` 自己把一切失败归一成 offline；这里再兜一层，
  // 保证「引擎列表永远是两行」不依赖包内实现细节。
  const edge: TtsEngineSummary =
    edgeProbe.status === 'fulfilled'
      ? { id: 'edge', label: 'edge-tts', kind: 'online', state: edgeProbe.value.state, version: null }
      : { id: 'edge', label: 'edge-tts', kind: 'online', state: 'offline', version: null };

  return { activeEngineId: settings.engineId, engines: [voicevox, edge] };
}

/** `GET /api/tts/status`：当前引擎的连接态 + 版本 + 端口（在线引擎无端口）。 */
export async function getStatus(): Promise<TtsStatus> {
  const settings = await readTtsSettings();
  if (settings.engineId === 'edge') {
    const status = await edgeEngine.status();
    return { state: status.state, version: null, port: null };
  }
  const rt = await getVoicevoxRuntime();
  const { state, version } = await currentVoicevoxStatus(rt);
  return { state, version, port: rt.port };
}

/**
 * `GET /api/tts/voices`：当前引擎的声音。
 * 引擎离线返回空 + 状态（不炸设置页）；其余错误照旧上抛。
 */
export async function listVoices(): Promise<TtsVoicesResponse> {
  const settings = await readTtsSettings();
  if (settings.engineId === 'edge') {
    try {
      const voices = await edgeEngine.listVoices();
      return { state: 'online', voices: voices.map(toSharedVoice) };
    } catch (error) {
      if (isTtsError(error) && error.kind === 'engine_offline') {
        return { state: 'offline', voices: [] };
      }
      throw error;
    }
  }

  const rt = await getVoicevoxRuntime();
  try {
    const voices = await rt.engine.listVoices();
    return { state: 'online', voices: voices.map(toSharedVoice) };
  } catch (error) {
    if (isTtsError(error) && error.kind === 'engine_offline') {
      // 引擎离线过：版本备忘不可再信（期间引擎可能被换掉/升级）。
      rt.engineVersion = null;
      return { state: 'offline', voices: [] };
    }
    throw error;
  }
}

/**
 * `POST /api/tts/speak`：缓存命中直发，未命中走合成；按当前 `engineId` 分流。
 * 声音/语速来自 settings.json；保存的声音 id 不存在（或从未选过）时取清单第一个声音。
 * `kind` 只影响调用方传什么文本（word = reading 假名 / line = 原文），
 * 合成与缓存键不含 kind —— 同文本同声音同语速即同一份音频。
 */
export async function speak(text: string): Promise<SynthesizeResult> {
  const settings = await readTtsSettings();
  return settings.engineId === 'edge' ? speakEdge(text, settings) : speakVoicevox(text, settings);
}

/**
 * VOICEVOX 合成路径（输出 WAV）。
 * 缓存键的 engine 维度 = `voicevox:<引擎版本>`（与 CLI 共用 `voicevoxCacheKey`）：
 * 引擎升级必须让旧缓存失效，且两端同键共用同一份缓存文件。
 */
async function speakVoicevox(text: string, settings: TtsSettings): Promise<SynthesizeResult> {
  const rt = await getVoicevoxRuntime();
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

/**
 * edge 合成路径（输出 MP3）：声音 id = ShortName，缓存键 `edge:v1|ShortName|speed|text`。
 * 失败不落盘、不回退到 VOICEVOX。
 */
async function speakEdge(text: string, settings: TtsSettings): Promise<SynthesizeResult> {
  const voices = await edgeEngine.listVoices();
  const preferredId = settings.voiceByEngine.edge;
  const voice = voices.find((item) => item.id === preferredId) ?? voices[0];
  if (!voice) {
    throw new TtsError('engine_error', 'edge-tts 没有可用声音');
  }
  const key = edgeCacheKey({ voiceId: voice.id, speed: settings.speed, text });
  const ttsCache = await getCache();
  const hit = await ttsCache.get(key);
  if (hit) {
    return { data: hit, mimeType: 'audio/mpeg' };
  }
  const result = await edgeEngine.synthesize({ text, voiceId: voice.id, speed: settings.speed });
  await ttsCache.set(key, result.data);
  return result;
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
