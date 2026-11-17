/**
 * 字幕文本清洗（C1 design.md §4 / ADR-0029 §5）。
 *
 * 顺序固定为：剥覆写块 → 换行归一 → 空白归一 → 逐行 trim。
 *
 * ⚠️ 本层**刻意不做** ADR-0017 的「歌词文字判定」：`♪`、`♡`、`ー`、`々` 等符号照原样保留，
 * 因为展示层要显示与屏幕一致的原文。哪些字符算歌词文字由 `isLyricToken`
 * （`@okashi/core`）在**分词口径**上处理 —— 两层职责不合并。
 */

/** ASS 覆写块 `{...}`（`\3c&H…&`、`\an1`、`\pos()`、`\clip()`、`\fn…`、`\fscx90` …）。 */
const OVERRIDE_BLOCK_REGEX = /\{[^}]*\}/g;

/** ASS 硬换行 `\N`（反斜杠 + 大写 N 字面量）。 */
const ASS_HARD_BREAK_REGEX = /\\N/g;

/** ASS 软换行 `\n`（反斜杠 + 小写 n 字面量）。 */
const ASS_SOFT_BREAK_REGEX = /\\n/g;

/** NBSP 与全角空格：字幕里常用来做视觉缩进，一律压成普通空格。 */
const EXOTIC_SPACE_REGEX = /[\u00A0\u3000]/g;

/** 连续空格压成一个（仅 ASCII 空格；制表符等不在字幕文本里出现）。 */
const REPEATED_SPACE_REGEX = / {2,}/g;

/** 剥掉 UTF-8 BOM（ASS 与 SRT 的真实文件都可能带）。 */
export function stripBom(content: string): string {
  return content.charCodeAt(0) === 0xfeff ? content.slice(1) : content;
}

/**
 * ASS 矢量绘图指令的形态：单字母命令 + 坐标（`m 20 30 l 810 30 810 160 20 160`）。
 * `{\p1}` 之后的**文本字段本身**就是坐标串，剥掉覆写块后只剩这些字母数字。
 */
const DRAWING_COMMAND_REGEX = /[mnlbspc]\s+-?\d+(?:\.\d+)?/gi;

/** 命中 ≥2 个「命令 + 数字」即判为绘图 —— 日语/中文台词里不可能出现两次这种形态。 */
const DRAWING_COMMAND_MIN_MATCHES = 2;

/**
 * 判定一段（已清洗的）文本是不是 ASS 绘图指令（ADR-0029 §2 的内容安全网）。
 *
 * 样式名不可靠：真实文件里绘图挂在 `Note` 下，但换个发布组可能挂在任意自定义样式上。
 * 所以除了样式黑名单，还要按**内容**兜底，避免坐标串变成可搜索的「词」。
 */
export function isAssDrawingCommand(text: string): boolean {
  const matches = text.match(DRAWING_COMMAND_REGEX);
  return matches !== null && matches.length >= DRAWING_COMMAND_MIN_MATCHES;
}

/**
 * 清洗一条字幕文本。返回空串表示这条行文本没有可展示内容（调用方记为 `excluded(empty)`）。
 */
export function cleanSubtitleText(rawText: string): string {
  const withoutOverrides = rawText.replace(OVERRIDE_BLOCK_REGEX, '');
  const withUnifiedBreaks = withoutOverrides
    .replace(ASS_HARD_BREAK_REGEX, '\n')
    .replace(ASS_SOFT_BREAK_REGEX, '\n')
    .replace(/\r\n|\r/g, '\n');

  const lines = withUnifiedBreaks
    .split('\n')
    .map((line) => line.replace(EXOTIC_SPACE_REGEX, ' ').replace(REPEATED_SPACE_REGEX, ' ').trim());

  // 去首尾空行（行内换行保留；中间的空行也保留，不擅自合并语义）
  while (lines.length > 0 && lines[0] === '') {
    lines.shift();
  }
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }

  return lines.join('\n');
}

export interface AssTextSegment {
  /** 未清洗的原始段落（保留覆写块，供边界判断）。 */
  rawText: string;
  /** 已清洗、已 trim 的段落文本；空串表示只有覆写标签或空白。 */
  text: string;
  /** 该段是否以字体覆写 `\fn...` 开头或包含字体覆写。 */
  hasFontOverride: boolean;
}

const ASS_FONT_OVERRIDE_REGEX = /\{[^}]*\\fn[^}]*\}/i;

/**
 * 按 ASS 硬换行 `\N` / 软换行 `\n` 切段。段落保留原始覆写块，
 * 供「同一事件内日文/中文」判断；真正展示文本仍走 `cleanSubtitleText`。
 */
export function splitAssTextSegments(rawText: string): AssTextSegment[] {
  return rawText.split(/\\N|\\n/).map((segment) => ({
    rawText: segment,
    text: cleanSubtitleText(segment),
    hasFontOverride: ASS_FONT_OVERRIDE_REGEX.test(segment)
  }));
}
