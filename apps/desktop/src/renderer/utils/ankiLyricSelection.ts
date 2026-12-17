/**
 * Anki 选行规则：命中行始终选中，所有选中行必须组成包含命中行的连续区间。
 */

interface SelectionLine {
  time: number;
}

function hitLineIndex(lines: readonly SelectionLine[], hitTime: number): number {
  return lines.findIndex((line) => line.time === hitTime);
}

function buildContiguousSelection(lines: readonly SelectionLine[], startIndex: number, endIndex: number): Set<number> {
  const times = new Set<number>();
  for (let index = startIndex; index <= endIndex; index += 1) {
    times.add(lines[index].time);
  }
  return times;
}

/** 初始/重置选择：只保留命中行。 */
export function selectHitLineOnly(lines: readonly SelectionLine[], hitTime: number): Set<number> {
  const index = hitLineIndex(lines, hitTime);
  return index >= 0 ? new Set([lines[index].time]) : new Set();
}

/** 判断当前选择是否为一个包含命中行的连续区间。 */
export function isContiguousHitSelection(
  lines: readonly SelectionLine[],
  selectedTimes: ReadonlySet<number>,
  hitTime: number
): boolean {
  const hitIndex = hitLineIndex(lines, hitTime);
  if (hitIndex < 0) {
    return false;
  }
  const selectedIndices: number[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (selectedTimes.has(lines[index].time)) {
      selectedIndices.push(index);
    }
  }
  if (!selectedIndices.includes(hitIndex)) {
    return false;
  }
  const first = selectedIndices[0];
  const last = selectedIndices[selectedIndices.length - 1];
  return last - first + 1 === selectedIndices.length;
}

/**
 * 点击某行后的选择结果：始终包含命中行，且不产生空洞。
 *
 * - 点击命中行：不改变选择（UI 同时禁用其复选框）。
 * - 点击命中行左侧：未选中则扩展到该行，已选中则收缩到该行内侧。
 * - 点击命中行右侧：未选中则扩展到该行，已选中则收缩到该行内侧。
 */
export function toggleContiguousSelection(
  lines: readonly SelectionLine[],
  selectedTimes: ReadonlySet<number>,
  hitTime: number,
  targetTime: number
): Set<number> | null {
  const hitIndex = hitLineIndex(lines, hitTime);
  const targetIndex = lines.findIndex((line) => line.time === targetTime);
  if (hitIndex < 0 || targetIndex < 0) {
    return null;
  }

  // 先把任何异常输入收敛为包含命中行的连续区间，避免状态漂移留下空洞。
  let start = hitIndex;
  let end = hitIndex;
  for (let index = 0; index < lines.length; index += 1) {
    if (selectedTimes.has(lines[index].time)) {
      start = Math.min(start, index);
      end = Math.max(end, index);
    }
  }

  if (targetIndex === hitIndex) {
    return buildContiguousSelection(lines, start, end);
  }

  if (targetIndex < hitIndex) {
    start = targetIndex >= start ? targetIndex + 1 : targetIndex;
  } else {
    end = targetIndex <= end ? targetIndex - 1 : targetIndex;
  }
  return buildContiguousSelection(lines, start, end);
}
