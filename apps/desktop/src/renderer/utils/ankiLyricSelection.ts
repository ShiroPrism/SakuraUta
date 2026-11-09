/**
 * 快速范围选择：命中行前后各 N 行（含命中行）的时间集合。
 *
 * 每次调用都从空集合开始 —— 点 ±3 再点 ±1 必须**替换**为 3 行，不能在旧选择上叠加。
 * 命中行不在列表中返回 null（调用方保持原选择）。
 */
export function selectRangeTimes(
  lines: readonly { time: number }[],
  hitTime: number,
  range: number
): Set<number> | null {
  const hitIndex = lines.findIndex((line) => line.time === hitTime);
  if (hitIndex === -1) {
    return null;
  }

  const times = new Set<number>();
  const start = Math.max(0, hitIndex - range);
  const end = Math.min(lines.length - 1, hitIndex + range);
  for (let i = start; i <= end; i++) {
    times.add(lines[i].time);
  }
  return times;
}
