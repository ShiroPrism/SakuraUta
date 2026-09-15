/**
 * 播放时间显示：秒 → `m:ss`。
 *
 * 非有限值（NaN/Infinity）与负数一律按 0 处理，播放器与时间轴两侧共用同一口径，
 * 避免出现 `NaN:NaN` 或 `-1:59` 这类中间态（切歌瞬间 duration 常为 0/NaN）。
 */
export const formatTime = (seconds: number): string => {
  const safeSeconds = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const mins = Math.floor(safeSeconds / 60);
  const secs = Math.floor(safeSeconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
};
