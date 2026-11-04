import type { RawMatchRange } from '@okashi/core';

export interface HighlightSegment {
  text: string;
  matched: boolean;
}

/**
 * 把原文命中范围切成可渲染片段。范围来自主进程的 JS UTF-16 偏移；
 * 越界 / 重叠 / 空范围一律过滤，避免 renderer 因脏数据抛错。
 */
export function buildHighlightSegments(
  text: string,
  matches: readonly RawMatchRange[] | undefined
): HighlightSegment[] {
  if (!text) {
    return [];
  }

  const valid = (matches ?? [])
    .filter(
      (match) =>
        Number.isInteger(match.start) &&
        Number.isInteger(match.end) &&
        match.start >= 0 &&
        match.end > match.start &&
        match.start < text.length
    )
    .map((match) => ({ start: match.start, end: Math.min(text.length, match.end) }))
    .sort((left, right) => left.start - right.start);

  const segments: HighlightSegment[] = [];
  let cursor = 0;
  for (const match of valid) {
    if (match.start < cursor) {
      continue;
    }
    if (match.start > cursor) {
      segments.push({ text: text.slice(cursor, match.start), matched: false });
    }
    segments.push({ text: text.slice(match.start, match.end), matched: true });
    cursor = match.end;
  }
  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), matched: false });
  }

  return segments.length > 0 ? segments : [{ text, matched: false }];
}
