import { Converter } from 'opencc-js/cn2t';

const MAX_CACHED_CONVERSIONS = 512;
const MAX_CACHED_TEXT_LENGTH = 4096;
const conversions = new Map<string, string>();
let converter: ReturnType<typeof Converter> | undefined;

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

// Positive orthographic evidence. Exclude characters that also appear in modern Japanese
// (e.g. 学・国・体) or in standard Traditional Chinese (e.g. 后・里・干).
const SIMPLIFIED_CHINESE_MARKERS =
  /[这们么个为从还让无语话说听见爱读认觉记忆经继发总实换转进过开关时对种该许给带边远选难乐长东买卖丢两动务义书鱼鸟风飞约样别吗梦岁泪离门间头叶颜欢尝应]/u;
const KANA_OR_HANGUL = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
export const QUOTED_LEARNER_TEXT = /(「[^」\r\n]*」|『[^』\r\n]*』|“[^”\r\n]*”|‘[^’\r\n]*’|"[^"\r\n]*")/gu;

export function hasSimplifiedChineseMarkers(text: string): boolean {
  return SIMPLIFIED_CHINESE_MARKERS.test(text);
}

export function hasKanaOrHangul(text: string): boolean {
  return KANA_OR_HANGUL.test(text);
}

export function displayLrcTranslation(
  text: string | undefined,
  isExternalLrc: boolean | undefined,
  enabled: boolean
): string | undefined {
  if (!enabled || !isExternalLrc || !text || !hasSimplifiedChineseMarkers(text)) {
    return text;
  }

  // Protect ambiguous quoted source material even when the surrounding translation is clearly Chinese.
  const parts = text.split(QUOTED_LEARNER_TEXT);
  let didConvert = false;
  const projected = parts.map((part, index) => {
    if (index % 2 !== 0 || !hasSimplifiedChineseMarkers(part) || hasKanaOrHangul(part)) {
      return part;
    }
    didConvert = true;
    return convertSimplifiedChinese(part);
  });
  return didConvert ? projected.join('') : text;
}
