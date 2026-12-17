import { findTokenTargetRanges } from '@okashi/core';
import type { AnkiToken } from '@shared/types/anki.js';
import { buildHighlightSegments, buildTokenHighlightSegments, type HighlightSegment } from './searchHighlight.js';

/**
 * 弹窗命中行的目标词高亮：优先用 `@okashi/core` 的连续 token 匹配（词典形覆盖活用形与
 * 多 token 目标）；token 没有定位到命中时，再按 `pronunciationSource.surface`、`baseForm`
 * 的精确子串兜底。所有片段都从原文切片，不拼造文本。
 */

function locateTokensInRawText(
  rawText: string,
  tokens: readonly AnkiToken[]
): Array<{ surface: string; base: string }> {
  const located: Array<{ surface: string; base: string }> = [];
  let cursor = 0;
  for (const token of tokens) {
    const surface = token?.surface ?? '';
    if (!surface) {
      continue;
    }
    const start = rawText.indexOf(surface, cursor);
    if (start < 0) {
      continue;
    }
    located.push({ surface, base: token.base || surface });
    cursor = start + surface.length;
  }
  return located;
}

function findTokenMatchedHighlights(
  rawText: string,
  tokens: readonly AnkiToken[] | undefined,
  targetBaseForm: string
): Array<{ surface: string; matched: boolean }> | null {
  if (!tokens || tokens.length === 0 || !targetBaseForm) {
    return null;
  }
  const located = locateTokensInRawText(rawText, tokens);
  if (located.length === 0) {
    return null;
  }
  const ranges = findTokenTargetRanges(located, targetBaseForm);
  if (ranges.length === 0) {
    return null;
  }
  const matched = new Array<boolean>(located.length).fill(false);
  for (const range of ranges) {
    for (let index = range.from; index <= range.to; index += 1) {
      matched[index] = true;
    }
  }
  return located.map((token, index) => ({ surface: token.surface, matched: matched[index] }));
}

function findSubstringRanges(rawText: string, needle: string): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  let cursor = 0;
  while (cursor <= rawText.length - needle.length) {
    const start = rawText.indexOf(needle, cursor);
    if (start < 0) {
      break;
    }
    ranges.push({ start, end: start + needle.length });
    cursor = start + needle.length;
  }
  return ranges;
}

export function buildAnkiHitHighlightSegments(
  rawText: string,
  tokens: readonly AnkiToken[] | undefined,
  baseForm: string,
  pronunciationSurface?: string
): HighlightSegment[] {
  const text = rawText ?? '';
  if (!text) {
    return [];
  }

  const tokenHighlights = findTokenMatchedHighlights(text, tokens, (baseForm ?? '').trim());
  if (tokenHighlights) {
    const segments = buildTokenHighlightSegments(text, tokenHighlights);
    if (segments.some((segment) => segment.matched)) {
      return segments;
    }
  }

  for (const candidate of [pronunciationSurface, baseForm]) {
    const needle = (candidate ?? '').trim();
    if (!needle) {
      continue;
    }
    const ranges = findSubstringRanges(text, needle);
    if (ranges.length > 0) {
      return buildHighlightSegments(text, ranges);
    }
  }

  return buildHighlightSegments(text, []);
}
