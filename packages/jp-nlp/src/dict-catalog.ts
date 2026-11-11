/**
 * 分词词典目录（ADR-0020 / ADR-0057）——可下载/可配置的官方分词词典清单。
 *
 * 这是**静态清单**：只描述"有哪些词典、怎么取、什么形状"，不含"本机是否已下载"
 * 这一状态（那由 `dict-install.ts` 检查）。UI、下载器、CLI 脚本共用这一份，
 * 避免出现第二份镜像拷贝（ADR-0011 记录的债务模式）。
 *
 * ## 官方范围（ADR-0057）
 *
 * 官方共 7 套：日语 4 套（学习 + 搜索）、中文 2 套（CC-CEDICT / Jieba，仅词汇搜索）、
 * 韩语 1 套（ko-dic，仅词汇搜索）。中文 2 选 1；韩语只有一套，安装即生效。
 *
 * ## 版本必须与引擎绑定对齐
 *
 * 词典的二进制格式与 `lindera`（v6.0.0 起由 `lindera-nodejs` 改名）绑定版本绑定
 * （官方有 `migration_v5_to_v6` 破坏性变更文档：v5.3.0 起词典格式为 v2），因此
 * **下载版本由运行时绑定版本推导**，不写死、也不让用户选。取"最新"会得到引擎
 * 读不了的词典。
 *
 * ## SudachiDict 与 Jieba 的状态
 *
 * 官方预构建资产 `lindera-sudachidict-*.zip` 自 v6.0.0 起发布；
 * `lindera-jieba-*.zip` 自 v6.2.0 起发布。二者都按 `minBindingVersion` 标注可用性，
 * 由运行时与绑定版本比较得出。
 */

/** 下载来源：Lindera 官方 GitHub Releases。 */
export const LINDERA_RELEASES_BASE = 'https://github.com/lindera/lindera/releases/download';

/** 未配置或配置无效时使用的日语词典。 */
export const DEFAULT_JA_DICT_KIND = 'ipadic';

/** 未配置或配置无效时使用的中文词典。 */
export const DEFAULT_ZH_DICT_KIND = 'cc-cedict';

export interface TokenizerDictionarySpec {
  /** 词典 id，同时是目录名后缀（`lindera-<id>`）与资产名中段（`lindera-<id>-<ver>.zip`）。 */
  id: string;
  /** 界面展示名。 */
  label: string;
  /** 一句话说明用途与代价，用于设置页副文案。 */
  description: string;
  /** 该词典服务的语种。 */
  language: 'ja' | 'ko' | 'zh';
  /**
   * 是否允许用户在设置页切换。
   * - ja：四套，4 选 1；
   * - zh：两套，2 选 1；
   * - ko：只有一套，安装即生效，不开放「选用」。
   */
  configurable: boolean;
  /**
   * zip 体积的**近似值（字节）**，取自 v6.2.0 的官方资产。
   * 仅用于**下载前的磁盘空间预估**；真实体积以响应头 `Content-Length` 为准
   * （不同 release 版本体积会有出入）。
   */
  approxSizeBytes: number;
  /**
   * 官方发布的 zip 的 sha256（取自 GitHub Release 资产摘要并独立复核）。
   * `null` = **尚未登记**：下载器会放行并在完成后打印哈希，供人工回填此处。
   */
  sha256: string | null;
  /**
   * 能加载该词典所需的**最低引擎绑定版本**。低于此版本的绑定读不了它的二进制格式。
   */
  minBindingVersion: string;
}

/**
 * 全部受管分词词典。顺序即设置页三组内的展示顺序。
 *
 * 中文两项标 `configurable: true`（2 选 1）；韩语只有一套，标 `false`（安装即生效）。
 * 所有项都必须在清单内，`pnpm fetch:dicts` 才有办法装出来。
 */
export const TOKENIZER_DICTIONARIES: readonly TokenizerDictionarySpec[] = [
  {
    id: 'ipadic',
    label: 'IPADIC',
    description: '默认词典，形态素粒度较细，与既有索引口径一致。',
    language: 'ja',
    configurable: true,
    approxSizeBytes: 10519550,
    sha256: '5ed4bba6b429030b0387df67d40d5751d35dedef0306f4bac6d957cad5f04b72',
    minBindingVersion: '5.0.0'
  },
  {
    id: 'ipadic-neologd',
    label: 'IPADIC NEologd',
    description: '在 IPADIC 基础上大量收录新词与专有名词，体积最大。',
    language: 'ja',
    configurable: true,
    approxSizeBytes: 140741186,
    sha256: 'b941e41a27fee042fc932fb6d5ebc58946c1e5e9a21088b9e026e31964370070',
    minBindingVersion: '5.0.0'
  },
  {
    id: 'unidic',
    label: 'UniDic',
    description: '词性体系与 IPADIC 不同（な-形容词为「形状詞」），切分粒度较粗。',
    language: 'ja',
    configurable: true,
    approxSizeBytes: 46359822,
    sha256: '45dc294a729afefb513f5732aff025bf530e54ae52b2cea22618f44e9acdda81',
    minBindingVersion: '5.0.0'
  },
  {
    id: 'sudachidict',
    label: 'SudachiDict',
    description: 'Sudachi 系词典。词典形取 normalized_form，词性体系与 IPADIC 不同。',
    language: 'ja',
    configurable: true,
    approxSizeBytes: 131520470,
    sha256: 'e382909b0336f2d62a41bb1b8c74d5d0462dd547445c7baffc5d03d47aedebf7',
    minBindingVersion: '6.0.0'
  },
  {
    id: 'cc-cedict',
    label: 'Chinese (CC-CEDICT)',
    description: 'CC-CEDICT 词典型分词，四级词性，带拼音与繁简对照；体积较小。仅用于词汇搜索。',
    language: 'zh',
    configurable: true,
    approxSizeBytes: 7251586,
    sha256: 'b1f29c50f9a0c55929d9e2dad455a384259207f22b09e921559ae8a30a6a7dca',
    minBindingVersion: '5.0.0'
  },
  {
    id: 'jieba',
    label: 'Chinese (Jieba)',
    description: 'Jieba 词频词典分词，切分粒度与 CC-CEDICT 不同，带拼音与繁简对照；体积较大。仅用于词汇搜索。',
    language: 'zh',
    configurable: true,
    approxSizeBytes: 13788270,
    sha256: '0a8cad099ba3d28570dbd7502963503cf4fb55a6742d4ffd72b1db77d4f08163',
    minBindingVersion: '6.2.0'
  },
  {
    id: 'ko-dic',
    label: 'Korean (ko-dic)',
    description: '韩语标准分词词典，无词形还原。仅用于词汇搜索。',
    language: 'ko',
    configurable: false,
    approxSizeBytes: 19876022,
    sha256: '3458c54ce21618693221ad9af2a49f547b40f0e50a7e19ca20cfa781673f3ed0',
    minBindingVersion: '5.0.0'
  }
];

/** 用户可配置的日语分词词典（设置页日语组）。 */
export const JA_TOKENIZER_DICTIONARIES: readonly TokenizerDictionarySpec[] = TOKENIZER_DICTIONARIES.filter(
  (spec) => spec.language === 'ja' && spec.configurable
);

/** 用户可配置的中文分词词典（设置页中文组，2 选 1）。 */
export const ZH_TOKENIZER_DICTIONARIES: readonly TokenizerDictionarySpec[] = TOKENIZER_DICTIONARIES.filter(
  (spec) => spec.language === 'zh' && spec.configurable
);

/** 按 id 取词典声明（含不可配置项——下载器需要）；未知 id 返回 undefined。 */
export function findTokenizerDictionary(id: string): TokenizerDictionarySpec | undefined {
  return TOKENIZER_DICTIONARIES.find((spec) => spec.id === id);
}

/** 该 id 是否在受管清单内。 */
export function isKnownTokenizerDictionary(id: string): boolean {
  return findTokenizerDictionary(id) !== undefined;
}

/** 该 id 是否是可被用户选择的分词词典（日语四项 + 中文两项）。 */
export function isSelectableTokenizerDictionary(id: string): boolean {
  return findTokenizerDictionary(id)?.configurable === true;
}

/** 该 id 是否属于日语词典（供只需要日语口径的调用方使用）。 */
export function isJapaneseTokenizerDictionary(id: string): boolean {
  return findTokenizerDictionary(id)?.language === 'ja';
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

/** 设置文件里「分词词典选择」的形状（`data/settings.json` 的子集）。 */
export interface TokenizerDictionarySettings {
  /** **期望**值：用户选择的日语词典。重建索引时以它为准。 */
  ja?: string;
  /**
   * **生效**值：当前索引实际是用哪套日语词典建的，由重建成功后回填。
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
  /** **期望**值：用户选择的中文词典（2 选 1，默认 cc-cedict）。 */
  zh?: string;
  /** **生效**值：当前索引实际使用的中文词典，重建成功后回填。语义与 `effectiveJa` 相同。 */
  effectiveZh?: string;
}

/**
 * 日语期望值（重建用）：显式 > 环境变量 > `settings.ja` > 默认。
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
  const settingsCandidates = input?.prefer === 'effective' ? [settings?.effectiveJa, settings?.ja] : [settings?.ja];
  const candidates = [input?.explicit, input?.env?.OKASHI_TOKENIZER_DICT_JA, ...settingsCandidates];
  for (const candidate of candidates) {
    const trimmed = typeof candidate === 'string' ? candidate.trim() : '';
    if (trimmed && JA_TOKENIZER_DICTIONARIES.some((spec) => spec.id === trimmed)) {
      return trimmed;
    }
  }
  return DEFAULT_JA_DICT_KIND;
}

/**
 * 中文期望值（重建用）：显式 > `OKASHI_TOKENIZER_DICT_ZH` > `settings.zh` > 默认。
 * 与 `resolveJaDictKind` 同构；候选必须在中文两项内。
 */
export function resolveZhDictKind(input?: {
  explicit?: string | null;
  env?: Record<string, string | undefined>;
  settings?: TokenizerDictionarySettings | null;
  prefer?: 'desired' | 'effective';
}): string {
  const settings = input?.settings;
  const settingsCandidates = input?.prefer === 'effective' ? [settings?.effectiveZh, settings?.zh] : [settings?.zh];
  const candidates = [input?.explicit, input?.env?.OKASHI_TOKENIZER_DICT_ZH, ...settingsCandidates];
  for (const candidate of candidates) {
    const trimmed = typeof candidate === 'string' ? candidate.trim() : '';
    if (trimmed && ZH_TOKENIZER_DICTIONARIES.some((spec) => spec.id === trimmed)) {
      return trimmed;
    }
  }
  return DEFAULT_ZH_DICT_KIND;
}
