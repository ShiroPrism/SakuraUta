/**
 * TTS（语音合成朗读）的 API 契约。
 *
 * renderer 与主进程之间只走进程内 HTTP（`/api/tts/*`，与曲库设置、分词词典
 * 同一条通道），故这里同时是前端类型与后端响应形状的单一来源。
 * 形状与 `@okashi/tts` 的领域类型同构但**刻意独立声明**：共享层不反向依赖
 * packages（与 tokenizerDictionary.ts 的口径一致）。
 */

/** 引擎三态：在线 / 已安装但不在线 / 未安装。 */
export type TtsEngineState = 'online' | 'offline' | 'not_installed';

/** 引擎路径来源（手填 > 注册表 > 默认路径）。 */
export type TtsEnginePathSource = 'manual' | 'registry' | 'default';

/** `GET /api/tts/status` 的响应。 */
export interface TtsStatus {
  state: TtsEngineState;
  /** 引擎版本（仅 online 时有值）。 */
  version: string | null;
  /** 引擎是否由本进程 spawn（VVM 安装后自动重启的归属判据）。 */
  spawnedByUs: boolean;
  /** 解析出的引擎 exe 路径；未安装为 null。 */
  enginePath: string | null;
  enginePathSource: TtsEnginePathSource | null;
}

/** 角色级声线（style 固定 `ノーマル`，无则第一个）。 */
export interface TtsVoice {
  /** 合成时使用的 id（style id 的字符串形）。 */
  id: string;
  /** 角色名（如「四国めたん」）。 */
  name: string;
  styleId: number;
  styleName: string;
  speakerUuid: string;
}

/** `GET /api/tts/voices` 的响应；引擎离线时 voices 为空数组。 */
export interface TtsVoicesResponse {
  state: TtsEngineState;
  voices: TtsVoice[];
}

/** 朗读类别：单词（合成文本 = reading 假名）/ 整句（合成文本 = 原文）。 */
export type TtsSpeakKind = 'word' | 'line';

/** `POST /api/tts/speak` 的请求；成功时响应为 `audio/wav` 二进制。 */
export interface TtsSpeakRequest {
  text: string;
  kind: TtsSpeakKind;
}

/**
 * VVM 模型三态（对照官方 release 清单 + 本地盘点）。
 * ⚠️ **本地已存在该文件名一律 `installed`**（只补缺、永不覆盖引擎自带模型 ——
 * 自带构建与仓库 asset 字节不同是常态，实测 s0.vvm；ADR-0037 决策 5），
 * 不存在「可更新」态。
 */
export type TtsModelState = 'installed' | 'missing' | 'unknown_local';

export interface TtsModelInfo {
  /** 如 `0.vvm` / `n0.vvm` / `s1.vvm`。 */
  name: string;
  state: TtsModelState;
  /**
   * 大小（字节）：release 标注值；清单里没有该文件（unknown_local）或 release
   * 未标注时为**本地文件实测大小**（0 = 未知，渲染侧不得显示成 0 B）。
   */
  sizeBytes: number;
  /** 清单侧 sha256（release 未带 digest 或 unknown_local 时为 null）。 */
  sha256: string | null;
  /**
   * 本地文件实测 sha256。清单端点**只按文件名判定、不读文件内容**（对 GB 级模型
   * 目录逐个算 sha 会占死主进程），因此恒为 null；UI 不得据它暗示「不一致」。
   */
  installedSha256: string | null;
  /**
   * 官方 README 映射中的角色名（去重、按表内顺序）。仅作展示标签，**不参与状态判定**；
   * 表外文件（第三方导入 / 映射未覆盖）为空数组，UI 需回退到文件名或通用文案。
   */
  characters: string[];
}

export type TtsModelInstallPhase = 'checking' | 'downloading' | 'verifying' | 'installing' | 'done';

/** 进行中的模型安装任务（同一时刻只允许一个，进度由状态端点轮询）。 */
export interface TtsModelInstallProgress {
  name: string;
  running: boolean;
  phase: TtsModelInstallPhase;
  /** 0-100；总量未知时为 -1。 */
  percent: number;
  receivedBytes: number;
  totalBytes: number;
  /** 最近一次失败原因；无则 null（长任务错误留在快照里而非瞬时 500）。 */
  error: string | null;
}

/** 清单来源：按引擎 core 版本匹配到的 tag / 回落的 latest（可能不兼容，UI 必须警示）。 */
export type TtsManifestSource = 'core-matched' | 'latest-fallback';

/** `GET /api/tts/models` 的响应。 */
export interface TtsModelsResponse {
  engineState: TtsEngineState;
  /** 官方 release tag（如 `0.16.0`；清单拉取失败或未安装引擎为 null）。 */
  manifestTag: string | null;
  /** 清单是怎么选出来的；拉取失败/未安装引擎为 null。 */
  manifestSource: TtsManifestSource | null;
  /** 匹配所用的引擎 CORE 版本（引擎离线/未提供为 null）。 */
  engineCoreVersion: string | null;
  models: TtsModelInfo[];
  /** 当前/最近一次安装任务；从未发起为 null。 */
  install: TtsModelInstallProgress | null;
  /** 清单拉取失败原因（网络不可达等）；无则 null。 */
  error: string | null;
}

/** `POST /api/tts/models/install` 的请求。 */
export interface TtsModelInstallRequest {
  name: string;
}

/** `POST /api/tts/models/import` 的请求（本地 .vvm 绝对路径，来自文件选择对话框）。 */
export interface TtsModelImportRequest {
  path: string;
}

/**
 * `POST /api/tts/models/restart-engine` 与 `POST /api/tts/models/rollback` 的响应。
 *
 * 我们执行的重启**必须**跟着 `GET /speakers` 健康检查（版本错配的 .vvm 会让
 * /speakers 500 而 /version 仍 200，实测事故见 ADR-0037 决策 5）：
 * - `restarted`：自动重启成功且健康检查通过；
 * - `restart_required`：引擎是用户自启的（我们不碰），`model` = 本次安装/导入的
 *   模型名，UI 据此提供「回滚该模型」按钮；
 * - `rolled_back`：健康检查失败 → 已把 `model` 移进隔离目录（`quarantinePath`，
 *   保留不删）并再次重启，/speakers 恢复；
 * - `engine_broken`：回滚后仍不健康（或无可回滚目标），需要用户手动处理，
 *   `quarantinePath` / `modelDir` 供 UI 给出路径。
 */
export type TtsModelRestartResult = 'restarted' | 'restart_required' | 'rolled_back' | 'engine_broken';

export interface TtsModelRestartResponse {
  result: TtsModelRestartResult;
  /** 本次重启/回滚涉及的模型名；无则 null。 */
  model: string | null;
  /** 回滚/失败原因（健康检查的原始报错）；无则 null。 */
  reason: string | null;
  /** 隔离落点（`data/tts-models/quarantine/<name>`）；未发生移出为 null。 */
  quarantinePath: string | null;
  /** 引擎的 VVM model 目录（engine_broken 时 UI 指路用）；未知为 null。 */
  modelDir: string | null;
}

/** `POST /api/tts/models/rollback` 的请求（回滚目标 = model/ 里的文件名）。 */
export interface TtsModelRollbackRequest {
  name: string;
}

/** `POST /api/tts/cache/clear` 的响应。 */
export interface TtsCacheClearResponse {
  removed: number;
}

/**
 * TTS 设置（settings.json `tts` 节的归一化形状，读写走 `/api/settings*`）。
 * 引擎路径**不在代码里给默认值**：空串 = 未手填（走注册表/默认路径自动探测），
 * 手填值只由 settings.json 承载。
 */
export interface TtsSettings {
  /** 手填引擎路径（exe 或安装目录）；空串 = 自动探测。 */
  enginePath: string;
  /** 声线 id（`TtsVoice.id`）；空串 = 首次连上引擎时取第一个角色。 */
  voiceId: string;
  /** 语速 0.5–2.0，默认 1.0（映射 VOICEVOX `speedScale`）。 */
  speed: number;
}

/** `POST /api/settings/tts` 的请求（patch 语义，任意子集）。 */
export type TtsSettingsPatch = Partial<TtsSettings>;
