import type { LyricLine } from '@okashi/core';

/**
 * LRC 解析（0.29.0 起本文件是纯搬迁：原 `src/index.ts` 的实现一字未改，
 * 只为给 `src/subtitle/` 腾出同一包的第二个方言入口，见 C1 design §1）。
 *
 * `src/index.ts` 继续再导出本文件的全部导出名与签名 —— 包外调用方零改动。
 */

const LRC_LINE_REGEX = /^\[(\d{2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)$/;

/**
 * 署名行（Credit Line）模式（ADR-0017）。
 *
 * 词曲谱写者署名常被歌词站导出成**带时间戳的普通行**（如 `[00:02.58]词：川上洋平`），
 * 它们不是歌词句：既不参与词频统计，也不该在播放界面当歌词显示，故在解析层整行排除。
 * 模式仅匹配「行首标签 + 冒号/空格」这一窄形态，实测真实库 77,311 行命中 2,880 行、
 * 覆盖 1,231 首歌，无一首歌因此变成空歌词。
 */
const CREDIT_LINE_PATTERNS: readonly RegExp[] = [
  // 中日文标签：词/曲/编曲/制作/演唱 等
  /^\s*(?:词|詞|作词|作詞|作曲|曲|编曲|編曲|編词|編詞|混音|录音|錄音|制作人|製作人|歌|唄|演唱|歌手)\s*[:：]/,
  // 英文标签，允许 `Lyrics by：` 形态
  /^\s*(?:Lyrics?|Music|Arrangement|Arrange|Composed|Composer|Produced|Producer|Singer|Vocal|Vo\.?)\s*(?:by\s*)?[:：]/i,
  // 英文标签 + by 但无冒号（`Lyrics by 菅野祐悟`）
  /^\s*(?:Lyrics?|Music|Arrangement|Composed|Produced)\s+by\s+\S/i
];

/** 行文本是否为署名行（词曲编曲等staff信息，不是歌词句）。 */
export function isCreditLine(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) {
    return false;
  }
  return CREDIT_LINE_PATTERNS.some((pattern) => pattern.test(trimmed));
}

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
  /** 歌词句（署名行与元数据标签已被排除） */
  lines: LyricLine[];
  invalidLineCount: number;
  /** 被排除的署名行数（ADR-0017） */
  creditLineCount: number;
}

export function parseLrcWithStats(content: string, songId: string): ParsedLrcResult {
  let invalidLineCount = 0;
  let creditLineCount = 0;
  const lines: LyricLine[] = [];

  for (const line of content.split(/\r\n|\n|\r/)) {
    const parsed = parseLrcLine(line, songId);
    if (!parsed) {
      if (line.trim().length > 0) {
        invalidLineCount += 1;
      }
      continue;
    }

    // 署名行带时间戳但内容是词曲编曲信息，不是歌词句（ADR-0017）
    if (isCreditLine(parsed.rawText)) {
      creditLineCount += 1;
      continue;
    }

    lines.push(parsed);
  }

  return {
    lines,
    invalidLineCount,
    creditLineCount
  };
}
