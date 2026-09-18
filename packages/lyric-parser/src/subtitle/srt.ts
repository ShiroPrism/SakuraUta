/**
 * SRT 解析（C1 design.md §2 / ADR-0029）。
 *
 * 真实文件（`resource/[NanakoRaws] … 01v2 (1080p).srt`）的三个要点：
 * ① 以 UTF-8 **BOM** 开头（首行是 `\uFEFF1`）→ 必须剥掉；
 * ② `HH:MM:SS,mmm`（逗号是毫秒分隔符）；
 * ③ cue 文本**可以多行** → 合并为一条含 `\n` 的行文本（保持「一个时间戳一条文本」模型）。
 * SRT 无样式、无语言标签 → 全部 cue 是 `text`（单语文件没有译文轨）。
 */

import { cleanSubtitleText, stripBom } from './text.js';
import type { SubtitleLine } from './types.js';

/** SRT 时间戳 `HH:MM:SS,mmm`（容错接受 `.` 作毫秒分隔符）。 */
const SRT_TIME_REGEX = /^(\d{1,2}):(\d{2}):(\d{2})[.,](\d{1,3})$/;

/** cue 时间行：`HH:MM:SS,mmm --> HH:MM:SS,mmm`（两侧可能有非时间内容，交给解析失败兜底）。 */
const SRT_TIMING_REGEX = /^(.+?)-->(.+)$/;

export interface SrtParseOutput {
  lines: SubtitleLine[];
  invalidCount: number;
}

/** 解析 `HH:MM:SS,mmm` → 秒；形状不符返回 null。 */
export function parseSrtTime(value: string): number | null {
  const match = SRT_TIME_REGEX.exec(value.trim());
  if (!match) {
    return null;
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const milliseconds = Number(match[4].padEnd(3, '0').slice(0, 3));
  return hours * 3600 + minutes * 60 + seconds + milliseconds / 1000;
}

export function parseSrt(content: string): SrtParseOutput {
  const lines: SubtitleLine[] = [];
  let invalidCount = 0;

  let startTime: number | null = null;
  let endTime: number | null = null;
  let textBuffer: string[] = [];

  const flush = (): void => {
    if (startTime === null) {
      return;
    }
    const rawText = cleanSubtitleText(textBuffer.join('\n'));
    if (rawText) {
      lines.push({ time: startTime, endTime, rawText, role: 'text' });
    } else {
      lines.push({ time: startTime, endTime, rawText: '', role: 'excluded', excludedReason: 'empty' });
    }
    startTime = null;
    endTime = null;
    textBuffer = [];
  };

  for (const rawLine of stripBom(content).split(/\r\n|\n|\r/)) {
    const timingMatch = SRT_TIMING_REGEX.exec(rawLine.trim());
    if (timingMatch) {
      // 上一 cue 若没被空行收尾（畸形文件）也在此收尾，不让它吞掉下一条
      flush();
      const nextStart = parseSrtTime(timingMatch[1]);
      const nextEnd = parseSrtTime(timingMatch[2]);
      if (nextStart === null || nextEnd === null) {
        invalidCount += 1;
        continue;
      }
      startTime = nextStart;
      endTime = nextEnd;
      continue;
    }

    // cue 之外的散行（序号行、文件头）只在没有活动 cue 时才被跳过
    if (startTime === null) {
      continue;
    }

    if (rawLine.trim() === '') {
      flush();
      continue;
    }

    textBuffer.push(rawLine);
  }

  flush();

  return { lines, invalidCount };
}
