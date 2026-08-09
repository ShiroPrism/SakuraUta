import type { LyricLine } from '@okashi/core';

const LRC_LINE_REGEX = /^\[(\d{2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)$/;

export function parseLrcLine(line: string, songId: string): LyricLine | null {
  const match = line.match(LRC_LINE_REGEX);
  if (!match) {
    return null;
  }

  const minutes = Number(match[1]);
  const seconds = Number(match[2]);
  const fraction = match[3] ?? '0';
  const rawText = match[4] ?? '';

  const milli = Number(fraction.padEnd(3, '0').slice(0, 3));
  const time = minutes * 60 + seconds + milli / 1000;

  return {
    songId,
    time,
    rawText
  };
}

export function parseLrc(content: string, songId: string): LyricLine[] {
  return parseLrcWithStats(content, songId).lines;
}

export interface ParsedLrcResult {
  lines: LyricLine[];
  invalidLineCount: number;
}

export function parseLrcWithStats(content: string, songId: string): ParsedLrcResult {
  let invalidLineCount = 0;
  const lines: LyricLine[] = [];

  for (const line of content.split(/\r\n|\n|\r/)) {
    const parsed = parseLrcLine(line, songId);
    if (parsed) {
      lines.push(parsed);
      continue;
    }

    if (line.trim().length > 0) {
      invalidLineCount += 1;
    }
  }

  return {
    lines,
    invalidLineCount
  };
}
