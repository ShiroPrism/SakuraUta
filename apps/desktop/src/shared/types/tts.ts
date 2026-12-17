/**
 * TTS（语音合成朗读）的 API 契约。
 *
 * renderer 与主进程之间只走进程内 HTTP（`/api/tts/*`，与曲库设置、分词词典
 * 同一条通道），故这里同时是前端类型与后端响应形状的单一来源。
 * 形状与 `@okashi/tts` 的领域类型同构但**刻意独立声明**：共享层不反向依赖
 * packages（与 tokenizerDictionary.ts 的口径一致）。
 *
 * 逐语言配置：每种语言有自己的当前引擎、声音与语速；VOICEVOX 端口与合成缓存
 * 是共享基础设施。日语支持 VOICEVOX + edge，英语只支持 edge。
 */

/** TTS 支持的语言。 */
export const TTS_LANGUAGES = ['ja', 'en', 'zh', 'ko'] as const;
export type TtsLanguage = (typeof TTS_LANGUAGES)[number];

/** 引擎 id：本地 VOICEVOX / 在线 edge-tts。 */
export const TTS_ENGINE_IDS = ['voicevox', 'edge'] as const;
export type TtsEngineId = (typeof TTS_ENGINE_IDS)[number];

/** 每种语言可用的引擎（顺序只服务校验，UI 另按展示顺序排列）。 */
export const TTS_ENGINES_BY_LANGUAGE: Record<TtsLanguage, readonly TtsEngineId[]> = {
  ja: ['voicevox', 'edge'],
  en: ['edge'],
  zh: ['edge'],
  ko: ['edge']
};

export function isTtsLanguage(value: unknown): value is TtsLanguage {
  return typeof value === 'string' && (TTS_LANGUAGES as readonly string[]).includes(value);
}

export function isTtsEngineId(value: unknown): value is TtsEngineId {
  return typeof value === 'string' && (TTS_ENGINE_IDS as readonly string[]).includes(value);
}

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

/** `GET /api/tts/engines?lang=` 的响应：该语言的引擎行 + 当前选中的引擎 id。 */
export interface TtsEnginesResponse {
  language: TtsLanguage;
  activeEngineId: TtsEngineId;
  engines: TtsEngineSummary[];
}

/** `GET /api/tts/status?lang=` 的响应（该语言的当前引擎）。 */
export interface TtsStatus {
  language: TtsLanguage;
  state: TtsEngineState;
  /** 引擎版本（未连接或引擎无版本概念时为 null）。 */
  version: string | null;
  /** 当前连接端口（`127.0.0.1:<port>`）；在线引擎无端口，恒为 null。 */
  port: number | null;
}

/**
 * 可选择一个发音单位。
 * VOICEVOX = 一个「角色 × 风格」；edge = 一个音色。
 */
export interface TtsVoice {
  /** 合成时使用的 id（VOICEVOX = style id 的字符串形；edge = ShortName）。 */
  id: string;
  /** 展示名，形如「四国めたん · あまあま」或「Nanami」。 */
  name: string;
  engineId: TtsEngineId;
  /** 分组名（VOICEVOX = 角色名，edge 日语 = 「日语」，edge 英语 = locale）。 */
  group: string;
  /** 风格名（ノーマル / あまあま / ツンツン…）；只有 VOICEVOX 有。 */
  styleName?: string;
}

/** `GET /api/tts/voices?lang=` 的响应；引擎离线时 voices 为空数组。 */
export interface TtsVoicesResponse {
  language: TtsLanguage;
  state: TtsEngineState;
  voices: TtsVoice[];
}

/**
 * 朗读类别：单词 / 整句。
 *
 * `word` 的合成文本由调用方决定：日语 = token `reading` 假名；英语 = `surface`。
 * `line` 始终是行原文。
 */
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
  lang: TtsLanguage;
  text: string;
  kind: TtsSpeakKind;
  /** `anki-word`：Anki 单词音频路径（有限重试与 VOICEVOX 离线专用错误）。 */
  purpose?: 'anki-word';
}

/** `POST /api/tts/cache/clear` 的响应。 */
export interface TtsCacheClearResponse {
  removed: number;
}

/** 一种语言的 TTS 配置。 */
export interface TtsLanguageSettings {
  /** 当前引擎；英语只能是 `edge`。 */
  engineId: TtsEngineId;
  /** 语速 0.5–2.0，默认 1.0（VOICEVOX 映射 `speedScale`，edge 映射 `rate`）。 */
  speed: number;
  /** 该语言下各引擎记住的声音 id（`TtsVoice.id`）；缺失 = 取清单里第一个声音。 */
  voiceByEngine: Partial<Record<TtsEngineId, string>>;
}

/**
 * TTS 设置（settings.json `tts` 节的归一化形状，读写走 `/api/settings*`）。
 *
 * `languages.ja` / `languages.en` 各自独立；`voicevox.port` 是共享连接参数。
 * 旧版全局 `engineId` / `speed` / `voiceByEngine` 会在读取时迁移到 `languages.ja`，
 * 写入后不再保留。
 */
export interface TtsSettings {
  languages: Record<TtsLanguage, TtsLanguageSettings>;
  voicevox: {
    /** 连接端口（1–65535，默认 50021）。 */
    port: number;
  };
}

/**
 * `POST /api/settings/tts` 的请求（patch 语义，任意子集）。
 *
 * 语言槽内按字段浅合并；`voiceByEngine` 再按 engine 浅合并。
 */
export type TtsSettingsPatch = {
  languages?: Partial<Record<TtsLanguage, Partial<TtsLanguageSettings>>>;
  voicevox?: { port: number };
};
