/**
 * 韩语 ko-dic 形态还原与派生谓词合并层（ADR-0082）。
 *
 * ko-dic 按设计不提供独立的 `lemma` 字段，但 `details[4..7]` 携带：
 *   - `[0] part_of_speech_tag`（如 `VV+EP`、`XSV+EC`、`NNG`、`NP+JKO`）
 *   - `[4] type`（`Inflect` / `Compound` / `Preanalysis` / `*`）
 *   - `[5] first_part_of_speech`
 *   - `[6] last_part_of_speech`
 *   - `[7] expression`（如 `숨기/VV/*+어/EC/*+오/VX/*+았/EP/*`、`하/XSV/*+았/EP/*+어요/EC/*`）
 *
 * 本模块做三件确定性还原：
 *   1. `VV / VA / VX`（含 `Inflect` 与 `VV/VA+ETN` 名词化形）从 `expression` 提词干补 `~다`；
 *   2. 人称代词缩略形（`NP+...` 的 `Inflect`，如 `널 → 너`）还原代词原型；
 *   3. 无空白紧邻的 `NNG/XR + XSV/XSA` 合并为单 token 并还原为 `~하다 / ~되다` 等原型，
 *      不强吞后续独立词尾（`EF / EC / ETM` 等）。
 *
 * 同时隐藏 `ko-dic` 与原文重复的韩文 `reading`（设为 `undefined`）。
 */

import type { Token } from './index.js';

export interface KoreanRawToken {
  surface: string;
  byteStart?: number;
  byteEnd?: number;
  details: readonly string[];
}

const KO_DIC_INDEX = {
  tag: 0,
  type: 4,
  firstPos: 5,
  lastPos: 6,
  expression: 7
} as const;

const HANGUL_PATTERN = /[\uAC00-\uD7AF]/u;
const PREDICATE_POS_SET = new Set(['VV', 'VA', 'VX']);
const MERGE_STEM_POS_SET = new Set(['NNG', 'XR']);
const MERGE_SUFFIX_POS_SET = new Set(['XSV', 'XSA']);

function cleanField(value: string | null | undefined): string | undefined {
  if (!value || value === '*') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed !== '*' ? trimmed : undefined;
}

interface ExpressionSegment {
  surface: string;
  pos?: string;
}

function parseFirstExpressionSegment(expression: string | undefined): ExpressionSegment | null {
  if (!expression) {
    return null;
  }
  const firstPart = expression.split('+')[0]?.trim();
  if (!firstPart) {
    return null;
  }
  const [surface = '', pos] = firstPart.split('/');
  if (!surface || surface === '*') {
    return null;
  }
  return {
    surface,
    pos: pos && pos !== '*' ? pos : undefined
  };
}

function toDictionaryPredicateForm(stem: string): string {
  if (!HANGUL_PATTERN.test(stem)) {
    return stem;
  }
  return stem.endsWith('다') ? stem : `${stem}다`;
}

interface ParsedKoreanToken {
  token: Token;
  firstPos: string;
  lastPos: string;
  stemForMerge: string;
  byteStart?: number;
  byteEnd?: number;
  charStart: number;
  charEnd: number;
}

function parseSingleKoreanToken(raw: KoreanRawToken, charStart: number, charEnd: number): ParsedKoreanToken {
  const details = raw.details;
  const surface = raw.surface;
  if (details.length === 0) {
    return {
      token: { surface, base: surface, pos: 'unknown', lang: 'ko' },
      firstPos: 'unknown',
      lastPos: 'unknown',
      stemForMerge: surface,
      byteStart: raw.byteStart,
      byteEnd: raw.byteEnd,
      charStart,
      charEnd
    };
  }

  const tag = cleanField(details[KO_DIC_INDEX.tag]) ?? 'unknown';
  const type = cleanField(details[KO_DIC_INDEX.type]);
  const tagParts = tag
    .split('+')
    .map((part) => part.trim())
    .filter(Boolean);
  const firstPos = cleanField(details[KO_DIC_INDEX.firstPos]) ?? tagParts[0] ?? tag;
  const lastPos = cleanField(details[KO_DIC_INDEX.lastPos]) ?? tagParts.at(-1) ?? tag;
  const expression = cleanField(details[KO_DIC_INDEX.expression]);
  const firstExpr = parseFirstExpressionSegment(expression);
  const stem = firstExpr?.surface ?? surface;

  let base = surface;
  if (PREDICATE_POS_SET.has(firstPos)) {
    base = toDictionaryPredicateForm(stem);
  } else if (firstPos === 'NP' && type === 'Inflect' && firstExpr) {
    base = firstExpr.surface;
  }

  return {
    token: {
      surface,
      base,
      pos: tag,
      lang: 'ko'
    },
    firstPos,
    lastPos,
    stemForMerge: stem,
    byteStart: raw.byteStart,
    byteEnd: raw.byteEnd,
    charStart,
    charEnd
  };
}

function hasZeroGap(prev: ParsedKoreanToken, next: ParsedKoreanToken): boolean {
  if (prev.byteEnd !== undefined && next.byteStart !== undefined) {
    return prev.byteEnd === next.byteStart;
  }
  return prev.charEnd >= 0 && next.charStart >= 0 && prev.charEnd === next.charStart;
}

/**
 * 对韩语 `ko-dic` 原始 token 列表执行原型还原与无空格紧邻派生谓词合并。
 */
export function processKoreanTokens(sourceText: string, rawTokens: readonly KoreanRawToken[]): Token[] {
  const parsed: ParsedKoreanToken[] = [];
  let cursor = 0;

  for (const raw of rawTokens) {
    if (!raw.surface || raw.surface.trim().length === 0) {
      continue;
    }
    const foundAt = sourceText.indexOf(raw.surface, cursor);
    const charStart = foundAt >= 0 ? foundAt : -1;
    const charEnd = foundAt >= 0 ? foundAt + raw.surface.length : -1;
    if (foundAt >= 0) {
      cursor = charEnd;
    }
    parsed.push(parseSingleKoreanToken(raw, charStart, charEnd));
  }

  const merged: Token[] = [];
  for (let i = 0; i < parsed.length; i += 1) {
    const current = parsed[i];
    const next = parsed[i + 1];

    if (
      next &&
      MERGE_STEM_POS_SET.has(current.lastPos) &&
      MERGE_SUFFIX_POS_SET.has(next.firstPos) &&
      hasZeroGap(current, next)
    ) {
      const mergedSurface = `${current.token.surface}${next.token.surface}`;
      const mergedBase = toDictionaryPredicateForm(`${current.token.surface}${next.stemForMerge}`);
      merged.push({
        surface: mergedSurface,
        base: mergedBase,
        pos: next.token.pos,
        lang: 'ko'
      });
      i += 1;
      continue;
    }

    merged.push(current.token);
  }

  return merged;
}
