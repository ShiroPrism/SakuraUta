/**
 * 字幕解析入口（父任务 design.md §4.2 的冻结契约）。
 *
 * 纯函数：`content + format → result`，不碰文件系统、不依赖 Electron，能在 Node 下单测。
 * 与 LRC 同包（`@okashi/lyric-parser`）是刻意的落位选择（C1 design.md §1 / ADR-0029 后果 1）。
 */

import path from 'node:path';
import { parseAss } from './ass.js';
import { parseSrt } from './srt.js';
import type { SubtitleFormat, SubtitleLine, SubtitleLineRole, SubtitleParseResult } from './types.js';

export type { SubtitleFormat, SubtitleLine, SubtitleLineRole, SubtitleParseResult } from './types.js';

/** 由文件名后缀探测字幕格式；不是字幕文件返回 null。 */
export function detectSubtitleFormat(filePath: string): SubtitleFormat | null {
  const extension = path.extname(filePath).toLowerCase();
  if (extension === '.ass') {
    return 'ass';
  }
  if (extension === '.srt') {
    return 'srt';
  }
  return null;
}

/**
 * 同时间戳的**正文轨**合并（ADR-0029 §7）。
 *
 * 字幕里存在同一 `Start` 的两条正文轨（同时说话 / 双人字幕）。下游 indexer 的
 * 「一个时间戳一条文本」模型（`buildRecordsFromTokens` 的 `time.toFixed(3)` 去重）
 * 会把第二行**整条丢弃**，那段文本就永远搜不到。
 *
 * 合并规则（与冻结的「一个时间戳一条文本」模型自洽，不另加行模型）：
 * - 只合并 `role='text'` 之间，**不与 `translation` 混**；
 * - `rawText` 用 `\n` 连接（保留各自文本，两段都还在）；
 * - `endTime` 取最大值；`time` 不变。
 *
 * 合并后下游的 `duplicateTimestampLineCount` 不再触发。被排除的行与译文轨原样透传。
 */
function mergeSameTimestampTextLines(lines: SubtitleLine[]): SubtitleLine[] {
  const mergedByTimestamp = new Map<string, SubtitleLine>();
  const merged: SubtitleLine[] = [];

  for (const line of lines) {
    if (line.role !== 'text') {
      merged.push(line);
      continue;
    }

    const key = line.time.toFixed(3);
    const existing = mergedByTimestamp.get(key);
    if (!existing) {
      const copy: SubtitleLine = { ...line };
      mergedByTimestamp.set(key, copy);
      merged.push(copy);
      continue;
    }

    existing.rawText = `${existing.rawText}\n${line.rawText}`;
    if (line.endTime !== null) {
      existing.endTime = existing.endTime === null ? line.endTime : Math.max(existing.endTime, line.endTime);
    }
  }

  return merged;
}

/**
 * 解析字幕内容。
 *
 * 产出三层：`lines`（含被排除行，供诊断；同时间戳正文轨已合并）、`counts`（口径统计）、
 * `timedCandidates`（只含 `text` / `translation`，供展示层复用既有「同时间戳分组 + 挑主行」）。
 */
export function parseSubtitle(content: string, format: SubtitleFormat): SubtitleParseResult {
  const parsed = format === 'ass' ? parseAss(content) : parseSrt(content);
  const lines = mergeSameTimestampTextLines(parsed.lines);

  const counts = { text: 0, translation: 0, excluded: 0, invalid: parsed.invalidCount };
  const timedCandidates: Array<{ time: number; rawText: string; order: number; role: SubtitleLineRole }> = [];
  let order = 0;

  for (const line of lines) {
    if (line.role === 'excluded') {
      counts.excluded += 1;
      continue;
    }
    counts[line.role] += 1;
    order += 1;
    timedCandidates.push({ time: line.time, rawText: line.rawText, order, role: line.role });
  }

  // 展示层按“同时间戳第 1 条正文”消费（ADR-0029/0033 2026-10-24 硬性口径）。
  // 字幕文件里若译文轨先于正文轨出现，这里只把候选顺序收敛为 text → translation；
  // `lines` 的诊断顺序保持原文件顺序不变。
  timedCandidates.sort((left, right) => {
    if (left.time !== right.time) {
      return left.time - right.time;
    }
    const roleRank = (role: SubtitleLineRole): number => (role === 'text' ? 0 : 1);
    return roleRank(left.role) - roleRank(right.role) || left.order - right.order;
  });

  // `order` 必须同步为展示顺序：下游 `buildLyricsEntries` 按它挑同组第 1 条作正文，
  // 只改数组顺序会让下游按原文件顺序重排，译文又被翻回主行位（真实 .chs.ass 的
  // CN 轨整体排在 JP 轨之前）。
  timedCandidates.forEach((candidate, index) => {
    candidate.order = index;
  });

  return {
    format,
    lines,
    counts,
    timedCandidates
  };
}
