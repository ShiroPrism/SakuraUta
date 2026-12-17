/**
 * TTS 领域类型与引擎抽象。
 *
 * 本地引擎（VOICEVOX）是纯客户端：只通过端口连接用户已启动的引擎，不探测
 * 安装路径、不代启动、不管理模型。在线引擎（edge-tts）直接访问网络服务。
 * 引擎状态只有已连接/未连接。
 */

/** fetch 注入点：Node 18+ 原生 fetch 为默认值，单测打 fake，不打真网络。 */
export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export type TtsEngineId = 'voicevox' | 'edge';
export type TtsEngineKind = 'local' | 'online';
export type EngineState = 'online' | 'offline';

export interface EngineStatus {
  state: EngineState;
  /** 引擎版本（VOICEVOX online 时来自 `GET /version`；edge 无版本）。 */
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
 * 可选择一个发声单位。
 * VOICEVOX 下 = 一个「角色 × 风格」；edge 下 = 一个音色。
 * `group` 是展示分组（VOICEVOX = 角色名，edge = 语言 / locale）。
 */
export interface Voice {
  /** 合成时使用的 id（VOICEVOX = style id 字符串；edge = ShortName）。 */
  id: string;
  /** 展示名，形如「四国めたん · あまあま」或「Nanami」。 */
  name: string;
  engineId: TtsEngineId;
  /** 分组名（VOICEVOX = 角色名，edge = 日语或英语 locale）。 */
  group: string;
  /** VOICEVOX 风格名；edge 无。 */
  styleName?: string;
}

export interface SynthesizeRequest {
  text: string;
  voiceId: string;
  /** 语速，0.5–2.0；VOICEVOX 映射 speedScale，edge 映射 rate。 */
  speed: number;
  /** 可选取消信号；当前由 desktop 的 Edge worker 客户端用于超时终止。 */
  signal?: AbortSignal;
}

export interface SynthesizeResult {
  data: Buffer;
  mimeType: 'audio/wav' | 'audio/mpeg';
}

export interface TtsEngine {
  readonly id: TtsEngineId;
  readonly kind: TtsEngineKind;
  status(): Promise<EngineStatus>;
  listVoices(): Promise<Voice[]>;
  synthesize(req: SynthesizeRequest): Promise<SynthesizeResult>;
}
