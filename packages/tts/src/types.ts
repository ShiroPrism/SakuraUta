/**
 * TTS 领域类型与引擎抽象（二期抽象，一期只有 VOICEVOX 一个实现）。
 *
 * `TtsEngine` 刻意不暴露 VOICEVOX 概念（speaker/style/audio_query），
 * A.I.VOICE 等后续引擎按同一接口接入（native bridge）。
 */

/** fetch 注入点：Node 18+ 原生 fetch 为默认值，单测打 fake，不打真网络。 */
export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export type EngineState = 'online' | 'offline' | 'not_installed';

export interface EngineStatus {
  state: EngineState;
  /** 引擎版本（online 时来自 `GET /version`）。 */
  version?: string;
}

/** VOICEVOX `/speakers` 的 style 条目；style id 即合成时的 `speaker` 参数。 */
export interface SpeakerStyle {
  id: number;
  name: string;
}

/** VOICEVOX `/speakers` 的角色条目（原始口径，snake_case 已转 camelCase）。 */
export interface Speaker {
  name: string;
  speakerUuid: string;
  styles: SpeakerStyle[];
  version?: string;
}

/**
 * 角色级声线（`TtsEngine.listVoices` 的返回项）。
 * style 固定取 `ノーマル`（无则第一个）——127 个 style 全列出是选择噪音（design 决策 6）。
 */
export interface Voice {
  /** 合成时使用的 id（VOICEVOX 实现下 = style id 的字符串形）。 */
  id: string;
  /** 角色名（如「四国めたん」）。 */
  name: string;
  styleId: number;
  styleName: string;
  speakerUuid: string;
}

export interface SynthesizeRequest {
  text: string;
  voiceId: string;
  /** 语速，映射 VOICEVOX `speedScale`（0.5–2.0）。 */
  speed: number;
}

export interface TtsEngine {
  readonly id: string;
  status(): Promise<EngineStatus>;
  listVoices(): Promise<Voice[]>;
  /** 返回 WAV（VOICEVOX：PCM 16bit mono 24kHz）。 */
  synthesize(req: SynthesizeRequest): Promise<Buffer>;
}
