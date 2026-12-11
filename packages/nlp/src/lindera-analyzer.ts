/**
 * Lindera 多语言形态素分析器（ADR-0008 / ADR-0057）。
 *
 * - 引擎：lindera 6.x（napi-rs 原生绑定，无 WASM 胶水层；npm 包自 6.0.0 起
 *   由 lindera-nodejs 改名为 lindera）
 * - 词典：ja=4 套可选 / ko=ko-dic / zh=CC-CEDICT 或 Jieba（2 选 1），外部资产按语种懒加载
 * - 英语：Lindera 不支持，走 `english-analyzer`（wink-nlp + node-lemmatizer）
 * - 用户词典：data/user-dict/<lang>.csv → buildUserDictionary 挂载
 *
 * Token.details 字段位置：
 *   - ja / zh：**按词典自身 schema 定位**（`dict-schema.ts`，ADR-0008 §26 的硬要求）。
 *     日语可换 IPADIC / IPADIC-Neologd / UniDic / SudachiDict；中文可换 CC-CEDICT / Jieba。
 *     实测硬编码 IPADIC 字段位会在 UniDic 上把 base 与 reading 整体互换（ADR-0020）。
 *   - ko：仍固定字段位（只有 ko-dic 一套词典），约定如下：
 *     ko-dic   : [0]tag [1]meaning [2]presence [3]reading [4]type [5]first_pos [6]last_pos [7]expression（无 lemma）
 *
 * 未知词（isUnknown）：details 携带 unk.def 兜底词性（嗤→名詞-一般、
 * カワイイ→名詞-固有名詞-組織），映射层保留真实词性；base=surface、无 reading。
 * 仅 details 为空的引擎异常与 tokenizeFallback 兜底输出 pos='unknown'。
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  Mode,
  Tokenizer,
  loadDictionary,
  loadUserDictionary,
  type Dictionary,
  type Token as LinderaToken,
  type UserDictionary
} from 'lindera';
import type { NlpAnalyzer, Token } from './index.js';
import { tokenizeFallback } from './index.js';
import { formatToneNumberPinyin } from './chinese-pinyin.js';
import { processKoreanTokens } from './korean-morphology.js';
import { analyzeEnglish } from './english-analyzer.js';
import { detectLanguage, containsHan, type LanguageCode, type LanguageContext } from './language.js';
import { segmentMixedScript } from './mixed-script.js';
import { katakanaToHiragana } from './reading-variants.js';
import { resolveBundledDictDir, resolveDictDir, resolveDictionaryDirectory } from './dict-paths.js';
import { loadFieldMapping, type DictFieldMapping } from './dict-schema.js';
import { DEFAULT_JA_DICT_KIND, DEFAULT_ZH_DICT_KIND } from './dict-catalog.js';

export type LinderaMode = 'normal' | 'decompose';

/**
 * 查询专用双路解析结果（ADR-0009）：
 * routed 为语种路由结果（zh/ko/en 查询保持正确），
 * jaPath 为含汉字查询追加的 IPADIC 一路（非汉字查询为 null）。
 */
export interface SearchAnalysis {
  routed: Token[];
  jaPath: Token[] | null;
}

export interface LinderaAnalyzerOptions {
  /** 词典根目录（含 lindera-ipadic/ 等）。默认 resolveDictDir()。 */
  dictDir?: string;
  /** 随包只读词典根；缺省读取 `OKASHI_BUNDLED_DICT_DIR`。 */
  bundledDictDir?: string;
  /**
   * 日语分词词典选择（ADR-0020）：目录名为 `lindera-<jaDictKind>`。
   * 默认 `DEFAULT_JA_DICT_KIND`（ipadic）。字段位由该词典的 schema 自动定位。
   */
  jaDictKind?: string;
  /**
   * 中文分词词典选择（ADR-0057）：目录名为 `lindera-<zhDictKind>`。
   * 默认 `DEFAULT_ZH_DICT_KIND`（cc-cedict）。字段位由该词典的 schema 自动定位。
   */
  zhDictKind?: string;
  /** 分词模式。Phase 0 定案 normal（回归词全过，避免复合词过度拆分）。 */
  mode?: LinderaMode;
  /** 启用用户词典的目录（内含 ja.csv / ko.csv / zh.csv，可选）。 */
  userDictDir?: string;
  /** 缺失词典时是否静默降级到 fallback token。默认 true。 */
  quiet?: boolean;
}

/** ko-dic 的固定目录名（只有一套，不像 ja / zh 那样可切换）。 */
const KO_DICT_DIR_NAME = 'lindera-ko-dic';

function cleanField(value: string | null | undefined): string | undefined {
  if (!value || value === '*') {
    return undefined;
  }
  return value;
}

function joinPos(details: string[], indexes: readonly number[]): string {
  const parts = indexes.map((index) => details[index]).filter((part) => part && part !== '*');
  return parts.length > 0 ? parts.join('-') : 'unknown';
}

/**
 * 日语 token 映射。字段位由词典自身 schema 决定（`dict-schema.ts`），
 * 因此同一份映射代码可服务 IPADIC / NEologd / UniDic / SudachiDict。
 */
function mapJapaneseToken(token: LinderaToken, mapping: DictFieldMapping): Token {
  const details = token.details;
  const surface = token.surface;
  // 未知词（isUnknown，unk.def 兜底）的 details 携带真实词性（如 嗤→名詞-一般），
  // 走正常映射保留词性使其可显示/可搜索；base/reading 为 * 时自然降级为 surface/无读音。
  // details 为空才是引擎异常，压回 'unknown'（与 tokenizeFallback 兜底同口径，可被过滤）。
  if (details.length === 0) {
    return { surface, base: surface, pos: 'unknown', lang: 'ja' };
  }
  const readingRaw = mapping.readingIndex === undefined ? undefined : cleanField(details[mapping.readingIndex]);
  const baseRaw = mapping.baseIndex === undefined ? undefined : cleanField(details[mapping.baseIndex]);
  return {
    surface,
    base: baseRaw ?? surface,
    pos: joinPos(details, mapping.posIndexes),
    reading: readingRaw ? katakanaToHiragana(readingRaw) : undefined,
    lang: 'ja'
  };
}

/**
 * 中文 token 映射。字段位由词典自身 schema 决定（`dict-schema.ts`），
 * 因此同一份映射代码可服务 Jieba（单级词性）与 CC-CEDICT（四级词性）。
 */
function mapChineseToken(token: LinderaToken, mapping: DictFieldMapping): Token {
  const details = token.details;
  const surface = token.surface;
  // 同 mapJapaneseToken：未知词 details 有词性则保留，全 * / 空才降级 unknown。
  if (details.length === 0) {
    return { surface, base: surface, pos: 'unknown', lang: 'zh' };
  }
  const readingRaw = mapping.readingIndex === undefined ? undefined : cleanField(details[mapping.readingIndex]);
  const baseRaw = mapping.baseIndex === undefined ? undefined : cleanField(details[mapping.baseIndex]);
  // base 取简体形：繁体输入 token 归一到简体，支持繁→简搜索（ADR-0008 §4.3）。
  // reading 是数字声调拼音，格式化为带声调符号拼音（ADR-0082），绝不做假名转换。
  return {
    surface,
    base: baseRaw ?? surface,
    pos: joinPos(details, mapping.posIndexes),
    reading: formatToneNumberPinyin(readingRaw),
    lang: 'zh'
  };
}

interface LoadedLang {
  tokenizer: Tokenizer;
  /** ja / zh 的字段定位由词典 schema 决定；ko 不使用（走固定字段位）。 */
  mapping?: DictFieldMapping;
}

/**
 * 多语言 Lindera 分析器。实现 NlpAnalyzer 契约：analyze() 自动路由
 * ja/ko/zh/en，调用方零感知；词典按语种首次使用时加载。
 */
export class LinderaAnalyzer implements NlpAnalyzer {
  private readonly dictDir: string;
  private readonly bundledDictDir?: string;
  private readonly mode: LinderaMode;
  private readonly userDictDir?: string;
  private readonly quiet: boolean;
  /** 日语分词词典选择（ADR-0020）：目录名为 `lindera-<kind>`。 */
  private readonly jaDictKind: string;
  /** 中文分词词典选择（ADR-0057）：目录名为 `lindera-<kind>`。 */
  private readonly zhDictKind: string;
  private readonly loaded = new Map<LanguageCode, LoadedLang | null>();
  private warnedMissing = new Set<string>();

  constructor(options?: LinderaAnalyzerOptions) {
    this.dictDir = options?.dictDir ?? resolveDictDir();
    this.bundledDictDir = options?.bundledDictDir ?? resolveBundledDictDir();
    this.mode = options?.mode ?? 'normal';
    this.userDictDir = options?.userDictDir;
    this.quiet = options?.quiet ?? true;
    this.jaDictKind = options?.jaDictKind ?? DEFAULT_JA_DICT_KIND;
    this.zhDictKind = options?.zhDictKind ?? DEFAULT_ZH_DICT_KIND;
  }

  /** 当前使用的日语分词词典 id（供状态展示与调试）。 */
  get jaDictionary(): string {
    return this.jaDictKind;
  }

  /** 当前使用的中文分词词典 id（供状态展示与调试）。 */
  get zhDictionary(): string {
    return this.zhDictKind;
  }

  /** 预加载日语词典（默认主语种）。ko/zh 保持懒加载。 */
  async warmup(): Promise<void> {
    this.getLang('ja');
  }

  private log(message: string): void {
    if (!this.quiet) {
      console.log(`[lindera] ${message}`);
    }
  }

  private warnOnce(key: string, message: string): void {
    if (this.warnedMissing.has(key)) {
      return;
    }
    this.warnedMissing.add(key);
    console.warn(`[lindera] ${message}`);
  }

  private getLang(lang: Exclude<LanguageCode, 'en'>): LoadedLang | null {
    if (this.loaded.has(lang)) {
      return this.loaded.get(lang) ?? null;
    }

    const dictPath = this.resolveLangDictPath(lang);
    let result: LoadedLang | null;
    try {
      if (!existsSync(dictPath)) {
        this.warnOnce(lang, `词典缺失：${dictPath} 不存在。运行 \`node scripts/fetch-lindera-dicts.mts\` 下载。`);
        this.loaded.set(lang, null);
        return null;
      }

      // ja / zh 的字段位必须先解析出来：schema 不可用时不降级到硬编码，
      // 因为错位的 base/reading 会污染全库，比降级到兜底 token 更糟（ADR-0020）。
      const mapping = lang === 'ja' || lang === 'zh' ? loadFieldMapping(dictPath) : undefined;

      const dictionary: Dictionary = loadDictionary(dictPath);
      const userDictionary = this.tryLoadUserDictionary(lang, dictionary);
      const tokenizerMode = Mode.fromStr(this.mode);
      const tokenizer = userDictionary
        ? new Tokenizer(dictionary, tokenizerMode, userDictionary)
        : new Tokenizer(dictionary, tokenizerMode);
      result = { tokenizer, mapping };
      this.log(
        `${lang} tokenizer ready${userDictionary ? ' (with user dictionary)' : ''}` +
          (mapping
            ? ` [dict=${mapping.dictionaryName} base=${mapping.baseFieldName ?? 'none'}@${mapping.baseIndex ?? '-'} reading@${mapping.readingIndex ?? '-'}]`
            : '')
      );
    } catch (error) {
      this.warnOnce(lang, `${lang} 词典加载失败：${error instanceof Error ? error.message : String(error)}`);
      result = null;
    }

    this.loaded.set(lang, result);
    return result;
  }

  /**
   * 解析某语种的词典目录。ja / zh 允许被各自的「分词词典选择」覆盖：
   * 由 `jaDictKind` / `zhDictKind` 决定目录名 `lindera-<kind>`；ko 走固定映射。
   */
  private resolveLangDictPath(lang: Exclude<LanguageCode, 'en'>): string {
    const id = lang === 'ja' ? this.jaDictKind : lang === 'zh' ? this.zhDictKind : 'ko-dic';
    return (
      resolveDictionaryDirectory({
        dictDir: this.dictDir,
        bundledDictDir: this.bundledDictDir,
        id
      })?.directory ?? path.join(this.dictDir, lang === 'ko' ? KO_DICT_DIR_NAME : `lindera-${id}`)
    );
  }

  /**
   * 用户词典管线：data/user-dict/<lang>.csv（三列 surface,pos,reading）
   * 由 loadUserDictionary 直接加载（官方示例用法），metadata 必须取自
   * 主词典以对齐 schema。每次加载主词典时同步加载，CSV 缺失则跳过。
   */
  private tryLoadUserDictionary(lang: Exclude<LanguageCode, 'en'>, dictionary: Dictionary): UserDictionary | null {
    if (!this.userDictDir) {
      return null;
    }
    const csvPath = path.join(this.userDictDir, `${lang}.csv`);
    if (!existsSync(csvPath)) {
      return null;
    }

    const content = readFileSync(csvPath, 'utf8');
    const hasEntry = content.split(/\r?\n/).some((line) => line.trim().length > 0 && !line.startsWith('#'));
    if (!hasEntry) {
      return null;
    }

    try {
      const userDictionary = loadUserDictionary(csvPath, dictionary.metadata());
      this.log(`user dictionary loaded: ${csvPath}`);
      return userDictionary;
    } catch (error) {
      this.warnOnce(
        `user-${lang}`,
        `用户词典加载失败（忽略）：${error instanceof Error ? error.message : String(error)}`
      );
      return null;
    }
  }

  tokenizeLine(text: string, context?: LanguageContext): Token[] {
    const cleaned = text.trim();
    if (!cleaned) {
      return [];
    }

    const lang = detectLanguage(cleaned, context);
    if (lang === null) {
      return [];
    }
    return this.tokenizeAs(cleaned, lang, context);
  }

  /**
   * 按显式指定语种分词（不做语种检测）。
   *
   * 索引/富化/调试页走这里；非英语路由会按纯拉丁段混合分段（`forcedLanguage`
   * 调试模式除外）。搜索双路分析必须走内部的无混合分段路径，避免查询召回漂移。
   */
  tokenizeAs(text: string, lang: LanguageCode, context?: LanguageContext): Token[] {
    const cleaned = text.trim();
    if (!cleaned) {
      return [];
    }
    return this.tokenizeByLanguage(cleaned, lang, context, !context?.forcedLanguage);
  }

  private tokenizeByLanguage(
    text: string,
    lang: LanguageCode,
    context: LanguageContext | undefined,
    allowMixedScript: boolean
  ): Token[] {
    if (lang === 'en') {
      return analyzeEnglish(text);
    }

    if (allowMixedScript) {
      const segments = segmentMixedScript(text, lang);
      if (segments.some((segment) => segment.kind === 'latin')) {
        const tokens = segments.flatMap((segment) => {
          if (segment.kind === 'neutral') {
            return [];
          }
          if (segment.kind === 'latin') {
            return analyzeEnglish(segment.text);
          }
          return this.tokenizeSourceLanguage(segment.text, lang, context);
        });
        return tokens.length > 0 ? tokens : tokenizeFallback(text, context);
      }
    }

    return this.tokenizeSourceLanguage(text, lang, context);
  }

  /** 用行路由语种的原分析器处理一段文本；不含混合脚本分段。 */
  private tokenizeSourceLanguage(text: string, lang: Exclude<LanguageCode, 'en'>, context?: LanguageContext): Token[] {
    const loaded = this.getLang(lang);
    if (!loaded) {
      return tokenizeFallback(text, { songPrimary: context?.songPrimary, forcedLanguage: lang });
    }

    // ja / zh 的映射器需要词典 schema 定位结果；若它缺失说明加载期出了岔子，
    // 此时宁可回退兜底 token 也不要按未知字段位硬猜（错位数据会污染全库）。
    if ((lang === 'ja' || lang === 'zh') && !loaded.mapping) {
      this.warnOnce(`${lang}-mapping`, `${lang} 词典缺少字段定位（schema 未就绪），回退兜底 token。`);
      return tokenizeFallback(text, { songPrimary: context?.songPrimary, forcedLanguage: lang });
    }

    try {
      const rawTokens = loaded.tokenizer.tokenize(text);
      const tokens = (
        lang === 'ko'
          ? processKoreanTokens(text, rawTokens)
          : rawTokens.map((token) =>
              lang === 'ja'
                ? mapJapaneseToken(token, loaded.mapping as DictFieldMapping)
                : mapChineseToken(token, loaded.mapping as DictFieldMapping)
            )
      ).filter((token) => token.surface.trim().length > 0);
      return tokens.length > 0
        ? tokens
        : tokenizeFallback(text, { songPrimary: context?.songPrimary, forcedLanguage: lang });
    } catch (error) {
      this.warnOnce(
        `tokenize-${lang}`,
        `${lang} 分词失败，回退兜底：${error instanceof Error ? error.message : String(error)}`
      );
      return tokenizeFallback(text, { songPrimary: context?.songPrimary, forcedLanguage: lang });
    }
  }

  /** 查询专用：保持行级（不混合分段）分析，双路搜索口径不随索引 token 契约漂移。 */
  private tokenizeLineUnmixed(text: string, lang: LanguageCode): Token[] {
    return lang === 'en' ? analyzeEnglish(text) : this.tokenizeSourceLanguage(text, lang);
  }

  async analyze(text: string, context?: LanguageContext): Promise<Token[]> {
    return this.tokenizeLine(text, context);
  }

  /**
   * 查询专用双路解析（ADR-0009）。
   *
   * 纯汉字文本无假名线索，detectLanguage 判 zh → base 被 CC-CEDICT 简体化，
   * 与日语索引的 base_form 错位漏检（夢→梦）。因此含汉字且路由非 ja 的查询
   * 追加 IPADIC 一路（jaPath），调用方取两路 base 并集构造候选。
   * 行级索引路由不受影响（中文翻译歌词行仍走 zh）。
   */
  async analyzeForSearch(text: string): Promise<SearchAnalysis> {
    const cleaned = text.trim();
    if (!cleaned) {
      return { routed: [], jaPath: null };
    }

    const lang = detectLanguage(cleaned);
    const routed = lang === null ? [] : this.tokenizeLineUnmixed(cleaned, lang);
    const jaPath =
      lang !== null && lang !== 'ja' && containsHan(cleaned) ? this.tokenizeLineUnmixed(cleaned, 'ja') : null;

    return { routed, jaPath };
  }

  /**
   * 批量分词。native 绑定单次调用开销 ~0.013ms（Phase 0 实测），
   * 不再需要 ADR-0007 的 \n 拼接技巧，直接逐行调用。
   */
  async analyzeBatch(texts: string[], contexts?: Array<LanguageContext | null>): Promise<Token[][]> {
    return texts.map((text, index) => this.tokenizeLine(text, contexts?.[index] ?? undefined));
  }
}
