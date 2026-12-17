/**
 * Anki 注音语法（`漢字[かんじ]`）生成：制卡时把目标词的注音与 `<b>` 高亮**预埋**进 `SentFuriganaN`。
 *
 * 为什么要预埋：5mdld 卡组的背面模板用 `{{furigana:SentFuriganaN}}` 渲染，CSS 的
 * `.SentFurigana b` 才给目标词染色；正面的 `markWords()` 在实机上不可见（`.card strong`
 * 把字重重置为 inherit，`.SentKanji` 没有染色规则）。证据见
 * `.trellis/tasks/11-11-anki-profile-engine/research/anki-5mdld-template-highlight.md`。
 *
 * 与 `buildFuriganaHtml` 的关系：两者都按 token 的 `surface` 在原文里顺序定位（同一口径），
 * 但输出格式不同 —— 这里是 Anki 的 `surface[reading]` 文本语法，不是 `<ruby>` HTML。
 */

import { findTokenTargetRanges } from '@okashi/core';
import { containsKanji, escapeHtml } from './furigana.js';
import { toHiragana } from './romaji.js';

/** 生成 Anki 注音串所需的最小 token 形状（desktop 的 `AnkiLyricLine.tokens` 是它的超集）。 */
export interface AnkiSentenceToken {
  surface: string;
  base: string;
  reading?: string;
}

/**
 * 读法渲染语法：
 * - `anki-furigana`：Anki 的 `漢字[かんじ]`（由 `{{furigana:}}` 模板过滤器渲染）；
 * - `html-ruby`：`<ruby>漢字<rt>かんじ</rt></ruby>`（模板直接按 HTML 渲染时用）；
 * - `plain`：纯文本（`bold` / `none` 高亮策略共用，靠 `<b>` 或什么都不加）。
 */
export type AnkiHighlightSyntax = 'anki-furigana' | 'html-ruby' | 'plain';

export type AnkiHighlightWrap = 'b' | 'strong' | 'none';

export interface AnkiSentenceReadingOptions {
  /** 目标词出现多处时是否全部高亮，默认 true。 */
  allOccurrences?: boolean;
}

export interface AnkiSentenceFormatOptions extends AnkiSentenceReadingOptions {
  /** 读法渲染语法，默认 `anki-furigana`。 */
  syntax?: AnkiHighlightSyntax;
  /** 目标词包裹标签，默认 `b`；`none` 表示不加标签。 */
  wrap?: AnkiHighlightWrap;
  /** 是否给目标词加高亮标签，默认 true（`none` 高亮策略传 false）。 */
  highlight?: boolean;
  /** 是否把英文词间空白编码为 `&nbsp;<wbr>`（供会清理 DOM 文本空白的模板保留空格）。 */
  encodeEnglishWordGaps?: boolean;
}

export interface AnkiSentenceReading {
  /** 渲染后的文本（已做 HTML 转义），可直接写入目标字段。 */
  text: string;
  /** 目标词是否在文本中命中（用于制卡后的警告）。 */
  matched: boolean;
}

/**
 * Anki 的 `{{furigana:…}}` / `{{kanji:…}}` 用 `[...]` 分组，正文里的方括号会让解析错位
 * （`[` 之后的注音会被当成读音）。因此这里把方括号转成 HTML 实体 —— 卡片按 HTML 渲染，
 * 用户看到的仍是 `[` `]`，但不会破坏注音解析。
 */
function escapeAnkiText(text: string): string {
  return escapeHtml(text).replaceAll('[', '&#91;').replaceAll(']', '&#93;');
}

interface LocatedToken {
  surface: string;
  base: string;
  reading?: string;
  /** 在原文中的起止位置（`end` 为开区间）。 */
  start: number;
  end: number;
}

/**
 * 用 token 的 `surface` 在原文里顺序定位（与 `buildFuriganaHtml` 同口径）：
 * 找不到的 token 跳过且不推进游标，保证后续 token 仍能被定位。
 */
function locateTokens(rawText: string, tokens: AnkiSentenceToken[]): LocatedToken[] {
  const located: LocatedToken[] = [];
  let cursor = 0;

  for (const token of tokens) {
    const surface = token?.surface ?? '';
    if (!surface) {
      continue;
    }

    const at = rawText.indexOf(surface, cursor);
    if (at < 0) {
      continue;
    }

    located.push({
      surface,
      base: token.base || surface,
      ...(token.reading ? { reading: token.reading } : {}),
      start: at,
      end: at + surface.length
    });
    cursor = at + surface.length;
  }

  return located;
}

/** 该 token 会生成 `surface[reading]`（只有含汉字且有读音的 token 才会）。 */
function tokenHasReading(token: LocatedToken): boolean {
  return Boolean(token.reading) && containsKanji(token.surface);
}

/** 拉丁词之间的原始空格必须保留，否则混合行的英语部分会被拼成一串。 */
function isLatinToken(token: LocatedToken | undefined): boolean {
  return Boolean(token && /[A-Za-z]/.test(token.surface));
}

function normalizeFuriganaGap(gap: string, previous: LocatedToken | undefined, next: LocatedToken | undefined): string {
  if (isLatinToken(previous) || isLatinToken(next)) {
    return gap.replace(/\s+/g, ' ');
  }
  return gap.replace(/\s+/g, (_space, offset: number, source: string) => (source[offset - 1] === ';' ? ' ' : ''));
}

const HTML_WORD_GAP = '&nbsp;<wbr>';
const LATIN_BEFORE_GAP = /\p{Script=Latin}[\p{P}\p{S}\p{M}\p{Nd}]*$/u;
const LATIN_AFTER_GAP = /^[\p{P}\p{S}\p{M}\p{Nd}]*\p{Script=Latin}/u;

function isProtectedAnkiGap(text: string, gapStart: number, gapEnd: number): boolean {
  if (LATIN_BEFORE_GAP.test(text.slice(0, gapStart)) || LATIN_AFTER_GAP.test(text.slice(gapEnd))) {
    return true;
  }
  return gapEnd < text.length && text.slice(0, gapStart).endsWith(';');
}

function renderWithEnglishWordGaps(
  text: string,
  start: number,
  end: number,
  renderText: (value: string) => string
): string {
  const segment = text.slice(start, end);
  let result = '';
  let cursor = 0;
  for (const { 0: gap, index } of segment.matchAll(/\s+/gu)) {
    const gapStart = start + index;
    const gapEnd = gapStart + gap.length;
    if (!isProtectedAnkiGap(text, gapStart, gapEnd)) {
      continue;
    }
    result += renderText(segment.slice(cursor, index)) + HTML_WORD_GAP;
    cursor = index + gap.length;
  }
  return result + renderText(segment.slice(cursor));
}

/** 保护拉丁文附近的词间空格与 `; ` 行分隔符后的空格（可隔着标点），在转义和组装卡片模板时插入可折行的 HTML。 */
export function protectAnkiEnglishWordGaps(text: string, renderText = (value: string) => value): string {
  return renderWithEnglishWordGaps(text, 0, text.length, renderText);
}

/** 单个 token 的渲染片段：注音语法 / ruby HTML / 纯文本。 */
function renderToken(token: LocatedToken, syntax: AnkiHighlightSyntax): string {
  const surface = syntax === 'anki-furigana' ? escapeAnkiText(token.surface) : escapeHtml(token.surface);
  const reading = token.reading ? toHiragana(token.reading) : '';

  if (!reading || !containsKanji(token.surface)) {
    return surface;
  }
  if (syntax === 'anki-furigana') {
    return `${surface}[${escapeAnkiText(reading)}]`;
  }
  if (syntax === 'html-ruby') {
    return `<ruby>${surface}<rt>${escapeHtml(reading)}</rt></ruby>`;
  }
  // plain：读法不显示，只用原文。
  return surface;
}

function escapeFor(syntax: AnkiHighlightSyntax, text: string): string {
  return syntax === 'anki-furigana' ? escapeAnkiText(text) : escapeHtml(text);
}

/**
 * 没有可用 token 时的兜底：目标词按子串定位（`bold` / `plain` 可高亮；注音语法只能整段转义，
 * 与历史行为一致 —— 没有分词就无法安全地插入 `[...]`）。
 */
function fallbackText(
  text: string,
  target: string,
  syntax: AnkiHighlightSyntax,
  wrap: AnkiHighlightWrap,
  highlight: boolean,
  allOccurrences: boolean,
  encodeEnglishWordGaps: boolean
): AnkiSentenceReading {
  const escapeFallback = (start: number, end: number): string =>
    encodeEnglishWordGaps
      ? renderWithEnglishWordGaps(text, start, end, (value) => escapeFor(syntax, value))
      : escapeFor(syntax, text.slice(start, end));

  if (syntax === 'anki-furigana' || !highlight || wrap === 'none' || !target) {
    // 无 token 时没有可生成的注音，保留原文空格即可；不能把整句空白抹掉。
    return {
      text: escapeFallback(0, text.length),
      matched: Boolean(target) && text.includes(target)
    };
  }

  const tag = wrap;
  let out = '';
  let cursor = 0;
  let matched = false;

  while (cursor <= text.length) {
    const at = text.indexOf(target, cursor);
    if (at < 0) {
      break;
    }
    out += escapeFallback(cursor, at);
    out += `<${tag}>${escapeFallback(at, at + target.length)}</${tag}>`;
    cursor = at + target.length;
    matched = true;
    if (!allOccurrences) {
      break;
    }
  }
  out += escapeFallback(cursor, text.length);

  return { text: out, matched };
}

/**
 * 把一行（或多行拼接后的）原文 + 分词结果渲染成目标字段文本，并按需给目标词加高亮标签。
 *
 * 这是注音 / ruby / 纯文本三种语法的**唯一**实现：token 定位与目标词匹配都在这里，
 * 上层（desktop 的 profile 引擎）只选择 `syntax` / `wrap`，不另写一份。
 *
 * @param rawText 例句原文（纯文本）
 * @param tokens 与 `rawText` 同源、同顺序的分词结果
 * @param targetBaseForm 目标词的辞书形（token 的 `base` 或 `surface` 拼接要等于它）
 */
export function buildAnkiSentenceText(
  rawText: string,
  tokens: AnkiSentenceToken[],
  targetBaseForm: string,
  options: AnkiSentenceFormatOptions = {}
): AnkiSentenceReading {
  const text = rawText ?? '';
  const target = (targetBaseForm ?? '').trim();
  const syntax = options.syntax ?? 'anki-furigana';
  const wrap = options.wrap ?? 'b';
  const highlight = options.highlight ?? true;
  const allOccurrences = options.allOccurrences ?? true;
  const encodeEnglishWordGaps = options.encodeEnglishWordGaps ?? false;

  // 没有分词数据时只能尽力而为：原文转义后整段使用，命中判断退化成子串包含。
  if (!text.trim() || !tokens || tokens.length === 0) {
    return fallbackText(text, target, syntax, wrap, highlight, allOccurrences, encodeEnglishWordGaps);
  }

  const located = locateTokens(text, tokens);
  if (located.length === 0) {
    return fallbackText(text, target, syntax, wrap, highlight, allOccurrences, encodeEnglishWordGaps);
  }

  const ranges = findTokenTargetRanges(located, target);
  const activeRanges = allOccurrences ? ranges : ranges.slice(0, 1);
  const mark = highlight && wrap !== 'none';

  const highlighted = new Array<boolean>(located.length).fill(false);
  if (mark) {
    for (const range of activeRanges) {
      for (let index = range.from; index <= range.to; index += 1) {
        highlighted[index] = true;
      }
    }
  }

  // 5mdld 的句子规则：每个带注音的词/高亮组前必须有一个空格，Anki 的
  // `{{furigana:}}` 才能把 ruby 对齐到正确的 base；其余原文空白去掉。
  // 用户手动修复后的 COLORS 串就是这条规则的基准。
  const furigana = syntax === 'anki-furigana';
  const rangeHasReading = new Map<number, boolean>();
  for (const range of activeRanges) {
    rangeHasReading.set(range.from, located.slice(range.from, range.to + 1).some(tokenHasReading));
  }

  let out = '';
  let cursor = 0;
  let open = false;

  const renderGap = (end: number, previous: LocatedToken | undefined, next?: LocatedToken): string => {
    if (encodeEnglishWordGaps) {
      return renderWithEnglishWordGaps(text, cursor, end, (value) =>
        escapeFor(syntax, furigana ? value.replace(/\s+/g, '') : value)
      );
    }
    const gap = text.slice(cursor, end);
    return furigana ? escapeAnkiText(normalizeFuriganaGap(gap, previous, next)) : escapeFor(syntax, gap);
  };

  for (let index = 0; index < located.length; index += 1) {
    const token = located[index];
    const needsReadingDelimiter =
      furigana &&
      ((highlighted[index] && rangeHasReading.get(index) === true) || (!highlighted[index] && tokenHasReading(token)));

    // 标点保留，空白去掉；空格由下面的注音规则重新插入。
    if (token.start > cursor) {
      // 高亮组只包目标词本身：先把标签收在词尾，再把词间空格放到标签外。
      // 日语 furigana 会把空白抹掉，行为不变；英语 bold 不会出现 `<b>built </b>`。
      if (open && !highlighted[index]) {
        out += `</${wrap}>`;
        open = false;
      }
      out += renderGap(token.start, located[index - 1], token);
    }

    const needsSpace = needsReadingDelimiter && out.length > 0 && !out.endsWith(' ');
    if (needsSpace) {
      out += ' ';
    }

    if (highlighted[index] && !open) {
      out += `<${wrap}>`;
      open = true;
    } else if (!highlighted[index] && open) {
      out += `</${wrap}>`;
      open = false;
    }

    out += renderToken(token, syntax);
    cursor = token.end;
  }

  if (open) {
    out += `</${wrap}>`;
  }
  if (cursor < text.length) {
    out += renderGap(text.length, located.at(-1));
  }

  return {
    text: out || escapeFor(syntax, text),
    matched: ranges.length > 0
  };
}

/**
 * 5mdld 口径的便捷封装：Anki 注音语法 + `<b>` 高亮。
 *
 * @param rawText 例句原文（纯文本）
 * @param tokens 与 `rawText` 同源、同顺序的分词结果
 * @param targetBaseForm 目标词的辞书形（token 的 `base` 或 `surface` 拼接要等于它）
 * @returns `text` 写入 `SentFuriganaN`；`matched` 为 false 时调用方出卡并给出警告
 */
export function buildAnkiSentenceReading(
  rawText: string,
  tokens: AnkiSentenceToken[],
  targetBaseForm: string,
  options: AnkiSentenceReadingOptions = {}
): AnkiSentenceReading {
  return buildAnkiSentenceText(rawText, tokens, targetBaseForm, {
    syntax: 'anki-furigana',
    wrap: 'b',
    ...options
  });
}
