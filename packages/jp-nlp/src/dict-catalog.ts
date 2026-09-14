/**
 * 分词词典目录（ADR-0020）——可下载/可配置的日语分词词典清单。
 *
 * 这是**静态清单**：只描述"有哪些词典、怎么取、什么形状"，不含"本机是否已下载"
 * 这一状态（那由 `dict-install.ts` 检查）。UI、下载器、CLI 脚本共用这一份，
 * 避免出现第二份镜像拷贝（ADR-0011 记录的债务模式）。
 *
 * ## 版本必须与引擎绑定对齐
 *
 * 词典的二进制格式与 `lindera-nodejs` 绑定版本绑定（官方有 `migration_v5_to_v6`
 * 破坏性变更文档），因此**下载版本由运行时绑定版本推导**，不写死、也不让用户选。
 * 取"最新"会得到引擎读不了的词典。
 *
 * ## SudachiDict 的当前状态
 *
 * 官方预构建资产 `lindera-sudachidict-*.zip` **只随 v6.0.0 发布**（v5.0.x / v5.1 /
 * v5.2 / v5.3 均无），而 npm `lindera-nodejs` 尚无 6.x（最新 5.3.0）。因此绑定 5.x
 * 下它**不可用**。处置：照常声明 + 标注 `minBindingVersion`，可用性由运行时与绑定
 * 版本比较得出——UI 据此禁用并说明原因；**绑定升级后自动变为可用，无需改代码**。
 */

/** 下载来源：Lindera 官方 GitHub Releases。 */
export const LINDERA_RELEASES_BASE = 'https://github.com/lindera/lindera/releases/download';

/** 未配置或配置无效时使用的词典。 */
export const DEFAULT_JA_DICT_KIND = 'ipadic';

export interface TokenizerDictionarySpec {
  /** 词典 id，同时是目录名后缀（`lindera-<id>`）与资产名中段（`lindera-<id>-<ver>.zip`）。 */
  id: string;
  /** 界面展示名。 */
  label: string;
  /** 一句话说明用途与代价，用于设置页副文案。 */
  description: string;
  /** 该词典服务的语种。只有 ja 且 configurable 的项才允许用户切换。 */
  language: 'ja' | 'ko' | 'zh';
  /**
   * 是否允许用户在设置页切换。中/韩链路本任务不开放配置（官方各只有一套可用词典，
   * 没有可选项），但它们**仍在清单内**，因为 `pnpm fetch:dicts` 要能把它们装出来。
   */
  configurable: boolean;
  /**
   * zip 体积的**近似值（字节）**，取自 v5.0.1 的官方资产。
   * 仅用于**下载前的磁盘空间预估**；真实体积以响应头 `Content-Length` 为准
   * （不同 release 版本体积会有出入，例如 NEologd 在 5.3.0 已降到约 134MB）。
   */
  approxSizeBytes: number;
  /**
   * 官方发布的 zip 的 sha256（自行采集，官方 Releases 不发校验值）。
   * `null` = **尚未采集**：下载器会放行并在完成后打印哈希，供人工回填此处。
   */
  sha256: string | null;
  /**
   * 能加载该词典所需的**最低引擎绑定版本**。低于此版本的绑定读不了它的二进制格式。
   */
  minBindingVersion: string;
}

/**
 * 全部受管分词词典。顺序即界面展示顺序（可配置的日语项在前，`ipadic` 为默认）。
 *
 * 中/韩两项标 `configurable: false`：它们的字段位在引擎里仍走固定映射，
 * 本任务不开放切换，但下载器需要能装它们（新环境引导）。
 */
export const TOKENIZER_DICTIONARIES: readonly TokenizerDictionarySpec[] = [
  {
    id: 'ipadic',
    label: 'IPADIC',
    description: '默认词典，形态素粒度较细，与既有索引口径一致。',
    language: 'ja',
    configurable: true,
    approxSizeBytes: 15879934,
    sha256: 'f499256b8a1b24b5cedbb1ff6fc3358356bdd0f108dbbfe68119da348e5145c8',
    minBindingVersion: '5.0.0'
  },
  {
    id: 'ipadic-neologd',
    label: 'IPADIC NEologd',
    description: '在 IPADIC 基础上大量收录新词与专有名词，体积最大。',
    language: 'ja',
    configurable: true,
    approxSizeBytes: 305113569,
    sha256: '6fdfa606cd42fc6daf16ac5883a3864c8afeb3de3c8cf825a81d178d55f31583',
    minBindingVersion: '5.0.0'
  },
  {
    id: 'unidic',
    label: 'UniDic',
    description: '词性体系与 IPADIC 不同（な-形容词为「形状詞」），切分粒度较粗。',
    language: 'ja',
    configurable: true,
    approxSizeBytes: 54469218,
    sha256: '660ca71272a87f9304bfc6ee530f431263263156df115ba90f4f504cfb8cd18d',
    minBindingVersion: '5.0.0'
  },
  {
    id: 'sudachidict',
    label: 'SudachiDict',
    description: 'Sudachi 系词典。需要 lindera-nodejs 6.0.0 及以上，当前绑定版本无法加载。',
    language: 'ja',
    configurable: true,
    // v6.0.0 才有了 lindera-sudachidict 预构建资产，本机绑定为 5.x，无 5.x 体积可采。
    approxSizeBytes: 0,
    sha256: null,
    minBindingVersion: '6.0.0'
  },
  {
    id: 'ko-dic',
    label: 'Korean (ko-dic)',
    description: '韩语分词词典。字段位固定，不开放切换。',
    language: 'ko',
    configurable: false,
    approxSizeBytes: 36533438,
    sha256: '69885c6d6d573dc8a8f004b0d23e6c3b6a012e49701552366647767c9a4e4df7',
    minBindingVersion: '5.0.0'
  },
  {
    id: 'cc-cedict',
    label: 'Chinese (CC-CEDICT)',
    description: '中文分词词典。字段位固定，不开放切换。',
    language: 'zh',
    configurable: false,
    approxSizeBytes: 10522236,
    sha256: '5d69b526c52f0ebca18469918931607befca76d900cd27c62ee176b5d404acd8',
    minBindingVersion: '5.0.0'
  }
];

/** 用户可配置的日语分词词典（设置页只展示这些）。 */
export const JA_TOKENIZER_DICTIONARIES: readonly TokenizerDictionarySpec[] = TOKENIZER_DICTIONARIES.filter(
  (spec) => spec.language === 'ja' && spec.configurable
);

/** 按 id 取词典声明（含不可配置项——下载器需要）；未知 id 返回 undefined。 */
export function findTokenizerDictionary(id: string): TokenizerDictionarySpec | undefined {
  return TOKENIZER_DICTIONARIES.find((spec) => spec.id === id);
}

/** 该 id 是否在受管清单内（含中/韩）。 */
export function isKnownTokenizerDictionary(id: string): boolean {
  return findTokenizerDictionary(id) !== undefined;
}

/** 该 id 是否是可被用户选择的分词词典（仅日语四项）。 */
export function isConfigurableTokenizerDictionary(id: string): boolean {
  return JA_TOKENIZER_DICTIONARIES.some((spec) => spec.id === id);
}

/** 语义化版本比较：a < b 返回 -1，相等返回 0，a > b 返回 1。只比较数字段。 */
export function compareSemver(a: string, b: string): number {
  const parse = (value: string): number[] =>
    value
      .split('.')
      .map((part) => Number.parseInt(part, 10))
      .map((part) => (Number.isFinite(part) ? part : 0));
  const left = parse(a);
  const right = parse(b);
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i += 1) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) {
      return diff < 0 ? -1 : 1;
    }
  }
  return 0;
}

/** 给定引擎绑定版本，该词典是否可被加载。 */
export function isDictionaryAvailable(spec: TokenizerDictionarySpec, bindingVersion: string): boolean {
  return compareSemver(bindingVersion, spec.minBindingVersion) >= 0;
}

/** 词典目录名（相对 `data/dicts/`）。 */
export function dictionaryDirName(id: string): string {
  return `lindera-${id}`;
}

/** 给定版本时该词典的 Release 资产文件名。注意 tag 带 `v`，资产名不带。 */
export function dictionaryAssetName(id: string, version: string): string {
  return `lindera-${id}-${version}.zip`;
}

/** 给定版本时该词典的下载地址。 */
export function dictionaryDownloadUrl(id: string, version: string): string {
  return `${LINDERA_RELEASES_BASE}/v${version}/${dictionaryAssetName(id, version)}`;
}

/** 设置文件里「日语分词词典选择」的形状（`data/settings.json` 的子集）。 */
export interface TokenizerDictionarySettings {
  /** **期望**值：用户选择的词典。重建索引时以它为准。 */
  ja?: string;
  /**
   * **生效**值：当前索引实际是用哪套词典建的，由重建成功后回填。
   *
   * 为什么需要它：换词典必须付一次全库重建。若查询侧在用户"选中"的瞬间就切过去，
   * 而索引还是旧的，就会出现「查询侧 UniDic / 索引侧 IPADIC」的静默错配——搜索结果
   * 与词频统计都会变得没有道理，且不报错。因此：
   *   - **查询侧（搜索、分词调试）用生效值**，与索引始终同源；
   *   - **重建用期望值**（这正是要建成的样子）；
   *   - 两者不一致时，界面明示「已选 X，索引仍是 Y，需重建」。
   * 旧配置无此字段时回落期望值，行为不变。
   */
  effectiveJa?: string;
}

/**
 * 期望值（重建用）：显式 > 环境变量 > `settings.ja` > 默认。
 * 无效或不可用的选择一律回落默认，保证旧环境行为不变。
 */
export function resolveJaDictKind(input?: {
  explicit?: string | null;
  env?: Record<string, string | undefined>;
  settings?: TokenizerDictionarySettings | null;
  /**
   * 取哪个语义的值：
   *   - `'desired'`（默认）——用户选择，重建索引时使用
   *   - `'effective'`——当前索引实际使用的，查询侧使用（与索引同源）
   */
  prefer?: 'desired' | 'effective';
}): string {
  const settings = input?.settings;
  const settingsCandidates =
    input?.prefer === 'effective' ? [settings?.effectiveJa, settings?.ja] : [settings?.ja];
  const candidates = [input?.explicit, input?.env?.OKASHI_TOKENIZER_DICT_JA, ...settingsCandidates];
  for (const candidate of candidates) {
    const trimmed = typeof candidate === 'string' ? candidate.trim() : '';
    if (trimmed && isConfigurableTokenizerDictionary(trimmed)) {
      return trimmed;
    }
  }
  return DEFAULT_JA_DICT_KIND;
}
