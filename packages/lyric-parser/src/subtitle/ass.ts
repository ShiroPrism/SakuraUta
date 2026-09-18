/**
 * ASS 解析（C1 design.md §2 / ADR-0029）。
 *
 * 核心约束：**字段映射由 `[Events]` 段落的 `Format:` 行驱动，不得写死列序**。
 * 真实文件（`resource/[SweetSub&VCB-Studio] … chs.ass`）是 10 字段
 * `Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text`，
 * 但不同发布组的顺序可能不同（`[V4+ Styles]` 自己就是 23 字段的另一套顺序）。
 */

import { cleanSubtitleText, isAssDrawingCommand, stripBom } from './text.js';
import { resolveAssStyleRole } from './style-role.js';
import type { SubtitleLine } from './types.js';

/**
 * ASS 时间戳 `H:MM:SS.cc`：小时位 1 位起（允许更长），**小数是厘秒（2 位）**。
 * 真实文件的形态：`0:05:16.17` = 316.17 秒。
 */
const ASS_TIME_REGEX = /^(\d+):(\d{1,2}):(\d{1,2})\.(\d{1,2})$/;

/** 段落头 `[Events]` / `[Script Info]` / `[V4+ Styles]`。 */
const SECTION_HEADER_REGEX = /^\[([^\]]+)\]$/;

/** `Type: body` 行（`Dialogue:` / `Comment:` / `Format:` / `Style:` …）。 */
const FIELD_LINE_REGEX = /^([A-Za-z][A-Za-z0-9]*):(.*)$/;

/** 事件行类型：只取 `Dialogue`，`Comment` 一律排除。 */
const EVENT_TYPES = new Set(['dialogue', 'comment']);

export interface AssParseOutput {
  lines: SubtitleLine[];
  invalidCount: number;
}

/** 解析 `H:MM:SS.cc` → 秒；形状不符返回 null（调用方记 invalid）。 */
export function parseAssTime(value: string): number | null {
  const match = ASS_TIME_REGEX.exec(value.trim());
  if (!match) {
    return null;
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const centiseconds = Number(match[4].padEnd(2, '0').slice(0, 2));
  return hours * 3600 + minutes * 60 + seconds + centiseconds / 100;
}

/**
 * 按 `Format:` 索引表切分一条事件行。
 *
 * `Text` 是**最后一个**字段（ASS 规范如此），所以它吸收剩余部分 —— 文本里可能含逗号。
 * 这里用「字段总数 − Text 之后应有的字段数」来定位 Text 的结束位置，
 * 因此即使某个发布组把 Text 写在中间（罕见）也能正确切分。
 */
function splitEventFields(body: string, fieldIndex: Map<string, number>): Map<string, string> | null {
  const textIndex = fieldIndex.get('text');
  if (textIndex === undefined) {
    return null;
  }

  const parts = body.split(',');
  if (parts.length < fieldIndex.size) {
    return null;
  }

  const trailingCount = fieldIndex.size - 1 - textIndex;
  const textEnd = parts.length - trailingCount;
  if (textEnd <= textIndex) {
    return null;
  }

  const values = new Map<string, string>();
  for (const [name, index] of fieldIndex) {
    if (name === 'text') {
      continue;
    }
    values.set(name, (parts[index] ?? '').trim());
  }
  values.set('text', parts.slice(textIndex, textEnd).join(','));
  return values;
}

/**
 * 解析 ASS 内容。纯函数：只吃 `content` 字符串，不碰文件系统。
 *
 * 排除口径（ADR-0029 §1–§2）：`Comment`、非台词样式（`Sign`/`Ruby`/`Note`/`Title`… 见
 * `style-role.ts` 的词元黑名单）、`Name=Credit`、以及**按内容兜底**的矢量绘图坐标串
 * （`isAssDrawingCommand`，样式名不可靠）；角色口径（§3）：样式名含 `CN` → `translation`，
 * 其余 → `text`。
 */
export function parseAss(content: string): AssParseOutput {
  const lines: SubtitleLine[] = [];
  let invalidCount = 0;
  let inEventsSection = false;
  let sawEventsSection = false;
  /** `[Events]` 段的字段索引表；后出现的 `Format:` 为准。 */
  let fieldIndex: Map<string, number> | null = null;

  for (const rawLine of stripBom(content).split(/\r\n|\n|\r/)) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }

    const sectionMatch = SECTION_HEADER_REGEX.exec(line);
    if (sectionMatch) {
      inEventsSection = sectionMatch[1].trim().toLowerCase() === 'events';
      if (inEventsSection) {
        sawEventsSection = true;
      }
      continue;
    }

    if (!inEventsSection) {
      continue;
    }

    const fieldLineMatch = FIELD_LINE_REGEX.exec(line);
    if (!fieldLineMatch) {
      continue;
    }
    const fieldType = fieldLineMatch[1].toLowerCase();
    const body = fieldLineMatch[2].trimStart();

    if (fieldType === 'format') {
      const names = body.split(',').map((name) => name.trim().toLowerCase());
      const index = new Map<string, number>();
      names.forEach((name, position) => {
        if (name && !index.has(name)) {
          index.set(name, position);
        }
      });
      // 定位不到 Start / End / Text 就无法解析事件（不写死列序，故只能记 invalid）
      if (!index.has('start') || !index.has('end') || !index.has('text')) {
        invalidCount += 1;
        fieldIndex = null;
      } else {
        fieldIndex = index;
      }
      continue;
    }

    if (!EVENT_TYPES.has(fieldType)) {
      continue;
    }

    if (!fieldIndex) {
      invalidCount += 1;
      continue;
    }

    const values = splitEventFields(body, fieldIndex);
    if (!values) {
      invalidCount += 1;
      continue;
    }

    const startTime = parseAssTime(values.get('start') ?? '');
    const endTime = parseAssTime(values.get('end') ?? '');
    if (startTime === null || endTime === null) {
      invalidCount += 1;
      continue;
    }

    if (fieldType === 'comment') {
      // 真实文件里 Comment 全是制作声明与 ~Opening~ / ~Ending~ 章节标记，不是台词。
      lines.push({
        time: startTime,
        endTime,
        rawText: cleanSubtitleText(values.get('text') ?? ''),
        role: 'excluded',
        styleName: values.get('style') || undefined,
        excludedReason: 'comment'
      });
      continue;
    }

    const styleName = values.get('style') ?? '';
    const actorName = values.get('name') ?? '';
    const decision = resolveAssStyleRole(styleName, actorName);
    if (decision.role === 'excluded') {
      lines.push({
        time: startTime,
        endTime,
        rawText: cleanSubtitleText(values.get('text') ?? ''),
        role: 'excluded',
        styleName: styleName || undefined,
        excludedReason: decision.excludedReason
      });
      continue;
    }

    const rawText = cleanSubtitleText(values.get('text') ?? '');
    if (!rawText) {
      // 只有覆写标签或空白的行：清洗后无字符 → excluded(empty)
      lines.push({
        time: startTime,
        endTime,
        rawText: '',
        role: 'excluded',
        styleName: styleName || undefined,
        excludedReason: 'empty'
      });
      continue;
    }

    if (isAssDrawingCommand(rawText)) {
      // `{\p1}` 之后的坐标串：不是语言的文本。按内容兜底，避免换一个样式名就漏进来。
      lines.push({
        time: startTime,
        endTime,
        rawText,
        role: 'excluded',
        styleName: styleName || undefined,
        excludedReason: 'drawing'
      });
      continue;
    }

    lines.push({
      time: startTime,
      endTime,
      rawText,
      role: decision.role,
      styleName: styleName || undefined
    });
  }

  // 没有 [Events] 段落：返回空结果并把 invalid 记 1（C1 design.md §2 的边界表）
  if (!sawEventsSection && lines.length === 0 && invalidCount === 0) {
    invalidCount = 1;
  }

  return { lines, invalidCount };
}
