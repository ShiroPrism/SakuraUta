import { detectLanguage, type LanguageCode, type LanguageContext } from './language.js';
import { segmentMixedScript } from './mixed-script.js';

export type { LanguageCode, LanguageContext } from './language.js';

export interface Token {
  surface: string;
  base: string;
  pos: string;
  reading?: string;
  /**
   * 该 token 自身的语言（ADR-0008 / token 级混合语种）。
   *
   * 行路由语种由 `detectLanguage()` 单独决定；日语行里的英文词可为 `'en'`。
   * 兜底/历史 token 可缺省。
   */
  lang?: LanguageCode;
}

export interface NlpAnalyzer {
  analyze(text: string, context?: LanguageContext): Promise<Token[]>;
  analyzeBatch?(texts: string[], contexts?: Array<LanguageContext | null>): Promise<Token[][]>;
}

const GODAN_TE_RULES: Array<{ ending: string; te: string; ta: string; de?: string; da?: string }> = [
  { ending: 'う', te: 'って', ta: 'った' },
  { ending: 'つ', te: 'って', ta: 'った' },
  { ending: 'る', te: 'って', ta: 'った' },
  { ending: 'む', te: 'んで', ta: 'んだ', de: 'んで', da: 'んだ' },
  { ending: 'ぶ', te: 'んで', ta: 'んだ', de: 'んで', da: 'んだ' },
  { ending: 'ぬ', te: 'んで', ta: 'んだ', de: 'んで', da: 'んだ' },
  { ending: 'く', te: 'いて', ta: 'いた' },
  { ending: 'ぐ', te: 'いで', ta: 'いだ', de: 'いで', da: 'いだ' },
  { ending: 'す', te: 'して', ta: 'した' }
];

const GODAN_ENDING_TRANSFORMS: Record<
  string,
  {
    a: string;
    i: string;
    e: string;
    o: string;
  }
> = {
  う: { a: 'わ', i: 'い', e: 'え', o: 'お' },
  く: { a: 'か', i: 'き', e: 'け', o: 'こ' },
  ぐ: { a: 'が', i: 'ぎ', e: 'げ', o: 'ご' },
  す: { a: 'さ', i: 'し', e: 'せ', o: 'そ' },
  つ: { a: 'た', i: 'ち', e: 'て', o: 'と' },
  ぬ: { a: 'な', i: 'に', e: 'ね', o: 'の' },
  ぶ: { a: 'ば', i: 'び', e: 'べ', o: 'ぼ' },
  む: { a: 'ま', i: 'み', e: 'め', o: 'も' },
  る: { a: 'ら', i: 'り', e: 'れ', o: 'ろ' }
};

function splitLastChar(word: string): { stem: string; last: string } | null {
  const chars = [...word];
  if (chars.length === 0) {
    return null;
  }

  const last = chars.pop();
  if (!last) {
    return null;
  }

  return {
    stem: chars.join(''),
    last
  };
}

function isLikelyJapaneseWord(word: string): boolean {
  return /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(word);
}

const ICHIDAN_PRE_RU_CHARS = new Set([
  'い',
  'き',
  'ぎ',
  'し',
  'じ',
  'ち',
  'ぢ',
  'に',
  'ひ',
  'び',
  'ぴ',
  'み',
  'り',
  'え',
  'け',
  'げ',
  'せ',
  'ぜ',
  'て',
  'で',
  'ね',
  'へ',
  'べ',
  'ぺ',
  'め',
  'れ'
]);

function isLikelyIchidan(word: string): boolean {
  if (!word.endsWith('る')) {
    return false;
  }

  const chars = [...word];
  if (chars.length < 2) {
    return false;
  }

  const pre = chars[chars.length - 2];
  return ICHIDAN_PRE_RU_CHARS.has(pre);
}

export function expandJapaneseVerbForms(term: string): string[] {
  const normalized = term.trim();
  if (!normalized || !isLikelyJapaneseWord(normalized)) {
    return [];
  }

  const variants = new Set<string>([normalized]);
  const endsWith = (suffix: string): boolean => normalized.endsWith(suffix);

  const addIchidanForms = (dictionary: string): void => {
    if (!dictionary.endsWith('る') || dictionary.length < 2) {
      return;
    }
    const stem = dictionary.slice(0, -1);
    variants.add(dictionary);
    variants.add(`${stem}て`);
    variants.add(`${stem}た`);
    variants.add(`${stem}ない`);
    variants.add(`${stem}ます`);
    variants.add(`${stem}れば`);
    variants.add(`${stem}よう`);
    variants.add(`${stem}ろ`);
    variants.add(`${stem}られる`);
    variants.add(`${stem}させる`);
    variants.add(`${stem}させられる`);
    variants.add(`${stem}よう`);
  };

  const addGodanForwardForms = (dictionary: string): void => {
    const split = splitLastChar(dictionary);
    if (!split) {
      return;
    }

    for (const rule of GODAN_TE_RULES) {
      if (split.last !== rule.ending) {
        continue;
      }
      variants.add(`${split.stem}${rule.te}`);
      variants.add(`${split.stem}${rule.ta}`);
      if (rule.de) {
        variants.add(`${split.stem}${rule.de}`);
      }
      if (rule.da) {
        variants.add(`${split.stem}${rule.da}`);
      }
      if (rule.ending === 'す') {
        variants.add(`${split.stem}します`);
        variants.add(`${split.stem}しない`);
        variants.add(`${split.stem}しろ`);
      }
    }

    const transform = GODAN_ENDING_TRANSFORMS[split.last];
    if (!transform) {
      return;
    }

    variants.add(`${split.stem}${transform.i}ます`);
    variants.add(`${split.stem}${transform.a}ない`);
    variants.add(`${split.stem}${transform.e}ば`);
    variants.add(`${split.stem}${transform.o}う`);
    variants.add(`${split.stem}${transform.e}`);
    variants.add(`${split.stem}${transform.e}る`);
    variants.add(`${split.stem}${transform.a}れる`);
    variants.add(`${split.stem}${transform.a}せる`);
    variants.add(`${split.stem}${transform.a}せられる`);
  };

  const addGodanReverseForms = (word: string): void => {
    for (const [ending, transform] of Object.entries(GODAN_ENDING_TRANSFORMS)) {
      const appendDictionary = (suffix: string): void => {
        if (!word.endsWith(suffix)) {
          return;
        }

        const stem = word.slice(0, -suffix.length);
        variants.add(`${stem}${ending}`);
      };

      appendDictionary(`${transform.i}ます`);
      appendDictionary(`${transform.a}ない`);
      appendDictionary(`${transform.e}ば`);
      appendDictionary(`${transform.o}う`);
      appendDictionary(`${transform.e}る`);
      appendDictionary(`${transform.a}れる`);
      appendDictionary(`${transform.a}せる`);
      appendDictionary(`${transform.a}せられる`);
    }
  };

  const addSuruVariants = (): void => {
    variants.add('する');
    variants.add('して');
    variants.add('した');
    variants.add('しない');
    variants.add('します');
    variants.add('しよう');
    variants.add('すれば');
    variants.add('しろ');
    variants.add('される');
    variants.add('させる');
    variants.add('させられる');
    variants.add('できる');
  };

  const addKuruVariants = (): void => {
    variants.add('来る');
    variants.add('くる');
    variants.add('来て');
    variants.add('きて');
    variants.add('来た');
    variants.add('きた');
    variants.add('来ない');
    variants.add('こない');
    variants.add('来ます');
    variants.add('きます');
    variants.add('来られる');
    variants.add('こられる');
    variants.add('来させる');
    variants.add('こさせる');
    variants.add('来させられる');
    variants.add('こさせられる');
    variants.add('来よう');
    variants.add('こよう');
    variants.add('来れば');
    variants.add('くれば');
    variants.add('来い');
    variants.add('こい');
  };

  const split = splitLastChar(normalized);
  if (split && Object.hasOwn(GODAN_ENDING_TRANSFORMS, split.last)) {
    if (split.last !== 'る' || !isLikelyIchidan(normalized)) {
      addGodanForwardForms(normalized);
    }
  }

  if (endsWith('る')) {
    addGodanReverseForms(normalized);
    addIchidanForms(normalized);
  }

  if (endsWith('て')) {
    const stem = normalized.slice(0, -1);
    addIchidanForms(`${stem}る`);

    if (normalized.endsWith('って')) {
      const root = normalized.slice(0, -2);
      variants.add(`${root}う`);
      variants.add(`${root}つ`);
      variants.add(`${root}る`);
    } else if (normalized.endsWith('んで')) {
      const root = normalized.slice(0, -2);
      variants.add(`${root}む`);
      variants.add(`${root}ぶ`);
      variants.add(`${root}ぬ`);
    } else if (normalized.endsWith('いて')) {
      const root = normalized.slice(0, -2);
      variants.add(`${root}く`);
    } else if (normalized.endsWith('いで')) {
      const root = normalized.slice(0, -2);
      variants.add(`${root}ぐ`);
    } else if (normalized.endsWith('して')) {
      const root = normalized.slice(0, -2);
      variants.add(`${root}す`);
      variants.add(`${root}する`);
    }
  }

  if (endsWith('た')) {
    const stem = normalized.slice(0, -1);
    addIchidanForms(`${stem}る`);

    if (normalized.endsWith('った')) {
      const root = normalized.slice(0, -2);
      variants.add(`${root}う`);
      variants.add(`${root}つ`);
      variants.add(`${root}る`);
    } else if (normalized.endsWith('んだ')) {
      const root = normalized.slice(0, -2);
      variants.add(`${root}む`);
      variants.add(`${root}ぶ`);
      variants.add(`${root}ぬ`);
    } else if (normalized.endsWith('いた')) {
      const root = normalized.slice(0, -2);
      variants.add(`${root}く`);
    } else if (normalized.endsWith('いだ')) {
      const root = normalized.slice(0, -2);
      variants.add(`${root}ぐ`);
    } else if (normalized.endsWith('した')) {
      const root = normalized.slice(0, -2);
      variants.add(`${root}す`);
      variants.add(`${root}する`);
    }
  }

  if (endsWith('ます')) {
    const stem = normalized.slice(0, -2);
    addIchidanForms(`${stem}る`);
    variants.add(`${stem}す`);
  }

  if (endsWith('ない')) {
    const stem = normalized.slice(0, -2);
    addIchidanForms(`${stem}る`);
    addGodanReverseForms(normalized);
  }

  if (endsWith('られる')) {
    const stem = normalized.slice(0, -3);
    addIchidanForms(`${stem}る`);
  }

  if (endsWith('させる')) {
    const stem = normalized.slice(0, -3);
    addIchidanForms(`${stem}る`);
  }

  if (endsWith('させられる')) {
    const stem = normalized.slice(0, -5);
    addIchidanForms(`${stem}る`);
  }

  if (endsWith('ます')) {
    addGodanReverseForms(normalized);
  }

  if (endsWith('れば') || endsWith('よう') || endsWith('れる') || endsWith('せる') || endsWith('せられる')) {
    addGodanReverseForms(normalized);
  }

  if (['する', 'して', 'した', 'しない', 'します', 'される', 'させる', 'させられる', 'できる'].includes(normalized)) {
    addSuruVariants();
  }

  if (
    [
      '来る',
      'くる',
      '来て',
      'きて',
      '来た',
      'きた',
      '来ない',
      'こない',
      '来られる',
      'こられる',
      '来させる',
      'こさせる',
      '来させられる',
      'こさせられる'
    ].includes(normalized)
  ) {
    addKuruVariants();
  }

  return [...variants].filter((value) => value.length > 0);
}

export function tokenizeFallback(text: string, context?: LanguageContext): Token[] {
  const cleaned = text.trim();
  if (!cleaned) {
    return [];
  }

  const lang = detectLanguage(cleaned, context);
  if (lang === null) {
    return [];
  }

  // Last-resort fallback when the tokenizer engine is unavailable.
  // Only emit whole chunks (no substring explosion) so that:
  //   - JMDict LIKE matching won't false-hit on single characters / sub-strings
  //   - The frontend POS filter can recognize these as fallback data via pos="unknown"
  const chunkPattern =
    /([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}ー]+|[A-Za-z0-9]+(?:['’._-][A-Za-z0-9]+)*)/gu;
  const chunksOf = (segment: string, segmentLang: LanguageCode): Token[] =>
    (segment.match(chunkPattern) ?? []).map((surface) => ({
      surface,
      base: surface,
      pos: 'unknown',
      lang: segmentLang
    }));

  // 调试页「词典即语种」与英语行保持整行路径；非英语行按同一分段口径给
  // 纯拉丁段标 en，避免阶段一兜底把拉丁词继续写成行路由语种。
  if (context?.forcedLanguage || lang === 'en') {
    return chunksOf(cleaned, lang);
  }

  return segmentMixedScript(cleaned, lang).flatMap((segment) => {
    if (segment.kind === 'neutral') {
      return [];
    }
    return chunksOf(segment.text, segment.kind === 'latin' ? 'en' : lang);
  });
}

export class SimpleNlpAnalyzer implements NlpAnalyzer {
  async analyze(text: string, context?: LanguageContext): Promise<Token[]> {
    return tokenizeFallback(text, context);
  }

  async analyzeBatch(texts: string[], contexts?: Array<LanguageContext | null>): Promise<Token[][]> {
    return texts.map((text, index) => tokenizeFallback(text, contexts?.[index] ?? undefined));
  }
}

export class StubNlpAnalyzer extends SimpleNlpAnalyzer {}

// Lindera-based multilingual analyzer (ADR-0008)
export { LinderaAnalyzer } from './lindera-analyzer.js';
export type { LinderaAnalyzerOptions, LinderaMode, SearchAnalysis } from './lindera-analyzer.js';
export { WorkerAnalyzer } from './worker-analyzer.js';

// Language detection / routing
export {
  detectLanguage,
  detectSongPrimaryLanguage,
  SONG_PRIMARY_KANA_LINE_RATIO,
  containsKana,
  containsHangul,
  containsHan,
  containsLatin,
  isLikelyJapaneseText
} from './language.js';

// English linguistics: tokenizer / UPOS / inflection lemma / query candidates (ADR-0063)
export { ENGLISH_TOKENIZER_ENGINE_ID, analyzeEnglish, collectEnglishLemmaCandidates } from './english-analyzer.js';
export { isKnownEnglishWord } from './english-lemma.js';
export { isEnglishFunctionWordPos } from './english-pos.js';

// Kanji variant expansion for cross-IME search (ADR-0009)
export { expandKanjiVariants } from './kanji-variants.js';

// Reading variant expansion for cross-form Japanese search (可愛い ↔ かわいい ↔ カワイイ)
export {
  expandKanaVariants,
  expandReadingCandidates,
  hiraganaToKatakana,
  katakanaToHiragana
} from './reading-variants.js';

// Dictionary asset resolution
export {
  MIN_DICTIONARY_FORMAT_VERSION,
  REQUIRED_DICTIONARY_FILES,
  isDictionaryDirectoryUsable,
  isPathInsideDirectory,
  resolveAssetsDir,
  resolveBundledDictDir,
  resolveDictDir,
  resolveDictPaths,
  resolveDictionaryDirectory
} from './dict-paths.js';
export type { DictPaths, ResolvedDictionaryDirectory } from './dict-paths.js';

// Tokenizer dictionary catalog（ADR-0020 / ADR-0057）：受管分词词典清单 + 选择解析
export {
  DEFAULT_JA_DICT_KIND,
  DEFAULT_ZH_DICT_KIND,
  JA_TOKENIZER_DICTIONARIES,
  LINDERA_RELEASES_BASE,
  TOKENIZER_DICTIONARIES,
  ZH_TOKENIZER_DICTIONARIES,
  compareSemver,
  dictionaryAssetName,
  dictionaryDirName,
  dictionaryDownloadUrl,
  findTokenizerDictionary,
  isDictionaryAvailable,
  isJapaneseTokenizerDictionary,
  isKnownTokenizerDictionary,
  isSelectableTokenizerDictionary,
  resolveJaDictKind,
  resolveZhDictKind
} from './dict-catalog.js';
export type { TokenizerDictionarySettings, TokenizerDictionarySpec } from './dict-catalog.js';

// Tokenizer dictionary installer（ADR-0020）：下载/校验/解压/原子落盘，单份实现
export { installDictionary, inspectDictionary, inspectInstalledLanguages } from './dict-install.js';
export type {
  DictionaryInstallState,
  InstallDictionaryOptions,
  InstallDictionaryResult,
  InstallProgress
} from './dict-install.js';

// Dictionary field mapping（schema-driven，ADR-0008/0020）
export { DETAIL_OFFSET, loadFieldMapping, resolveFieldMapping } from './dict-schema.js';
export type { DictFieldMapping } from './dict-schema.js';

// 引擎绑定版本：下载版本由它推导（ADR-0020）
export { getEngineBindingVersion } from './engine-version.js';

// Chinese pinyin & Korean morphology / romanization (ADR-0082)
export { formatToneNumberPinyin } from './chinese-pinyin.js';
export { processKoreanTokens } from './korean-morphology.js';
export type { KoreanRawToken } from './korean-morphology.js';

// Romaji / Furigana helpers (extracted from main-dev.ts)
export {
  toHiragana,
  buildJapaneseTokenRomaji,
  buildPerTokenRomajiText,
  buildKoreanPerTokenRomajiText,
  romanizeKorean,
  toRomajiFromKana,
  containsJapaneseScript,
  formatKanaAsSpacedRomaji,
  restoreLatinSpacingFromRawText
} from './romaji.js';
export type { DisplayToken } from './romaji.js';
export { containsKanji, buildFuriganaHtml, escapeHtml } from './furigana.js';

// Anki 制卡的注音 / 目标词高亮（写入 SentFuriganaN 的唯一实现）
export { buildAnkiSentenceReading, buildAnkiSentenceText, protectAnkiEnglishWordGaps } from './anki-furigana.js';
export type {
  AnkiHighlightSyntax,
  AnkiHighlightWrap,
  AnkiSentenceFormatOptions,
  AnkiSentenceReading,
  AnkiSentenceReadingOptions,
  AnkiSentenceToken
} from './anki-furigana.js';

// Input normalization
export { normalizeJapaneseInput } from './normalize.js';
export type { NormalizedJapaneseInput } from './normalize.js';

// 搜索召回候选编排 —— 单一实现（ADR-0039 / 审计 A-03）：desktop 与 CLI 各传
// SEARCH_CANDIDATE_PRESETS 里固化的 flag 组合；golden 门禁 = pnpm check:search-recall
export {
  buildSearchCandidates,
  collectPrimaryBaseForms,
  SEARCH_CANDIDATE_BUDGET,
  SEARCH_CANDIDATE_PRESETS,
  shouldPreferNarrowCandidates
} from './search-candidates.js';
export type {
  SearchCandidateAnalyzer,
  SearchCandidateBuild,
  SearchCandidateOptions,
  SearchCandidatePosFilter
} from './search-candidates.js';
