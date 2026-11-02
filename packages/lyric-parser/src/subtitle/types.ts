/**
 * 字幕解析的共享类型（父任务 design.md §4.2 冻结的形状，本包只实现不改）。
 *
 * 时间统一为**秒（浮点）**：ASS `H:MM:SS.cc` 是厘秒、SRT `HH:MM:SS,mmm` 是毫秒，
 * 都在解析层换算完，包外不需要知道原格式。
 */

export type SubtitleFormat = 'ass' | 'srt';

export type SubtitleLineRole = 'text' | 'translation' | 'excluded';

export interface SubtitleLine {
  /** 起始时间，秒（浮点）。 */
  time: number;
  /** 结束时间，秒（浮点）；只活在解析产物里（不入 `song_lyrics`、不进 `LyricLine`）。 */
  endTime: number | null;
  /** 已剥覆写标签、行内换行保留为 `\n`、已 trim 的文本。 */
  rawText: string;
  role: SubtitleLineRole;
  /** ASS 才有，供诊断。 */
  styleName?: string;
  excludedReason?: 'comment' | 'style' | 'empty' | 'drawing';
}

export interface SubtitleParseResult {
  format: SubtitleFormat;
  /**
   * 含被排除行（供诊断）。⚠️ 同时间戳的多条 `text` 行已按 ADR-0029 §7 合并成一条，
   * 因此本数组长度 ≠ 文件里的 Dialogue 行数；行数口径请用 `counts`。
   */
  lines: SubtitleLine[];
  counts: { text: number; translation: number; excluded: number; invalid: number };
  /**
   * 字幕 → 与 LRC 同形的归一化候选，供展示层复用既有「同时间戳分组 + 挑主行」逻辑。
   * 只含 `text` / `translation` 两种角色（被排除的行不能混进分组，否则署名卡会被当译文）。
   * `order` 是**展示顺序**（同时间戳 `text` 排在 `translation` 前），不是原文件行序。
   */
  timedCandidates: Array<{ time: number; rawText: string; order: number; role: SubtitleLineRole }>;
}
