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

const ZH_POS_LABELS: Record<string, string> = {
  n: '名词',
  nr: '人名',
  ns: '地名',
  nt: '机构',
  nz: '专名',
  ng: '名词',
  vn: '动名词',
  an: '名形词',
  v: '动词',
  vg: '动词',
  vd: '副动词',
  a: '形容词',
  ad: '副形词',
  ag: '形容词',
  b: '区别词',
  z: '状态词',
  d: '副词',
  r: '代词',
  m: '数词',
  q: '量词',
  t: '时间',
  s: '处所',
  f: '方位',
  p: '介词',
  c: '连词',
  u: '助词',
  uj: '助词',
  ul: '助词',
  uv: '助词',
  uz: '助词',
  ug: '助词',
  y: '语气词',
  e: '叹词',
  o: '拟声词',
  l: '习语',
  i: '成语',
  x: '符号',
  w: '符号'
};

const KO_POS_LABELS: Record<string, string> = {
  NNG: '名词',
  NNP: '专名',
  NNB: '依存名词',
  NP: '代词',
  NR: '数词',
  VV: '动词',
  VA: '形容词',
  VX: '辅助谓词',
  VCP: '肯定谓词',
  VCN: '否定谓词',
  MM: '冠形词',
  MAG: '副词',
  MAJ: '接续副词',
  IC: '感叹词',
  JKS: '主格助词',
  JKC: '补格助词',
  JKG: '属格助词',
  JKO: '宾格助词',
  JKB: '副词格助词',
  JKV: '呼格助词',
  JKQ: '引用助词',
  JX: '补助词',
  JC: '接续助词',
  EP: '先语末词尾',
  EF: '终结词尾',
  EC: '连接词尾',
  ETN: '名词性词尾',
  ETM: '定语性词尾',
  XPN: '前缀',
  XSN: '名词后缀',
  XSV: '动词后缀',
  XSA: '形容后缀',
  XR: '词根',
  SL: '外文',
  SH: '汉字',
  SN: '数词',
  SF: '标点',
  SE: '省略号',
  SSO: '标点',
  SSC: '标点',
  SC: '分隔符',
  SY: '符号',
  SP: '标点',
  SW: '符号',
  SO: '符号',
  SS: '引号',
  UNA: '未知'
};

/**
 * 学习面短词性展示文案：中韩原始词性标签（Jieba / Sejong）翻译为简短中文标签，
 * 日/英沿用原始标签；`tokenTitle` 与调试页仍显示原始词性标签。
 */
export function formatPosLabel(pos?: string | null, lang?: string): string {
  const trimmed = pos?.trim() ?? '';
  if (!trimmed) {
    return '';
  }
  if (lang === 'zh') {
    const lower = trimmed.toLowerCase();
    if (ZH_POS_LABELS[lower]) {
      return ZH_POS_LABELS[lower];
    }
    const prefix = lower[0] ?? '';
    if (prefix === 'n') return '名词';
    if (prefix === 'v') return '动词';
    if (prefix === 'a') return '形容词';
    if (prefix === 'u') return '助词';
    return trimmed;
  }
  if (lang === 'ko') {
    const head = trimmed.split('+')[0]?.trim().toUpperCase() ?? trimmed.toUpperCase();
    if (KO_POS_LABELS[head]) {
      return KO_POS_LABELS[head];
    }
    if (head.startsWith('J')) return '助词';
    if (head.startsWith('E')) return '词尾';
    if (head.startsWith('XP') || head.startsWith('XS')) return '词缀';
    if (head.startsWith('S')) return '符号';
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
  const parts = [`词形：${token.surface}`, `词典形：${token.base}`];
  if (token.reading) {
    parts.push(`读音：${token.reading}`);
  }
  if (token.romaji) {
    parts.push(`罗马音：${token.romaji}`);
  }
  parts.push(`词性：${token.pos ?? '—'}`);
  if (token.lang) {
    parts.push(`语种：${token.lang}`);
  }
  parts.push('点击查看词典释义');
  return parts.join('\n');
}
