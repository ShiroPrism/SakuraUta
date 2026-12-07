import { Converter } from 'opencc-js/cn2t';
import { Converter as TraditionalToSimplifiedConverter } from 'opencc-js/t2cn';

const MAX_CACHED_CONVERSIONS = 512;
const MAX_CACHED_TEXT_LENGTH = 4096;
const conversions = new Map<string, string>();
let converter: ReturnType<typeof Converter> | undefined;
let cnToTwCharConverter: ReturnType<typeof Converter> | undefined;
let twToCnCharConverter: ReturnType<typeof TraditionalToSimplifiedConverter> | undefined;

function getCnToTwCharConverter(): ReturnType<typeof Converter> {
  cnToTwCharConverter ??= Converter({ from: 'cn', to: 'tw' });
  return cnToTwCharConverter;
}

function getTwToCnCharConverter(): ReturnType<typeof TraditionalToSimplifiedConverter> {
  twToCnCharConverter ??= TraditionalToSimplifiedConverter({ from: 'tw', to: 'cn' });
  return twToCnCharConverter;
}

/** Offline conversion for text already identified as Simplified Chinese. */
export function convertSimplifiedChinese(text: string): string {
  if (!text) return text;
  const previous = conversions.get(text);
  if (previous !== undefined) return previous;

  converter ??= Converter({ from: 'cn', to: 'twp' });
  const converted = converter(text);
  if (text.length > MAX_CACHED_TEXT_LENGTH) return converted;
  if (conversions.size >= MAX_CACHED_CONVERSIONS) {
    const oldest = conversions.keys().next();
    if (!oldest.done) conversions.delete(oldest.value);
  }
  conversions.set(text, converted);
  return converted;
}

// Characters converted by cn->tw that are also valid in standard Traditional Chinese
// or modern Japanese Shinjitai, so they must not by themselves trigger SC detection.
const AMBIGUOUS_JP_OR_TC_CHARS = new Set([
  ...'后里干云面只系松表台才出准谷合回复划历游朱钟余郁占征症致制筑别并布采冲丑范丰刮伙获饥借克困累帘蒙蔑拟朴千秋曲舍沈适术向象咸须悬旋叶折志注御恶',
  ...'国学会来声将与党号条旧尽礼虫画当参双区宝万边独读卖麦発廃残浅銭践単戦団断聴鉄昼続総装壮争巣騒増蔵臓対帯滞滝択沢胆遅痴勅鎮灯盗闘徳悩脳覇拝抜秘仏払穂豊翻毎満黙訳薬予誉揺様謡頼乱覧略竜両猟緑涙励霊齢恋錬炉労録湾気駅広応変伝転点写真'
]);

const HAN_CHAR_REGEX = /\p{Script=Han}/u;
const KANA_OR_HANGUL = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
export const QUOTED_LEARNER_TEXT = /(「[^」\r\n]*」|『[^』\r\n]*』|“[^”\r\n]*”|‘[^’\r\n]*’|"[^"\r\n]*")/gu;

export function hasStrictlySimplifiedChineseChar(text: string): boolean {
  const cnToTw = getCnToTwCharConverter();
  for (const ch of text) {
    if (!HAN_CHAR_REGEX.test(ch) || AMBIGUOUS_JP_OR_TC_CHARS.has(ch)) {
      continue;
    }
    if (cnToTw(ch) !== ch) {
      return true;
    }
  }
  return false;
}

export function hasTraditionalOnlyChar(text: string): boolean {
  const cnToTw = getCnToTwCharConverter();
  const twToCn = getTwToCnCharConverter();
  for (const ch of text) {
    if (!HAN_CHAR_REGEX.test(ch)) {
      continue;
    }
    if (twToCn(ch) !== ch && cnToTw(ch) === ch) {
      return true;
    }
  }
  return false;
}

export function hasSimplifiedChineseMarkers(text: string): boolean {
  return hasStrictlySimplifiedChineseChar(text);
}

export function hasKanaOrHangul(text: string): boolean {
  return KANA_OR_HANGUL.test(text);
}

export function displayLrcTranslation(
  text: string | undefined,
  isEligible: boolean | undefined,
  enabled: boolean,
  assumeSimplifiedContext = false
): string | undefined {
  if (!enabled || !isEligible || !text) {
    return text;
  }

  // Protect ambiguous quoted source material even when the surrounding translation is clearly Chinese.
  const parts = text.split(QUOTED_LEARNER_TEXT);
  let didConvert = false;
  const projected = parts.map((part, index) => {
    if (index % 2 !== 0 || !part || hasKanaOrHangul(part)) {
      return part;
    }
    const hasStrictSimplified = hasStrictlySimplifiedChineseChar(part);
    if (!assumeSimplifiedContext && !hasStrictSimplified) {
      return part;
    }
    if (hasTraditionalOnlyChar(part) && !hasStrictSimplified) {
      return part;
    }
    const converted = convertSimplifiedChinese(part);
    if (converted !== part) {
      didConvert = true;
    }
    return converted;
  });
  return didConvert ? projected.join('') : text;
}

export function displayLrcTranslations(
  texts: readonly (string | undefined)[],
  isEligible: boolean | readonly (boolean | undefined)[],
  enabled: boolean
): Array<string | undefined> {
  if (!enabled) {
    return [...texts];
  }

  const eligibleAt = (index: number): boolean =>
    Array.isArray(isEligible) ? Boolean(isEligible[index]) : Boolean(isEligible);

  let strictSimplifiedLines = 0;
  let traditionalOnlyLines = 0;
  for (let index = 0; index < texts.length; index += 1) {
    const text = texts[index];
    if (!eligibleAt(index) || !text) {
      continue;
    }
    const parts = text.split(QUOTED_LEARNER_TEXT);
    for (let partIndex = 0; partIndex < parts.length; partIndex += 2) {
      const part = parts[partIndex];
      if (!part || hasKanaOrHangul(part)) {
        continue;
      }
      if (hasStrictlySimplifiedChineseChar(part)) {
        strictSimplifiedLines += 1;
      } else if (hasTraditionalOnlyChar(part)) {
        traditionalOnlyLines += 1;
      }
    }
  }

  const assumeSimplifiedContext = strictSimplifiedLines > 0 && strictSimplifiedLines > traditionalOnlyLines;
  return texts.map((text, index) => displayLrcTranslation(text, eligibleAt(index), enabled, assumeSimplifiedContext));
}
