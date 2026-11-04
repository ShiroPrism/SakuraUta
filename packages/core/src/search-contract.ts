/**
 * 搜索跨进程契约（ADR-0054）。
 *
 * 原文搜索的命中范围由主进程计算，renderer 直接按 UTF-16 code unit 切片。
 * 不用 SQLite `instr()` 的位置作偏移：它按 Unicode 码点计数，astral 字符下与 JS 不一致。
 */
export interface RawMatchRange {
  /** JS 字符串（UTF-16 code unit）中的起始下标，含。 */
  start: number;
  /** JS 字符串中的结束下标，不含。 */
  end: number;
}
