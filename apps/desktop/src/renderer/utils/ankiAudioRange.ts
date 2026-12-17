import type { AnkiLyricLine } from '@shared/types/anki.js';
import type { DisplayLyricLine } from '../types/lyrics.js';
import { FALLBACK_LINE_DURATION_SEC, findDisplayLineIndex, getDisplayLineEndTime } from './lyricLines.js';

export interface AnkiAudioRange {
  startSec: number;
  endSec: number;
}

function getLineEndSec(line: AnkiLyricLine, displayLines: DisplayLyricLine[]): number {
  const index = findDisplayLineIndex(displayLines, line.time);
  const endFromDisplay = index >= 0 ? getDisplayLineEndTime(displayLines, index) : null;
  return endFromDisplay ?? line.time + FALLBACK_LINE_DURATION_SEC;
}

/**
 * 制卡音频区间与影子跟读同口径：
 * 起点 = 第一条选中行的时间；终点 = 最后一条选中行在展示行里的结束时间。
 *
 * 结束点的唯一实现仍是 `getDisplayLineEndTime`（自带 end > 下一行 − 0.2s > null），
 * 末行无自带 end 时与影子跟读一样用 `FALLBACK_LINE_DURATION_SEC` 兜底。
 * 切片侧不得再额外加前 / 后 padding，否则卡片音频会与试听片段不一致。
 */
export function getAnkiAudioRange(
  selectedLines: AnkiLyricLine[],
  displayLines: DisplayLyricLine[]
): AnkiAudioRange | null {
  if (selectedLines.length === 0) {
    return null;
  }

  const sorted = [...selectedLines].sort((a, b) => a.time - b.time);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];

  return {
    startSec: first.time,
    endSec: getLineEndSec(last, displayLines)
  };
}

/**
 * 视频截图取匹配命中行的中点（起始时间与结束时间的中值）。
 * 弹窗已锁定命中行；非弹窗调用缺少命中行时防御性回退到最早一条保留选中行，
 * 时间比较沿用展示行的同一容差。
 */
export function getAnkiVideoStillTimeSec(
  selectedLines: AnkiLyricLine[],
  displayLines: DisplayLyricLine[],
  hitTime: number
): number | null {
  if (selectedLines.length === 0) {
    return null;
  }

  const hitIndex = findDisplayLineIndex(selectedLines, hitTime);
  const line = hitIndex >= 0 ? selectedLines[hitIndex] : [...selectedLines].sort((a, b) => a.time - b.time)[0];
  return (line.time + getLineEndSec(line, displayLines)) / 2;
}
