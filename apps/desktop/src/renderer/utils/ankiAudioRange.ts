import type { AnkiLyricLine } from '@shared/types/anki.js';
import type { DisplayLyricLine } from '../types/lyrics.js';
import { FALLBACK_LINE_DURATION_SEC, findDisplayLineIndex, getDisplayLineEndTime } from './lyricLines.js';

export interface AnkiAudioRange {
  startSec: number;
  endSec: number;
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

  const lastIndex = findDisplayLineIndex(displayLines, last.time);
  const endFromDisplay = lastIndex >= 0 ? getDisplayLineEndTime(displayLines, lastIndex) : null;

  return {
    startSec: first.time,
    endSec: endFromDisplay ?? last.time + FALLBACK_LINE_DURATION_SEC
  };
}
