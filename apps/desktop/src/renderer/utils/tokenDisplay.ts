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
import { posCategory, posHead, type PosCategory } from '@okashi/core';
import { hasTranslation, t } from '../i18n/index.js';
import { languageLabel } from './displayLabels.js';

/** 符号类词性：不是歌词文字，播放面板与调试页的"隐藏符号"开关都排除它们。 */
export const SYMBOL_POS_PATTERN = /^(記号|補助記号|空白|unknown|PUNCT|SYM|x|w)$/;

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
 * 读音槽是“整行对齐”问题，不是“每个词独立占位”：
 * 同一展示行只要有一个词有读音，整行词块保留同高读音槽；
 * 整行都没有读音（英语歌词）时必须完全收起，不得强制留白。
 */
export function hasAnyTokenReading(tokens: TokenDetail[]): boolean {
  return tokens.some((token) => Boolean(token.reading?.trim()));
}

/**
 * 词性展示口径的单一来源：`posHead`（取首段）与 `posCategory`（5+中性展示色组）
 * 都再导出 `@okashi/core` 的实现，避免渲染层与统计/召回各写一份。
 *
 * 注意：`posCategory` 只服务界面着色，不是 `PosClass`（实词口径）；后者继续由
 * core 的 `classifyPos` / `isContentPos` / `isRecallContentPos` 服务统计与召回
 * （ADR-0020 / ADR-0039）。本文件只保留展示特有判定与色组→类名映射。
 */
export { posCategory, posHead, type PosCategory };

/**
 * 词性展示色组的**文字色**类名（词块内的词性标签用，无背景）。
 *
 * ⚠️ 必须是完整字面量：Tailwind 只扫描源码里的静态字符串，
 * 在组件里拼 `text-[var(--ok-pos-${c})]` 不会生成对应规则。
 */
const POS_CATEGORY_TEXT_CLASS: Record<PosCategory, string> = {
  noun: 'text-[var(--ok-pos-noun)]',
  verb: 'text-[var(--ok-pos-verb)]',
  adjective: 'text-[var(--ok-pos-adjective)]',
  modifier: 'text-[var(--ok-pos-modifier)]',
  function: 'text-[var(--ok-pos-function)]',
  other: 'text-[var(--ok-pos-other)]'
};

/**
 * 词性展示色组的**徽标**类名：文字取色组色 + 同色 8% 与 surface-2 的实底混色。
 *
 * 锚定 `surface-2` 而不是 `transparent`：卡片 hover 到 `surface-3` 时徽标底不变，
 * 对比度不会随父级 hover 掉到 4.5:1 以下。不新增 `--ok-pos-*-bg` token。
 */
const POS_CATEGORY_CHIP_CLASS: Record<PosCategory, string> = {
  noun: 'bg-[color-mix(in_srgb,var(--ok-pos-noun)_8%,var(--ok-surface-2))] text-[var(--ok-pos-noun)]',
  verb: 'bg-[color-mix(in_srgb,var(--ok-pos-verb)_8%,var(--ok-surface-2))] text-[var(--ok-pos-verb)]',
  adjective: 'bg-[color-mix(in_srgb,var(--ok-pos-adjective)_8%,var(--ok-surface-2))] text-[var(--ok-pos-adjective)]',
  modifier: 'bg-[color-mix(in_srgb,var(--ok-pos-modifier)_8%,var(--ok-surface-2))] text-[var(--ok-pos-modifier)]',
  function: 'bg-[color-mix(in_srgb,var(--ok-pos-function)_8%,var(--ok-surface-2))] text-[var(--ok-pos-function)]',
  other: 'bg-[color-mix(in_srgb,var(--ok-pos-other)_8%,var(--ok-surface-2))] text-[var(--ok-pos-other)]'
};

/** 词性标签的文字色类名（词块内标签，背景沿用词块底色）。 */
export function posCategoryTextClass(pos?: string | null): string {
  return POS_CATEGORY_TEXT_CLASS[posCategory(pos)];
}

/** 词性徽标的类名（词卡 / 播放面板 / 调试词表 / 词频表共用同一映射）。 */
export function posCategoryChipClass(pos?: string | null): string {
  return POS_CATEGORY_CHIP_CLASS[posCategory(pos)];
}

const POS_CATEGORY_BAR_CLASS: Record<PosCategory, string> = {
  noun: 'bg-[var(--ok-pos-noun)]',
  verb: 'bg-[var(--ok-pos-verb)]',
  adjective: 'bg-[var(--ok-pos-adjective)]',
  modifier: 'bg-[var(--ok-pos-modifier)]',
  function: 'bg-[var(--ok-pos-function)]',
  other: 'bg-[var(--ok-pos-other)]'
};

const POS_CATEGORY_SOLID_CHIP_CLASS: Record<PosCategory, string> = {
  noun: 'bg-[var(--ok-pos-noun)] text-[var(--ok-pos-solid-fg)]',
  verb: 'bg-[var(--ok-pos-verb)] text-[var(--ok-pos-solid-fg)]',
  adjective: 'bg-[var(--ok-pos-adjective)] text-[var(--ok-pos-solid-fg)]',
  modifier: 'bg-[var(--ok-pos-modifier)] text-[var(--ok-pos-solid-fg)]',
  function: 'bg-[var(--ok-pos-function)] text-[var(--ok-pos-solid-fg)]',
  other: 'bg-[var(--ok-pos-other)] text-[var(--ok-pos-solid-fg)]'
};

const POS_CATEGORY_ACTIVE_SURFACE_CLASS: Record<PosCategory, string> = {
  noun: 'bg-[color-mix(in_srgb,var(--ok-pos-noun)_14%,var(--ok-surface-2))]',
  verb: 'bg-[color-mix(in_srgb,var(--ok-pos-verb)_14%,var(--ok-surface-2))]',
  adjective: 'bg-[color-mix(in_srgb,var(--ok-pos-adjective)_14%,var(--ok-surface-2))]',
  modifier: 'bg-[color-mix(in_srgb,var(--ok-pos-modifier)_14%,var(--ok-surface-2))]',
  function: 'bg-[color-mix(in_srgb,var(--ok-pos-function)_14%,var(--ok-surface-2))]',
  other: 'bg-[color-mix(in_srgb,var(--ok-pos-other)_14%,var(--ok-surface-2))]'
};

/** 段落分词行内词元的词性语义细横线类名。 */
export function posCategoryBarClass(pos?: string | null): string {
  return POS_CATEGORY_BAR_CLASS[posCategory(pos)];
}

/** 段落分词悬停/选中态的实心词性胶囊类名（配 --ok-pos-solid-fg 保明暗对比度）。 */
export function posCategorySolidChipClass(pos?: string | null): string {
  return POS_CATEGORY_SOLID_CHIP_CLASS[posCategory(pos)];
}

/** 段落分词悬停/选中态的词形浅底类名。 */
export function posCategoryActiveSurfaceClass(pos?: string | null): string {
  return POS_CATEGORY_ACTIVE_SURFACE_CLASS[posCategory(pos)];
}

/**
 * 学习面短词性展示文案：四语（ja / en / zh / ko）在学习界面走 `pos.*` i18n 词典，
 * 按当前 UI 语言渲染简短标签；`tokenTitle` 与调试页仍显示引擎原始词性标签。
 */
export function formatPosLabel(pos?: string | null, lang?: string): string {
  const trimmed = pos?.trim() ?? '';
  if (!trimmed) {
    return '';
  }
  if (lang === 'ja') {
    const head = posHead(trimmed);
    const key = `pos.ja.${head}`;
    return hasTranslation(key) ? t(key) : trimmed;
  }
  if (lang === 'en') {
    const upper = trimmed.toUpperCase();
    const key = `pos.en.${upper}`;
    return hasTranslation(key) ? t(key) : trimmed;
  }
  if (lang === 'zh') {
    const lower = trimmed.toLowerCase();
    if (hasTranslation(`pos.zh.${lower}`)) {
      return t(`pos.zh.${lower}`);
    }
    const prefix = lower[0] ?? '';
    if (prefix === 'n' || prefix === 'v' || prefix === 'a' || prefix === 'u') {
      return t(`pos.zh.${prefix}`);
    }
    return trimmed;
  }
  if (lang === 'ko') {
    const head = trimmed.split('+')[0]?.trim().toUpperCase() ?? trimmed.toUpperCase();
    if (hasTranslation(`pos.ko.${head}`)) {
      return t(`pos.ko.${head}`);
    }
    if (head.startsWith('J')) return t('pos.ko.particle');
    if (head.startsWith('E')) return t('pos.ko.ending');
    if (head.startsWith('XP') || head.startsWith('XS')) return t('pos.ko.affix');
    if (head.startsWith('S')) return t('pos.ko.symbol');
    return trimmed;
  }
  return trimmed;
}

/**
 * 当前句学习面是否显示辞書形行：只给实词类（名詞/動詞/形容詞系/修飾），
 * 且词典形确实不同于词形。助詞/助動詞/その他不显示，避免语法词噪声。
 */
export function showBaseForm(token: TokenDetail): boolean {
  const differsIgnoringCase = Boolean(token.base) && token.base.toLowerCase() !== token.surface.toLowerCase();
  if (!differsIgnoringCase) {
    return false;
  }
  // 英语的词形学习面只看 lemma 与 surface 是否不同；clitic（n't → not）也必须可见。
  if (token.lang === 'en') {
    return true;
  }
  const category = posCategory(token.pos);
  // 韩语缩略代词（널 → 너）在词性着色属 function，但原形展示有助于初学者辨认代词。
  if (token.lang === 'ko' && token.pos?.split('+')[0]?.trim().toUpperCase() === 'NP') {
    return true;
  }
  return category !== 'function' && category !== 'other';
}

/**
 * 词元卡片的原生 tooltip 文案（当前句学习面与词元流共用）。
 * 字段顺序固定：词形 / 词典形 / 读音 / 罗马音 / 词性 / 语种 / 点击提示。
 */
export function tokenTitle(token: TokenDetail): string {
  const parts = [
    t('lyrics.tokenTitle.surface', { value: token.surface }),
    t('lyrics.tokenTitle.base', { value: token.base })
  ];
  if (token.reading) {
    parts.push(t('lyrics.tokenTitle.reading', { value: token.reading }));
  }
  if (token.romaji) {
    parts.push(t('lyrics.tokenTitle.romaji', { value: token.romaji }));
  }
  parts.push(t('lyrics.tokenTitle.pos', { value: token.pos ?? '—' }));
  if (token.lang) {
    parts.push(t('lyrics.tokenTitle.lang', { value: languageLabel(token.lang) }));
  }
  parts.push(t('lyrics.tokenTitle.clickHint'));
  return parts.join('\n');
}
