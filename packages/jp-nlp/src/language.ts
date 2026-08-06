/**
 * 语种检测与路由（ADR-0008 §4.5）。
 *
 * 行级判定规则（NFC 之后）：
 *   1. 含平/片假名 → ja（日语汉字混写整行走 ja，绝不拆给 zh）
 *   2. 含谚文 → ko
 *   3. 含汉字 → zh（拉丁混排由 zh 引擎把拉丁串留作 unknown token）
 *   4. 拉丁字母 → en
 *   5. 其他（纯符号/空白）→ null
 */

export type LanguageCode = "ja" | "ko" | "zh" | "en";

const RE_HIRAGANA = /[\u3040-\u309F]/;
const RE_KATAKANA = /[\u30A0-\u30FF\u31F0-\u31FF\u30FC\uFF66-\uFF9D]/;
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
 */
export function detectLanguage(text: string): LanguageCode | null {
  const normalized = text.normalize("NFC");
  if (containsKana(normalized)) {
    return "ja";
  }
  if (containsHangul(normalized)) {
    return "ko";
  }
  if (containsHan(normalized)) {
    return "zh";
  }
  if (containsLatin(normalized)) {
    return "en";
  }
  return null;
}

/**
 * 是否应按日语处理（含假名，或仅由汉字/假名构成）。
 * 用于查询侧闸门：动词变形扩展、wanakana 罗马音→假名转换只对日语安全。
 */
export function isLikelyJapaneseText(text: string): boolean {
  const normalized = text.normalize("NFC").trim();
  if (!normalized) {
    return false;
  }
  return containsKana(normalized) || (containsHan(normalized) && !containsHangul(normalized) && !containsLatin(normalized));
}
