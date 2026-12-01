/**
 * 词频统计的跨进程规则：首字归一、词性筛选与统计词语言归属。
 *
 * 这些规则同时被 indexer（构建派生表）、search（汇总播放队列/当前歌曲）与 renderer
 * （首字弹窗）使用。放在 core 是为了避免多处各写一份归一/前缀匹配，重演 ADR-0039 的
 * 「口径分叉」事故。
 */
import { WORD_STATS_POS_HEADS, posHead, type WordStatsLanguage, type WordStatsPosKey } from './pos-taxonomy.js';

/** 词频统计派生表的 schema 版本；indexer 写入与 search 读取共用的单一常量。 */
export const WORD_STATS_SCHEMA_VERSION = 3;

/** 词频统计的词性筛选键（与 search 的 WordStatsPosFilter 同值域）。 */
export type WordStatsPosFilter = WordStatsPosKey | 'all';

/** 词频统计排序：曲库/播放队列默认按歌曲数，当前歌曲默认按 token 次数。 */
export type WordStatsSort = 'songCount' | 'tokenCount';

/** 日语五十音基本假名（46 个）；首字筛选的合法值。 */
export const WORD_STATS_JA_INITIALS = [
  'あ',
  'い',
  'う',
  'え',
  'お',
  'か',
  'き',
  'く',
  'け',
  'こ',
  'さ',
  'し',
  'す',
  'せ',
  'そ',
  'た',
  'ち',
  'つ',
  'て',
  'と',
  'な',
  'に',
  'ぬ',
  'ね',
  'の',
  'は',
  'ひ',
  'ふ',
  'へ',
  'ほ',
  'ま',
  'み',
  'む',
  'め',
  'も',
  'や',
  'ゆ',
  'よ',
  'ら',
  'り',
  'る',
  'れ',
  'ろ',
  'わ',
  'を',
  'ん'
] as const;

/** 英语首字筛选的合法值。 */
export const WORD_STATS_EN_INITIALS = [
  'A',
  'B',
  'C',
  'D',
  'E',
  'F',
  'G',
  'H',
  'I',
  'J',
  'K',
  'L',
  'M',
  'N',
  'O',
  'P',
  'Q',
  'R',
  'S',
  'T',
  'U',
  'V',
  'W',
  'X',
  'Y',
  'Z'
] as const;

/** 韩语 14 个基本初声辅音；首字筛选的合法值（双辅音折入基本辅音）。 */
export const WORD_STATS_KO_INITIALS = [
  'ㄱ',
  'ㄴ',
  'ㄷ',
  'ㄹ',
  'ㅁ',
  'ㅂ',
  'ㅅ',
  'ㅇ',
  'ㅈ',
  'ㅊ',
  'ㅋ',
  'ㅌ',
  'ㅍ',
  'ㅎ'
] as const;

export type WordStatsJaInitial = (typeof WORD_STATS_JA_INITIALS)[number];
export type WordStatsEnInitial = (typeof WORD_STATS_EN_INITIALS)[number];
export type WordStatsKoInitial = (typeof WORD_STATS_KO_INITIALS)[number];
export type WordStatsInitial = WordStatsJaInitial | WordStatsEnInitial | WordStatsKoInitial | 'other';

export const WORD_STATS_OTHER_INITIAL = 'other' as const;

const JA_INITIAL_SET: ReadonlySet<string> = new Set(WORD_STATS_JA_INITIALS);
const EN_INITIAL_SET: ReadonlySet<string> = new Set(WORD_STATS_EN_INITIALS);
const KO_INITIAL_SET: ReadonlySet<string> = new Set(WORD_STATS_KO_INITIALS);

const HANGUL_SYLLABLE_START = 0xac00;
const HANGUL_SYLLABLE_END = 0xd7a3;
const HANGUL_CHO_FOLDED: readonly WordStatsKoInitial[] = [
  'ㄱ',
  'ㄱ',
  'ㄴ',
  'ㄷ',
  'ㄷ',
  'ㄹ',
  'ㅁ',
  'ㅂ',
  'ㅂ',
  'ㅅ',
  'ㅅ',
  'ㅇ',
  'ㅈ',
  'ㅈ',
  'ㅊ',
  'ㅋ',
  'ㅌ',
  'ㅍ',
  'ㅎ'
];
const KO_COMPAT_ALIASES: Readonly<Record<string, WordStatsKoInitial>> = {
  ㄲ: 'ㄱ',
  ㄸ: 'ㄷ',
  ㅃ: 'ㅂ',
  ㅆ: 'ㅅ',
  ㅉ: 'ㅈ'
};

// 只认可独立成词的假名/汉字，不认 ・ ー ヽ ヾ ゠ 等假名区标点。否则
// `Trust・Last` 这类纯拉丁标题会因为中点被误判成日语行。
const WORD_STATS_JA_KANA = /[\u3041-\u3096\u309D-\u309F\u30A1-\u30FA\u30FF\u31F0-\u31FF\uFF66-\uFF6F\uFF71-\uFF9D]/u;
const WORD_STATS_HAN = /\p{Script=Han}/u;
const WORD_STATS_HANGUL = /\p{Script=Hangul}/u;
const WORD_STATS_LATIN = /\p{Script=Latin}/u;
const WORD_STATS_DIGITS = /^\p{Decimal_Number}+$/u;

/**
 * 浊音 / 半浊音 / 小写假名 → 同音基本假名。
 *
 * ⚠️ 是「同音」而不是「同行的第一个假名」：き 必须留在 き，不能并到 か；否则 46 个
 * 首字按钮会有大量重复结果，用户点「き」却看到「か行」全部词。长音、叠字符、汉字等
 * 不在表内，落到 `other`。
 */
const JA_INITIAL_ALIASES: Readonly<Record<string, WordStatsJaInitial>> = {
  ぁ: 'あ',
  ぃ: 'い',
  ぅ: 'う',
  ぇ: 'え',
  ぉ: 'お',
  が: 'か',
  ぎ: 'き',
  ぐ: 'く',
  げ: 'け',
  ご: 'こ',
  ざ: 'さ',
  じ: 'し',
  ず: 'す',
  ぜ: 'せ',
  ぞ: 'そ',
  だ: 'た',
  ぢ: 'ち',
  づ: 'つ',
  で: 'て',
  ど: 'と',
  っ: 'つ',
  ば: 'は',
  び: 'ひ',
  ぶ: 'ふ',
  べ: 'へ',
  ぼ: 'ほ',
  ぱ: 'は',
  ぴ: 'ひ',
  ぷ: 'ふ',
  ぺ: 'へ',
  ぽ: 'ほ',
  ゃ: 'や',
  ゅ: 'ゆ',
  ょ: 'よ',
  ゎ: 'わ',
  ゔ: 'う'
};

/** 片假名 → 平假名（仅覆盖词频首字会用到的假名区）。 */
function katakanaToHiragana(value: string): string {
  return Array.from(value)
    .map((char) => {
      const code = char.codePointAt(0) ?? 0;
      return code >= 0x30a1 && code <= 0x30f6 ? String.fromCodePoint(code - 0x60) : char;
    })
    .join('');
}

function firstCodePoint(value: string): string {
  return Array.from(value.normalize('NFC'))[0] ?? '';
}

function extractKoreanInitial(word: string): WordStatsKoInitial | typeof WORD_STATS_OTHER_INITIAL {
  const first = firstCodePoint(word.trim());
  if (!first) {
    return WORD_STATS_OTHER_INITIAL;
  }
  const code = first.codePointAt(0) ?? 0;
  if (code >= HANGUL_SYLLABLE_START && code <= HANGUL_SYLLABLE_END) {
    const choIndex = Math.floor((code - HANGUL_SYLLABLE_START) / 588);
    return HANGUL_CHO_FOLDED[choIndex] ?? WORD_STATS_OTHER_INITIAL;
  }
  if (KO_INITIAL_SET.has(first)) {
    return first as WordStatsKoInitial;
  }
  return KO_COMPAT_ALIASES[first] ?? WORD_STATS_OTHER_INITIAL;
}

/**
 * 单词在当前语言下的首字。
 *
 * - 日语取读音首字（读音为空时退回词典形）；片假名归一平假名，浊音/半浊音/小写假名
 *   归同音基本假名；不是 46 音之一（数字、拉丁、汉字等）→ `other`。
 * - 英语取词典形首字母并大写；不是 A-Z → `other`。
 * - 中文取带声调拼音首字母剥离声调并大写；无拼音或非 A-Z → `other`。
 * - 韩语取词典形首字初声（双辅音折入 14 个基本辅音）；非韩文 → `other`。
 */
export function normalizeWordStatsInitial(lang: WordStatsLanguage, word: string, reading: string): WordStatsInitial {
  if (lang === 'en') {
    const first = firstCodePoint(word.trim()).toUpperCase();
    return EN_INITIAL_SET.has(first) ? (first as WordStatsEnInitial) : WORD_STATS_OTHER_INITIAL;
  }

  if (lang === 'zh') {
    const firstRaw = firstCodePoint(reading.trim());
    const normalized = firstRaw
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .toUpperCase();
    return EN_INITIAL_SET.has(normalized) ? (normalized as WordStatsEnInitial) : WORD_STATS_OTHER_INITIAL;
  }

  if (lang === 'ko') {
    return extractKoreanInitial(word);
  }

  const source = reading.trim() || word.trim();
  if (!source) {
    return WORD_STATS_OTHER_INITIAL;
  }
  const first = firstCodePoint(katakanaToHiragana(source));
  if (JA_INITIAL_SET.has(first)) {
    return first as WordStatsJaInitial;
  }
  return JA_INITIAL_ALIASES[first] ?? WORD_STATS_OTHER_INITIAL;
}

/** 词性是否属于词频统计的某个筛选口径。`all` 放行一切非空词性。 */
export function posMatchesWordStatsFilter(
  lang: WordStatsLanguage,
  pos: string | null | undefined,
  filter: WordStatsPosFilter
): boolean {
  const normalized = pos?.trim() ?? '';
  if (!normalized) {
    return false;
  }
  if (filter === 'all') {
    return true;
  }
  if (lang === 'zh') {
    return WORD_STATS_POS_HEADS.zh[filter].includes(normalized);
  }
  if (lang === 'ko') {
    return WORD_STATS_POS_HEADS.ko[filter].includes(posHead(normalized));
  }
  return WORD_STATS_POS_HEADS[lang][filter].some((head) => normalized.startsWith(head));
}

/**
 * 统计词是否属于其 token 的语种。
 *
 * 行级语种路由保持不变；这里只决定某个词是否值得进入该语言的词频统计：
 * - ja：至少含假名或汉字；纯数字保留；纯拉丁、谚文等排除；含日文+拉丁的混排词保留。
 * - en：至少含拉丁字母，且不含假名/汉字/谚文；纯数字排除。
 * - zh：至少含汉字，且不含假名/谚文；纯数字/纯拉丁排除。
 * - ko：至少含谚文。
 */
export function isWordStatsWordForLanguage(lang: WordStatsLanguage, baseForm: string): boolean {
  const word = baseForm.normalize('NFC').trim();
  if (!word) {
    return false;
  }

  const hasJapaneseScript = WORD_STATS_JA_KANA.test(word) || WORD_STATS_HAN.test(word);
  if (lang === 'ja') {
    return hasJapaneseScript || WORD_STATS_DIGITS.test(word);
  }
  if (lang === 'zh') {
    return WORD_STATS_HAN.test(word) && !WORD_STATS_JA_KANA.test(word) && !WORD_STATS_HANGUL.test(word);
  }
  if (lang === 'ko') {
    return WORD_STATS_HANGUL.test(word);
  }

  return WORD_STATS_LATIN.test(word) && !hasJapaneseScript && !WORD_STATS_HANGUL.test(word);
}
