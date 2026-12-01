import type { TokenDetail } from '@shared/types/tokenization.js';
import type { TokenLang } from '@shared/types/tokenize.js';
import type { LyricsMetadataEntry } from '../composables/useLyricsMetadata.js';
import type { GrammarBlockPresentation } from './grammarPanel.js';
import { isDisplayableToken } from './tokenDisplay.js';
import type { NowPlayingLeftTab } from '../types/ui.js';

export type TokenizationViewMode = 'line' | 'paragraph';

export type ParagraphTokenSegment =
  | {
      kind: 'text';
      text: string;
    }
  | {
      kind: 'spacer';
    }
  | {
      kind: 'token';
      token: TokenDetail;
      tokenKey: string;
    };

export interface ParagraphTokenLine {
  lineId: string;
  time: number;
  rawText: string;
  language: TokenLang | null;
  active: boolean;
  hasTokens: boolean;
  hasKanjiReading: boolean;
  hasTokenRomaji: boolean;
  romajiText?: string;
  translationText?: string;
  segments: ParagraphTokenSegment[];
}

export interface ActiveGrammarDetailContext {
  block: GrammarBlockPresentation;
  inDetailView: boolean;
  currentLineId: string | null;
  previewDisabled: boolean;
  previewingLineId: string | null;
}

const HAN_SCRIPT_PATTERN = /\p{Script=Han}/u;
const WORD_SPACED_SCRIPT_PATTERN = /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Hangul}\p{Number}]/u;
const CJK_SCRIPT_PATTERN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const TIME_MATCH_TOLERANCE_SEC = 0.05;

function normalizeLyricMatchText(text: string): string {
  return text.normalize('NFC').trim();
}

function pushTextSegment(segments: ParagraphTokenSegment[], text: string): void {
  if (!text) {
    return;
  }
  const previous = segments[segments.length - 1];
  if (previous && previous.kind === 'text') {
    previous.text += text;
    return;
  }
  segments.push({ kind: 'text', text });
}

/**
 * 段落分词中汉字词的整词注音判定：
 * 全局 `furiganaEnabled` 开启、词形含汉字且具备有效读音时才显示注音。
 */
export function shouldShowTokenFurigana(token: TokenDetail, furiganaEnabled: boolean): boolean {
  if (!furiganaEnabled) {
    return false;
  }
  if (!token.reading?.trim()) {
    return false;
  }
  return HAN_SCRIPT_PATTERN.test(token.surface);
}

function isWordSpacedToken(token: TokenDetail): boolean {
  if (token.lang === 'en' || token.lang === 'ko') {
    return true;
  }
  return !CJK_SCRIPT_PATTERN.test(token.surface) && WORD_SPACED_SCRIPT_PATTERN.test(token.surface);
}

function shouldKeepWhitespaceAsSpacer(
  rawWhitespace: string,
  prev: ParagraphTokenSegment | undefined,
  next: ParagraphTokenSegment | undefined
): boolean {
  if (!prev || !next || prev.kind !== 'token' || next.kind !== 'token') {
    return false;
  }
  // Multiple ASCII spaces or full-width spaces (e.g. \u3000) represent intentional pauses in any script.
  if (rawWhitespace !== ' ') {
    return true;
  }
  // Single ASCII space separates ordinary words in Latin/Hangul/etc., already handled by flex gap.
  return !(isWordSpacedToken(prev.token) && isWordSpacedToken(next.token));
}

/**
 * 按原句文本与入库词元顺序构造段落分词行内片段：
 * - 词元间的标点与不可显示符号词元保留为不可点击的 `text` 片段，保证整句标点可读性；
 * - 相邻拉丁/韩文/数字词元间的单个 ASCII 空格由容器 flex gap 承担，不再重复占位；
 * - 日文词元间空格、跨语种边界空格及全角/多空格停顿保留为 `{ kind: 'spacer' }` 气口；
 * - 可展示词元生成独立可点片段，缺失或无法顺序对齐时安全保留原文字符。
 */
export function buildParagraphTokenSegments(
  rawText: string,
  tokens: readonly TokenDetail[],
  lineKeyPrefix: string
): ParagraphTokenSegment[] {
  if (!rawText) {
    return [];
  }
  if (tokens.length === 0) {
    return [{ kind: 'text', text: rawText }];
  }

  const segments: ParagraphTokenSegment[] = [];
  let cursor = 0;

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    const surface = token.surface;
    if (!surface) {
      continue;
    }

    const foundAt = rawText.indexOf(surface, cursor);
    if (foundAt < 0) {
      continue;
    }

    if (foundAt > cursor) {
      pushTextSegment(segments, rawText.slice(cursor, foundAt));
    }

    if (isDisplayableToken(token)) {
      segments.push({
        kind: 'token',
        token,
        tokenKey: `${lineKeyPrefix}:${index}:${surface}`
      });
    } else {
      pushTextSegment(segments, surface);
    }

    cursor = foundAt + surface.length;
  }

  if (cursor < rawText.length) {
    pushTextSegment(segments, rawText.slice(cursor));
  }

  const hasToken = segments.some((segment) => segment.kind === 'token');
  if (!hasToken) {
    return [{ kind: 'text', text: rawText }];
  }

  const normalizedSegments: ParagraphTokenSegment[] = [];
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    if (segment.kind !== 'text') {
      normalizedSegments.push(segment);
      continue;
    }
    const trimmed = segment.text.trim();
    if (trimmed) {
      normalizedSegments.push({ kind: 'text', text: trimmed });
      continue;
    }
    if (shouldKeepWhitespaceAsSpacer(segment.text, segments[index - 1], segments[index + 1])) {
      normalizedSegments.push({ kind: 'spacer' });
    }
  }

  return normalizedSegments.length > 0 ? normalizedSegments : [{ kind: 'text', text: rawText }];
}

function findMatchingMetadataEntry(
  line: { time: number; text: string },
  metadataEntries: readonly LyricsMetadataEntry[]
): LyricsMetadataEntry | undefined {
  const normalizedLine = normalizeLyricMatchText(line.text);

  const exactTimeAndText = metadataEntries.find(
    (entry) =>
      Math.abs(entry.time - line.time) < TIME_MATCH_TOLERANCE_SEC &&
      normalizeLyricMatchText(entry.rawText) === normalizedLine
  );
  if (exactTimeAndText) {
    return exactTimeAndText;
  }

  const timeMatched = metadataEntries.find((entry) => Math.abs(entry.time - line.time) < TIME_MATCH_TOLERANCE_SEC);
  if (timeMatched) {
    return timeMatched;
  }

  return metadataEntries.find((entry) => normalizeLyricMatchText(entry.rawText) === normalizedLine);
}

/**
 * 组装左栏「段落分词视图」的行模型：
 * - 将当前解析段的 `sourceLines` 与歌词元信息条目对齐，取入库 tokens、romajiText 与 translationText；
 * - 中韩行（ADR-0057）或无分词行保留纯文本展示与试听能力，不丢失任何一句。
 */
export function buildParagraphTokenLines(
  block: GrammarBlockPresentation,
  metadataEntries: readonly LyricsMetadataEntry[],
  currentLineId: string | null
): ParagraphTokenLine[] {
  return block.sourceLines.map((line) => {
    const matched = findMatchingMetadataEntry(line, metadataEntries);
    const isNonLearningLanguage = matched?.language === 'ko' || matched?.language === 'zh';
    const rawTokens = !isNonLearningLanguage && matched?.tokens ? matched.tokens : [];
    const language = matched?.language ?? rawTokens.find((token) => token.lang)?.lang ?? null;
    const segments =
      rawTokens.length > 0
        ? buildParagraphTokenSegments(line.text, rawTokens, line.lineId)
        : [{ kind: 'text' as const, text: line.text }];
    const hasTokens = segments.some((segment) => segment.kind === 'token');
    const hasKanjiReading = segments.some(
      (segment) => segment.kind === 'token' && shouldShowTokenFurigana(segment.token, true)
    );
    const hasTokenRomaji = segments.some(
      (segment) => segment.kind === 'token' && Boolean(segment.token.romaji?.trim())
    );

    return {
      lineId: line.lineId,
      time: line.time,
      rawText: line.text,
      language,
      active: currentLineId === line.lineId,
      hasTokens,
      hasKanjiReading,
      hasTokenRomaji,
      romajiText: matched?.romajiText,
      translationText: matched?.translationText,
      segments
    };
  });
}

/**
 * 计算左栏分词实际生效视图与右栏原文显隐状态：
 * - 只要右栏处于「段落解析」且分析就绪、左栏停在「分词」且用户请求 `'paragraph'`，左栏即维持段落分词；
 * - 仅当右栏同时处于段落「详情」视图时隐藏右栏原文（返回段落列表时左栏维持段落分词，右栏显示列表）；
 * - 切到「播放队列」时临时恢复右栏原文，但保留调用方的 `requestedView` 记忆以便切回「分词」时无缝恢复。
 */
export function resolveEffectiveTokenizationView(options: {
  requestedView: TokenizationViewMode;
  isGrammarReady: boolean;
  isGrammarDetailView: boolean;
  leftTab: NowPlayingLeftTab;
}): {
  effectiveView: TokenizationViewMode;
  hideGrammarSource: boolean;
} {
  if (!options.isGrammarReady || options.leftTab !== 'tokenization' || options.requestedView !== 'paragraph') {
    return {
      effectiveView: 'line',
      hideGrammarSource: false
    };
  }
  return {
    effectiveView: 'paragraph',
    hideGrammarSource: options.isGrammarDetailView
  };
}

export const PARAGRAPH_SIDE_TRANSLATION_MIN_WIDTH = 190;
export const PARAGRAPH_SIDE_TRANSLATION_GAP = 20;

export interface ParagraphSideTranslationLayout {
  useSideTranslation: boolean;
  tokenColumnWidth: number;
}

/**
 * 整段统一翻译布局判定：
 * 只有当当前段落的**每一行**右侧都能留出足够宽度容纳翻译时，整段才统一将翻译置于右侧并列对齐；
 * 只要任意一行放不下，整段所有行统一退回词流下方展示。
 */
export function resolveParagraphSideTranslationLayout(options: {
  availableWidth: number;
  lineNaturalWidths: readonly number[];
  minTranslationWidth?: number;
  gap?: number;
}): ParagraphSideTranslationLayout {
  const minTranslationWidth = options.minTranslationWidth ?? PARAGRAPH_SIDE_TRANSLATION_MIN_WIDTH;
  const gap = options.gap ?? PARAGRAPH_SIDE_TRANSLATION_GAP;

  if (options.availableWidth <= 0 || options.lineNaturalWidths.length === 0) {
    return { useSideTranslation: false, tokenColumnWidth: 0 };
  }

  const maxLineWidth = Math.max(...options.lineNaturalWidths);
  if (maxLineWidth <= 0) {
    return { useSideTranslation: false, tokenColumnWidth: 0 };
  }

  const fitsAll = maxLineWidth + gap + minTranslationWidth <= options.availableWidth;
  return {
    useSideTranslation: fitsAll,
    tokenColumnWidth: fitsAll ? Math.ceil(maxLineWidth) : 0
  };
}
