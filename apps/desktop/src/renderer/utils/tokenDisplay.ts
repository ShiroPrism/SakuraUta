/**
 * token 的**显示口径**判定（单一来源）。
 *
 * 播放面板（`TokenizationPanel.vue`）与分词调试页（`TokenizerView.vue`）都需要回答
 * 同一个问题：「这个 token 该不该出现在词块里」。该判定原先内联在播放面板组件里，
 * 调试页若再写一份就是第二处镜像拷贝（ADR-0011 记录的债务模式），因此集中到此处。
 *
 * 注意：这里是**展示口径**，不是入库口径（ADR-0017 的 `isLyricToken` 是入库/统计口径，
 * 位于 `@okashi/core`）。两者刻意不同源：展示要滤掉符号，入库要判"是否歌词文字"。
 */

import type { TokenDetail } from '@shared/types/tokenization.js';
import { classifyPos, posHead, type PosClass } from '@okashi/core';

/** 符号类词性：不是歌词文字，播放面板与调试页的"隐藏符号"开关都排除它们。 */
export const SYMBOL_POS_PATTERN = /^(記号|補助記号|空白|unknown)$/;

/** 词形本身是否承载内容（非空白、非纯标点/符号）。 */
export function hasDisplayableSurface(surface: string): boolean {
  if (!surface.trim()) {
    return false;
  }
  return !/^[\s\p{P}\p{S}]+$/u.test(surface);
}

/** 词性是否属于符号类（含引擎兜底残留的 `unknown`）。 */
export function isSymbolPos(pos?: string): boolean {
  return Boolean(pos) && SYMBOL_POS_PATTERN.test(pos as string);
}

/** 该 token 是否应出现在词块流/词表里。 */
export function isDisplayableToken(token: TokenDetail): boolean {
  if (!hasDisplayableSurface(token.surface)) {
    return false;
  }
  return !isSymbolPos(token.pos);
}

/**
 * 词块的粗粒度类别，用于只靠现有 `--ok-*` token 表达层级
 * （实词 = 实底 + 主文本色，语法词 = 透明底 + 次级色，其他 = 虚线边框 + muted）。
 *
 * `classifyPos` / `posHead` / `PosClass` 的实现与常量已上提到 `@okashi/core`
 * （词性口径的单一来源，ADR-0020）：此处**再导出**而非重写，使后端词频统计的
 * 实词口径与前端层级分类不可能各写一份。本文件只保留**展示特有**的判定
 * （`SYMBOL_POS_PATTERN` 等），它与入库口径刻意不同源（ADR-0017）。
 */
export { classifyPos, posHead, type PosClass };
