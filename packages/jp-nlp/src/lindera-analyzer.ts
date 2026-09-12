/**
 * Lindera 多语言形态素分析器（ADR-0008）。
 *
 * - 引擎：lindera-nodejs 5.x（napi-rs 原生绑定，无 WASM 胶水层）
 * - 词典：ja=IPADIC / ko=ko-dic / zh=CC-CEDICT，外部资产按语种懒加载
 * - 英语：Lindera 不支持，走内置 tokenizeEnglish
 * - 用户词典：data/user-dict/<lang>.csv → buildUserDictionary 挂载
 *
 * Token.details 字段位置来自各词典 metadata.json schema（v5.0.1 实测核验），
 * 词典版本 pin 在 scripts/fetch-lindera-dicts.mjs，字段常量随之固定：
 *   ipadic   : [0-3]词性四级 [4]活用型 [5]活用形 [6]base_form [7]reading(片假名) [8]pronunciation
 *   ko-dic   : [0]tag [1]meaning [2]presence [3]reading [4]type [5]first_pos [6]last_pos [7]expression（无 lemma）
 *   cc-cedict: [0-3]词性四级 [4]pinyin [5]traditional [6]simplified [7]definition
 *
 * 未知词（isUnknown）：details 携带 unk.def 兜底词性（嗤→名詞-一般、
 * カワイイ→名詞-固有名詞-組織），映射层保留真实词性；base=surface、无 reading。
 * 仅 details 为空的引擎异常与 tokenizeFallback 兜底输出 pos='unknown'。
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  Tokenizer,
  loadDictionary,
  loadUserDictionary,
  type Dictionary,
  type Token as LinderaToken,
  type UserDictionary
} from 'lindera-nodejs';
import type { JpNlpAnalyzer, Token } from './index.js';
import { tokenizeFallback } from './index.js';
import { tokenizeEnglish } from './en-tokenizer.js';
import { detectLanguage, containsHan, type LanguageCode, type LanguageContext } from './language.js';
import { katakanaToHiragana } from './reading-variants.js';
import { resolveDictDir } from './dict-paths.js';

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
  /** 分词模式。Phase 0 定案 normal（回归词全过，避免复合词过度拆分）。 */
  mode?: LinderaMode;
  /** 启用用户词典的目录（内含 ja.csv / ko.csv / zh.csv，可选）。 */
  userDictDir?: string;
  /** 缺失词典时是否静默降级到 fallback token。默认 true。 */
  quiet?: boolean;
}

const IPADIC_FIELD = { posStart: 0, posEnd: 3, baseForm: 6, reading: 7 };
const KO_DIC_FIELD = { tag: 0, reading: 3 };
const CC_CEDICT_FIELD = { posStart: 0, posEnd: 3, pinyin: 4, simplified: 6 };

const LANG_DICT_DIR_NAME: Record<Exclude<LanguageCode, 'en'>, string> = {
  ja: 'lindera-ipadic',
  ko: 'lindera-ko-dic',
  zh: 'lindera-cc-cedict'
};

function cleanField(value: string | null | undefined): string | undefined {
  if (!value || value === '*') {
    return undefined;
  }
  return value;
}

function joinPos(details: string[], start: number, end: number): string {
  const parts = details.slice(start, end + 1).filter((p) => p && p !== '*');
  return parts.length > 0 ? parts.join('-') : 'unknown';
}

function mapJapaneseToken(token: LinderaToken): Token {
  const details = token.details;
  const surface = token.surface;
  // 未知词（isUnknown，unk.def 兜底）的 details 携带真实词性（如 嗤→名詞-一般），
  // 走正常映射保留词性使其可显示/可搜索；base/reading 为 * 时自然降级为 surface/无读音。
  // details 为空才是引擎异常，压回 'unknown'（与 tokenizeFallback 兜底同口径，可被过滤）。
  if (details.length === 0) {
    return { surface, base: surface, pos: 'unknown', lang: 'ja' };
  }
  const readingKatakana = cleanField(details[IPADIC_FIELD.reading]);
  return {
    surface,
    base: cleanField(details[IPADIC_FIELD.baseForm]) ?? surface,
    pos: joinPos(details, IPADIC_FIELD.posStart, IPADIC_FIELD.posEnd),
    reading: readingKatakana ? katakanaToHiragana(readingKatakana) : undefined,
    lang: 'ja'
  };
}

function mapKoreanToken(token: LinderaToken): Token {
  const details = token.details;
  const surface = token.surface;
  // 同 mapJapaneseToken：未知词 details 有词性则保留，全 * / 空才降级 unknown。
  if (details.length === 0) {
    return { surface, base: surface, pos: 'unknown', lang: 'ko' };
  }
  // ko-dic 无 lemma 字段（官方 README 明示）：base 取 surface，
  // 活用还原留待未来规则层（ADR-0008 已知缺口）。
  return {
    surface,
    base: surface,
    pos: cleanField(details[KO_DIC_FIELD.tag]) ?? 'unknown',
    reading: cleanField(details[KO_DIC_FIELD.reading]),
    lang: 'ko'
  };
}

function mapChineseToken(token: LinderaToken): Token {
  const details = token.details;
  const surface = token.surface;
  // 同 mapJapaneseToken：未知词 details 有词性则保留，全 * / 空才降级 unknown。
  if (details.length === 0) {
    return { surface, base: surface, pos: 'unknown', lang: 'zh' };
  }
  // base 取简体形：繁体输入 token 归一到简体，支持繁→简搜索（ADR-0008 §4.3）。
  return {
    surface,
    base: cleanField(details[CC_CEDICT_FIELD.simplified]) ?? surface,
    pos: joinPos(details, CC_CEDICT_FIELD.posStart, CC_CEDICT_FIELD.posEnd),
    reading: cleanField(details[CC_CEDICT_FIELD.pinyin]),
    lang: 'zh'
  };
}

interface LoadedLang {
  tokenizer: Tokenizer;
}

/**
 * 多语言 Lindera 分析器。实现 JpNlpAnalyzer 契约：analyze() 自动路由
 * ja/ko/zh/en，调用方零感知；词典按语种首次使用时加载。
 */
export class LinderaAnalyzer implements JpNlpAnalyzer {
  private readonly dictDir: string;
  private readonly mode: LinderaMode;
  private readonly userDictDir?: string;
  private readonly quiet: boolean;
  private readonly loaded = new Map<LanguageCode, LoadedLang | null>();
  private warnedMissing = new Set<string>();

  constructor(options?: LinderaAnalyzerOptions) {
    this.dictDir = options?.dictDir ?? resolveDictDir();
    this.mode = options?.mode ?? 'normal';
    this.userDictDir = options?.userDictDir;
    this.quiet = options?.quiet ?? true;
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

    const dictPath = path.join(this.dictDir, LANG_DICT_DIR_NAME[lang]);
    let result: LoadedLang | null;
    try {
      if (!existsSync(dictPath)) {
        this.warnOnce(lang, `词典缺失：${dictPath} 不存在。运行 \`node scripts/fetch-lindera-dicts.mjs\` 下载。`);
        this.loaded.set(lang, null);
        return null;
      }

      const dictionary: Dictionary = loadDictionary(dictPath);
      const userDictionary = this.tryLoadUserDictionary(lang, dictionary);
      const tokenizer = userDictionary
        ? new Tokenizer(dictionary, this.mode, userDictionary)
        : new Tokenizer(dictionary, this.mode);
      result = { tokenizer };
      this.log(`${lang} tokenizer ready${userDictionary ? ' (with user dictionary)' : ''}`);
    } catch (error) {
      this.warnOnce(lang, `${lang} 词典加载失败：${error instanceof Error ? error.message : String(error)}`);
      result = null;
    }

    this.loaded.set(lang, result);
    return result;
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
    return this.tokenizeAs(cleaned, lang);
  }

  /** 按显式指定语种分词（不做语种检测）。供双路搜索分析使用（ADR-0009）。 */
  tokenizeAs(text: string, lang: LanguageCode): Token[] {
    const cleaned = text.trim();
    if (!cleaned) {
      return [];
    }
    if (lang === 'en') {
      return tokenizeEnglish(cleaned);
    }

    const loaded = this.getLang(lang);
    if (!loaded) {
      return tokenizeFallback(cleaned);
    }

    try {
      const rawTokens = loaded.tokenizer.tokenize(cleaned);
      const mapper = lang === 'ja' ? mapJapaneseToken : lang === 'ko' ? mapKoreanToken : mapChineseToken;
      const tokens = rawTokens.map((token) => mapper(token)).filter((token) => token.surface.trim().length > 0);
      return tokens.length > 0 ? tokens : tokenizeFallback(cleaned);
    } catch (error) {
      this.warnOnce(
        `tokenize-${lang}`,
        `${lang} 分词失败，回退兜底：${error instanceof Error ? error.message : String(error)}`
      );
      return tokenizeFallback(cleaned);
    }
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

    const routed = this.tokenizeLine(cleaned);
    const lang = detectLanguage(cleaned);
    const jaPath = lang !== null && lang !== 'ja' && containsHan(cleaned) ? this.tokenizeAs(cleaned, 'ja') : null;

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
