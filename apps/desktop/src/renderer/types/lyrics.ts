/**
 * 歌词的展示侧类型。
 *
 * 与 `media.ts` 的区别：`media.ts` 是与主进程 `/api/*` 同构的**载荷**类型；本文件是与任何
 * 应答形状无关的**派生**展示类型 —— 它由载荷经 `utils/lyricLines.ts` 的构造逻辑得到。
 * 未来统一 transcript / lyrics / subtitle 区域时，字幕行会复用同一结构（ADR-0023）。
 */

/**
 * 展示用歌词行：同一时间戳的多条原始行已被合并为一行。
 *
 * 存储层的 `SongLine` 允许同一时间戳存在多条（原文 + 译文）；展示层把它们折成一行，
 * 译文另存于 `translationText`。行数因此少于原始行数，`time` 是这一行的唯一标识。
 */
export interface DisplayLyricLine {
  time: number;
  rawText: string;
  rubyText?: string;
  romajiText?: string;
  translationText?: string;
}
