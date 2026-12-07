/**
 * WebVTT (`.vtt`) 解析（ADR-0086）。
 *
 * 支持标准 WebVTT 特性：
 * - UTF-8 BOM 剥离、`WEBVTT` 文件头（含元数据）以及 `NOTE` / `STYLE` / `REGION` 块跳过；
 * - `MM:SS.mmm` 与 `HH:MM:SS.mmm`（容错接受 `,` 作为毫秒分隔符）与 cue setting 尾部参数；
 * - 剥离行内时间标签（`<00:01.234>`）与 WebVTT 样式/说话人标签（`<v>` / `<c>` / `<i>` / `<b>` / `<u>` / `<ruby>` / `<rt>` / `<lang>`），
 *   同时保留非标签尖括号文本（如 ASMR 中常见的 `<吐息>`）并解码常见 HTML 实体。
 */

import { cleanSubtitleText, stripBom } from './text.js';
import type { SubtitleLine } from './types.js';

const VTT_TIME_REGEX = /^(?:(\d+):)?(\d{2}):(\d{2})[.,](\d{1,3})$/;
const VTT_TIMING_REGEX = /^(.+?)-->(.+)$/;
const VTT_BLOCK_HEADER_REGEX = /^(?:WEBVTT|NOTE|STYLE|REGION)(?:[\s\t]|$)/i;
const VTT_INLINE_TAG_REGEX =
  /<\/?(?:v(?:\.[^>\s]+)?(?:\s+[^>]*)?|c(?:\.[^>\s]+)?|i|b|u|ruby|rt|lang(?:\s+[^>]*)?)\s*>|<\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3}>/gi;

export interface VttParseOutput {
  lines: SubtitleLine[];
  invalidCount: number;
}

/** 解析 `MM:SS.mmm` 或 `HH:MM:SS.mmm` → 秒；形状不符返回 null。 */
export function parseVttTime(value: string): number | null {
  const match = VTT_TIME_REGEX.exec(value.trim());
  if (!match) {
    return null;
  }
  const hours = match[1] ? Number(match[1]) : 0;
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const milliseconds = Number(match[4].padEnd(3, '0').slice(0, 3));
  return hours * 3600 + minutes * 60 + seconds + milliseconds / 1000;
}

function decodeVttEntities(text: string): string {
  return text
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&lrm;', '\u200E')
    .replaceAll('&rlm;', '\u200F')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

function cleanVttCueText(lines: readonly string[]): string {
  const stripped = lines.map((line) => decodeVttEntities(line.replace(VTT_INLINE_TAG_REGEX, ''))).join('\n');
  return cleanSubtitleText(stripped);
}

export function parseVtt(content: string): VttParseOutput {
  const lines: SubtitleLine[] = [];
  let invalidCount = 0;

  let startTime: number | null = null;
  let endTime: number | null = null;
  let textBuffer: string[] = [];
  let inSkipBlock = false;

  const flush = (): void => {
    if (startTime === null) {
      return;
    }
    const rawText = cleanVttCueText(textBuffer);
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
    const trimmed = rawLine.trim();

    if (inSkipBlock) {
      if (trimmed === '') {
        inSkipBlock = false;
        continue;
      }
      if (!VTT_TIMING_REGEX.test(trimmed)) {
        continue;
      }
      inSkipBlock = false;
    }

    const timingMatch = VTT_TIMING_REGEX.exec(trimmed);
    if (timingMatch) {
      flush();
      const nextStart = parseVttTime(timingMatch[1]);
      const endToken = timingMatch[2].trim().split(/\s+/)[0] ?? '';
      const nextEnd = parseVttTime(endToken);
      if (nextStart === null || nextEnd === null) {
        invalidCount += 1;
        continue;
      }
      startTime = nextStart;
      endTime = nextEnd;
      continue;
    }

    if (startTime === null) {
      if (VTT_BLOCK_HEADER_REGEX.test(trimmed)) {
        inSkipBlock = true;
      }
      continue;
    }

    if (trimmed === '') {
      flush();
      continue;
    }

    textBuffer.push(rawLine);
  }

  flush();

  return { lines, invalidCount };
}
