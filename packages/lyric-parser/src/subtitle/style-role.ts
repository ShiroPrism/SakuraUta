/**
 * ASS 样式族 → 角色判定表（C1 design.md §3 / ADR-0029 §2–§3）。
 *
 * 判定顺序固定：**先黑名单，再语言族，最后兜底为 `text`**。
 *
 * ⚠️ 语言族用**样式名**判定，不用「含假名」启发式：真实文件里 `OPJP` 有 `蟻!? 梨!?`
 * 这种纯汉字 + 符号的日文行，而 `OPCN` 的 `柚吧!? 莓吧!?` 会含汉字 —— 用「含假名」
 * 会把日文行错判成中文（与 ADR-0010 的教训同类）。样式族是发布组**显式给出的语义**。
 */

import type { SubtitleLineRole } from './types.js';

export interface StyleRoleDecision {
  role: SubtitleLineRole;
  excludedReason?: 'style';
}

/**
 * zh 族判定：样式名含 `CN` 即中文轨。
 *
 * 真实文件的形态：`Text - CN`、`Text - CN - top`、`OPCN`、`EDCN`。
 * 用「含 CN 子串」而不是 `\bCN\b`：`OPCN` / `EDCN` 里 CN 紧贴字母，词边界匹配不到它们。
 */
const ZH_STYLE_HINT_REGEX = /CN/i;

/**
 * 非台词样式黑名单（**按样式名分词做大小写不敏感匹配**）。
 *
 * ⚠️ 不能写成「精确相等」：真实文件里同一批字幕同时存在 `Ruby` 与 `RUBY`
 * （`…[05]…chs.ass` 的 `RUBY` 挂着 `♂`／`♀`／`※辣妹语` 这类批注），精确匹配会漏掉后者。
 *
 * 分词的另一个好处：样式名 `Design` 不会被 `sign` 误伤（`design` ≠ `sign`）。
 */
const EXCLUDED_STYLE_TOKENS = new Set([
  'sign', // 图形字幕（片头卡 / 标题）
  'ruby', // 注音
  'note', // 注释层：中文文化注释与 `{\p1}` 矢量绘图坐标都挂在这里
  'title',
  'screen',
  'typeset',
  'typesetting',
  'staff',
  'credit',
  'credits',
  'logo'
]);

/** 样式名 → 小写字母数字词元（CJK 与标点一律视作分隔符）。 */
function styleTokens(styleName: string): string[] {
  return styleName
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * 判定一条 ASS 事件的角色。
 *
 * @param styleName `Style` 字段（样式族来源）
 * @param actorName `Name` 字段（`Credit` 是片尾署名卡）
 */
export function resolveAssStyleRole(styleName: string, actorName: string): StyleRoleDecision {
  const actor = actorName.trim().toLowerCase();

  // 片尾署名卡：`Sign` 样式 + `Name=Credit`，内容是翻译/校对名单而非台词。
  if (actor === 'credit') {
    return { role: 'excluded', excludedReason: 'style' };
  }
  // 图形/注音/注释类样式：不是「语言的文本」。
  if (styleTokens(styleName).some((token) => EXCLUDED_STYLE_TOKENS.has(token))) {
    return { role: 'excluded', excludedReason: 'style' };
  }
  // zh 族 → 译文轨（不入库、不进分词，只在展示层作译文）。
  if (ZH_STYLE_HINT_REGEX.test(styleName)) {
    return { role: 'translation' };
  }
  // 兜底：判不出来归 `text`（宁可多入库、不要漏台词）。
  return { role: 'text' };
}
