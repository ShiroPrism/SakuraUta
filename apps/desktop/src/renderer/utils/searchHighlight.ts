import type { RawMatchRange } from '@okashi/core';

export interface HighlightSegment {
  text: string;
  matched: boolean;
}

export interface TokenHighlightLike {
  surface: string;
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

/**
 * 词汇命中的原文高亮分段。
 *
 * 搜索结果必须展示原文（`rawText`）而不是把 token surface 拼起来：日语没有空格，
 * 拼接不会暴露问题；英语会变成 `Learnhowtoletyougo`。这里按 token 顺序在原文中
 * 定位 surface，保留 token 之间的空格、标点与原始大小写，只给命中 token 加标记。
 *
 * 找不到的 token 不推进游标、也不伪造文本；全部找不到时退化为整段原文。
 */
export function buildTokenHighlightSegments(
  rawText: string,
  tokens: readonly TokenHighlightLike[]
): HighlightSegment[] {
  if (!rawText) {
    return [];
  }
  if (tokens.length === 0) {
    return [{ text: rawText, matched: false }];
  }

  const segments: HighlightSegment[] = [];
  let cursor = 0;
  let foundAny = false;

  for (const token of tokens) {
    if (!token.surface) {
      continue;
    }
    const start = rawText.indexOf(token.surface, cursor);
    if (start < 0) {
      continue;
    }
    if (start > cursor) {
      segments.push({ text: rawText.slice(cursor, start), matched: false });
    }
    const end = start + token.surface.length;
    segments.push({ text: rawText.slice(start, end), matched: token.matched });
    cursor = end;
    foundAny = true;
  }

  if (!foundAny) {
    return [{ text: rawText, matched: false }];
  }
  if (cursor < rawText.length) {
    segments.push({ text: rawText.slice(cursor), matched: false });
  }

  const merged: HighlightSegment[] = [];
  for (const segment of segments) {
    const last = merged.at(-1);
    if (last && last.matched === segment.matched) {
      last.text += segment.text;
    } else {
      merged.push({ ...segment });
    }
  }
  return merged;
}
