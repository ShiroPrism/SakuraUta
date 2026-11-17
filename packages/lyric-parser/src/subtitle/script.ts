/**
 * 字幕文本的脚本特征。只做角色推断/配对用的弱证据：
 * 带假名是日文的强证据；纯汉字既可能是中文，也可能是日文（ADR-0029 的教训）。
 * 因此这里只报告「有没有假名 / 汉字 / 拉丁」，不直接给出语言结论。
 */

export interface ScriptProfile {
  hasKana: boolean;
  hasHan: boolean;
  hasLatin: boolean;
  /** 有汉字、没有假名；可能是中文，也可能是纯汉字日文。 */
  hanOnly: boolean;
}

const KANA_REGEX = /[\u3040-\u30ff\u31f0-\u31ff]/;
const HAN_REGEX = /[\u3400-\u9fff\uf900-\ufaff]/;
const LATIN_REGEX = /[A-Za-z]/;

export function inspectScript(text: string): ScriptProfile {
  const hasKana = KANA_REGEX.test(text);
  const hasHan = HAN_REGEX.test(text);
  const hasLatin = LATIN_REGEX.test(text);
  return { hasKana, hasHan, hasLatin, hanOnly: hasHan && !hasKana };
}
