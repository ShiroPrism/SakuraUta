/**
 * 分词词典配置的 API 契约（ADR-0020）。
 *
 * renderer 与主进程之间只走进程内 HTTP（与曲库设置、词典导入同一条通道），
 * 故这里同时是前端类型与后端响应形状的单一来源。
 */

/** 单套词典的展示与状态。 */
export interface TokenizerDictionaryItem {
  id: string;
  label: string;
  description: string;
  /** zip 近似体积（字节）；`0` 表示未知（如 v6 才存在的 SudachiDict）。 */
  approxSizeBytes: number;
  /** 该词典要求的最低引擎绑定版本。 */
  minBindingVersion: string;
  /**
   * 当前绑定版本能否加载它。false 时界面必须禁用并展示原因，
   * 而不是把它从列表里藏掉（藏掉会让用户以为功能缺失）。
   */
  available: boolean;
  /** 本机是否已安装且经验证（目录完整 + pin 命中）。 */
  installed: boolean;
  /** 已安装的版本（未安装为 null）。 */
  installedVersion: string | null;
  /** 是否为当前**生效**（当前索引所用）的词典。 */
  effective: boolean;
  /** 是否为用户**已选择**（目标）的词典。 */
  selected: boolean;
  /** 是否正在下载。 */
  downloading: boolean;
  /** 下载进度百分比；不可知时为 null。 */
  progressPercent: number | null;
  /** 已下载字节 / 总字节（下载中才有意义）。 */
  receivedBytes: number;
  totalBytes: number;
  /** 最近一次下载失败的原因；无则 null。 */
  error: string | null;
  /** 官方校验值未采集时为 false——首次下载后需要人工回填 catalog。 */
  sha256Pinned: boolean;
}

/** `GET /api/tokenizer-dictionaries` 的响应。 */
export interface TokenizerDictionariesResponse {
  /** 引擎绑定版本；词典版本由它推导。 */
  bindingVersion: string;
  /** 用户选择的目标词典（重建后生效）。 */
  desired: string;
  /** 当前索引实际使用的词典。 */
  effective: string;
  /** 两者不一致 → 需要重建索引才能让选择生效。 */
  rebuildRequired: boolean;
  /** 是否正在重建（重建中不提供下载/切换，避免中途换口径）。 */
  rebuilding: boolean;
  items: TokenizerDictionaryItem[];
}

/** `POST /api/tokenizer-dictionaries/download` 的请求。 */
export interface TokenizerDictionaryDownloadRequest {
  id: string;
}

/** `POST /api/tokenizer-dictionaries/select` 的请求。 */
export interface TokenizerDictionarySelectRequest {
  id: string;
}

/** `POST /api/tokenizer-dictionaries/select` 的响应。 */
export interface TokenizerDictionarySelectResponse {
  selected: string;
  /** 选中后是否必须重建索引才会生效。 */
  rebuildRequired: boolean;
}
