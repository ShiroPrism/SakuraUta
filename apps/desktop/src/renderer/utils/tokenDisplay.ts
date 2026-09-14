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

/** 符号类词性：不是歌词文字，播放面板与调试页的"隐藏符号"开关都排除它们。 */
export const SYMBOL_POS_PATTERN = /^(記号|補助記号|空白|unknown)$/;

/** 词性首段。IPADIC 形如 `名詞-普通名詞-一般`，取首段作为词性类别。 */
export function posHead(pos?: string): string {
  if (!pos) {
    return '';
  }
  const [head] = pos.split('-');
  return head?.trim() ?? '';
}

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
 */
export type PosClass = 'content' | 'particle' | 'other';

const CONTENT_POS_HEADS: ReadonlySet<string> = new Set(['名詞', '動詞', '形容詞', '形容動詞', '副詞']);

const PARTICLE_POS_HEADS: ReadonlySet<string> = new Set(['助詞', '助動詞']);

export function classifyPos(pos?: string): PosClass {
  const head = posHead(pos);
  if (CONTENT_POS_HEADS.has(head)) {
    return 'content';
  }
  if (PARTICLE_POS_HEADS.has(head)) {
    return 'particle';
  }
  return 'other';
}
