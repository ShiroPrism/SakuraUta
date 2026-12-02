/**
 * 语种检测与路由（ADR-0008 §4.5，ADR-0010 歌曲级覆写，forcedLanguage 调试页强制）。
 *
 * 行级判定规则（NFC 之后）：
 *   0. context.forcedLanguage 存在且该行含语言字符（假名/谚文/汉字/拉丁）→ 直接返回它
 *      （优先级最高，仅分词调试页注入；纯符号/空白行不被接管）
 *   1. 含平/片假名 → ja（日语汉字混写整行走 ja，绝不拆给 zh）
 *   2. 含谚文 → ko
 *   3. 含汉字 → zh（拉丁混排由 zh 引擎把拉丁串留作 unknown token）；
 *      但若歌曲主语种为 ja（ADR-0010）→ 覆写为 ja（纯日语汉字行不拆给 zh）
 *   4. 拉丁字母 → en
 *   5. 其他（纯符号/空白）→ null
 */

export type LanguageCode = 'ja' | 'ko' | 'zh' | 'en';

/**
 * 路由上下文（ADR-0010）：索引侧把歌曲级判定结果随行传入，
 * 使纯汉字行在日语主导歌曲里覆写为 ja。查询侧不使用。
 */
export interface LanguageContext {
  songPrimary?: LanguageCode | null;
  /**
   * 分词调试页强制语种（**仅调试页使用**；索引/搜索不得设置）。
   *
   * 「词典即语种」：调试页整段按所选词典的语种解析，不再逐行自动检测
   * （纯汉字行没有假名线索，自动检测必然判 zh，与用户所选日语词典分裂）。
   * 只接管含语言字符的行；纯符号/空白行仍返回 null。
   */
  forcedLanguage?: LanguageCode | null;
}

/**
 * 歌曲主语种判定阈值（ADR-0010）：CJK 正文行中含假名行占比 ≥ 0.3 判 ja。
 * 仅以「含假名行 + 纯汉字行」为分母（不计纯英语/韩语/符号行），避免英日双语歌被英语行稀释；
 * 同时保护含偶发假名署名或感叹词的中文歌曲不被误判为日语。
 */
export const SONG_PRIMARY_KANA_LINE_RATIO = 0.3;

const RE_HIRAGANA = /[\u3040-\u309F]/;
// 只认假名字母；排除 ゠ ・ ー ヽ ヾ（及半角长音符 ｰ），这些标点本身不能把拉丁行路由到 ja。
const RE_KATAKANA = /[\u30A1-\u30FA\u30FF\u31F0-\u31FF\uFF66-\uFF6F\uFF71-\uFF9D]/;
const RE_HANGUL = /[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F]/;
const RE_HAN = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]|[\u{20000}-\u{2FFFF}]/u;
const RE_LATIN = /[A-Za-z]/;

export function containsKana(text: string): boolean {
  return RE_HIRAGANA.test(text) || RE_KATAKANA.test(text);
}

export function containsHangul(text: string): boolean {
  return RE_HANGUL.test(text);
}

export function containsHan(text: string): boolean {
  return RE_HAN.test(text);
}

export function containsLatin(text: string): boolean {
  return RE_LATIN.test(text);
}

/**
 * 判定一段文本的主导语种。无法判定（纯符号/空）时返回 null。
 *
 * context.forcedLanguage 存在时（分词调试页「词典即语种」）优先返回它，
 * 前提是该行含语言字符——纯符号/空白行不被接管，仍返回 null。
 *
 * context.songPrimary === "ja" 时（ADR-0010），含汉字且无假名/谚文的行
 * 覆写为 ja——日语主导歌曲里的纯汉字行（金輪際 / 一生懸命）不再拆给 zh。
 */
export function detectLanguage(text: string, context?: LanguageContext): LanguageCode | null {
  const normalized = text.normalize('NFC');
  const forced = context?.forcedLanguage;
  if (
    forced &&
    (containsKana(normalized) || containsHangul(normalized) || containsHan(normalized) || containsLatin(normalized))
  ) {
    return forced;
  }
  if (containsKana(normalized)) {
    return 'ja';
  }
  if (containsHangul(normalized)) {
    return 'ko';
  }
  if (containsHan(normalized)) {
    return context?.songPrimary === 'ja' ? 'ja' : 'zh';
  }
  if (containsLatin(normalized)) {
    return 'en';
  }
  return null;
}

/**
 * 歌曲主语种判定（ADR-0010）：在 CJK 行（含假名行 + 纯汉字行）中，含假名行占比 ≥ 阈值 → "ja"，否则 null。
 * 索引侧在入库/富化前对整首歌**正文行**（排除同时间戳译文行）调用一次，结果经 LanguageContext 传入行级路由。
 * 不计空行、纯拉丁（en）、谚文（ko）与纯符号行；因为 songPrimary === "ja" 只仲裁纯汉字行的 ja/zh 归属。
 * 目前只产出 ja（用户库以日语为主）；非日语歌曲返回 null，行级路由保持原状。
 */
export function detectSongPrimaryLanguage(lineTexts: Iterable<string>): LanguageCode | null {
  let kanaLines = 0;
  let hanOnlyLines = 0;
  for (const raw of lineTexts) {
    const text = raw.normalize('NFC').trim();
    if (!text) {
      continue;
    }
    if (containsKana(text)) {
      kanaLines += 1;
    } else if (!containsHangul(text) && containsHan(text)) {
      hanOnlyLines += 1;
    }
  }
  const cjkTotal = kanaLines + hanOnlyLines;
  if (cjkTotal === 0) {
    return null;
  }
  return kanaLines / cjkTotal >= SONG_PRIMARY_KANA_LINE_RATIO ? 'ja' : null;
}

/**
 * 是否应按日语处理（含假名，或仅由汉字/假名构成）。
 * 用于查询侧闸门：动词变形扩展、wanakana 罗马音→假名转换只对日语安全。
 */
export function isLikelyJapaneseText(text: string): boolean {
  const normalized = text.normalize('NFC').trim();
  if (!normalized) {
    return false;
  }
  return (
    containsKana(normalized) || (containsHan(normalized) && !containsHangul(normalized) && !containsLatin(normalized))
  );
}
