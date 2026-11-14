/**
 * TTS（语音合成朗读）的 API 契约。
 *
 * renderer 与主进程之间只走进程内 HTTP（`/api/tts/*`，与曲库设置、分词词典
 * 同一条通道），故这里同时是前端类型与后端响应形状的单一来源。
 * 形状与 `@okashi/tts` 的领域类型同构但**刻意独立声明**：共享层不反向依赖
 * packages（与 tokenizerDictionary.ts 的口径一致）。
 *
 * 多引擎：`voicevox`（本地，用户自己启动的引擎进程）与 `edge`（在线，免安装）。
 * 同一时刻只有一个当前引擎，由 `TtsSettings.engineId` 决定。
 */

/** 引擎 id：本地 VOICEVOX / 在线 edge-tts。 */
export type TtsEngineId = 'voicevox' | 'edge';

/** 引擎类别：本地（自有进程） / 在线服务。 */
export type TtsEngineKind = 'local' | 'online';

/** 引擎连接两态：已连接 / 未连接（没有「未安装」）。 */
export type TtsEngineState = 'online' | 'offline';

/** 引擎列表里的一行。 */
export interface TtsEngineSummary {
  id: TtsEngineId;
  /** 展示名（如 `VOICEVOX` / `edge-tts`）。 */
  label: string;
  kind: TtsEngineKind;
  state: TtsEngineState;
  /** 引擎版本（未连接或引擎无版本概念时为 null）。 */
  version: string | null;
}

/** `GET /api/tts/engines` 的响应：两行引擎 + 当前选中的引擎 id。 */
export interface TtsEnginesResponse {
  activeEngineId: TtsEngineId;
  engines: TtsEngineSummary[];
}

/** `GET /api/tts/status` 的响应（当前引擎）。 */
export interface TtsStatus {
  state: TtsEngineState;
  /** 引擎版本（未连接或引擎无版本概念时为 null）。 */
  version: string | null;
  /** 当前连接端口（`127.0.0.1:<port>`）；在线引擎无端口，恒为 null。 */
  port: number | null;
}

/**
 * 可选择一个发音单位。
 * VOICEVOX = 一个「角色 × 风格」；edge = 一个日语音色。
 */
export interface TtsVoice {
  /** 合成时使用的 id（VOICEVOX = style id 的字符串形；edge = ShortName）。 */
  id: string;
  /** 展示名，形如「四国めたん · あまあま」或「Nanami」。 */
  name: string;
  engineId: TtsEngineId;
  /** 分组名（VOICEVOX = 角色名，edge = 「日语」），用于声音下拉分组。 */
  group: string;
  /** 风格名（ノーマル / あまあま / ツンツン…）；只有 VOICEVOX 有。 */
  styleName?: string;
}

/** `GET /api/tts/voices` 的响应；引擎离线时 voices 为空数组。 */
export interface TtsVoicesResponse {
  state: TtsEngineState;
  voices: TtsVoice[];
}

/** 朗读类别：单词（合成文本 = reading 假名）/ 整句（合成文本 = 原文）。 */
export type TtsSpeakKind = 'word' | 'line';

/**
 * 单次合成文本上限（字符）。
 *
 * `POST /api/tts/speak` 的校验与 renderer 的超长切块共用这一份：
 * 上限只在 main 校验、renderer 另写一份，会出现"界面按 800 切、后端按 500 拒"的分叉。
 */
export const TTS_MAX_SPEAK_TEXT_LENGTH = 500;

/** `POST /api/tts/speak` 的请求；成功时响应为音频二进制（`audio/wav` / `audio/mpeg`）。 */
export interface TtsSpeakRequest {
  text: string;
  kind: TtsSpeakKind;
}

/** `POST /api/tts/cache/clear` 的响应。 */
export interface TtsCacheClearResponse {
  removed: number;
}

/**
 * TTS 设置（settings.json `tts` 节的归一化形状，读写走 `/api/settings*`）。
 *
 * 只有连接参数与界面偏好：主机固定 `127.0.0.1`，端口属于 VOICEVOX（默认 50021）；
 * 声音**按引擎分别记忆**（`voiceByEngine[engineId]`），切换引擎不覆盖另一个引擎的选择。
 * 旧版本的引擎路径 / 声音字段不再读取，也不再写入。
 */
export interface TtsSettings {
  /** 当前引擎；新建设置默认 `edge`（在线、免安装）。 */
  engineId: 'voicevox' | 'edge';
  /** 语速 0.5–2.0，默认 1.0（VOICEVOX 映射 `speedScale`，edge 映射 `rate`）。 */
  speed: number;
  /** 各引擎记住的声音 id（`TtsVoice.id`）；缺失 = 取清单里第一个声音。 */
  voiceByEngine: Partial<Record<'voicevox' | 'edge', string>>;
  voicevox: {
    /** 连接端口（1–65535，默认 50021）。 */
    port: number;
  };
}

/** `POST /api/settings/tts` 的请求（patch 语义，任意子集）。 */
export type TtsSettingsPatch = Partial<TtsSettings>;
