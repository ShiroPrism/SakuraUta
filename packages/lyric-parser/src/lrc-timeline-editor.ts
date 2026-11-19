/**
 * LRC 时间戳 token 的字节级编辑器（ADR-0069）。
 *
 * 只识别并替换 ASCII 时间戳 token，正文与其它字节原样保留；因此 BOM、CRLF/LF、
 * 非 UTF-8 编码的正文都不会被重编码。行索引与行内 token 序号是编辑引用。
 */

export interface LrcTimelineTokenRef {
  lineIndex: number;
  tokenIndex: number;
}

export interface LrcTimelineToken extends LrcTimelineTokenRef {
  byteStart: number;
  byteEnd: number;
  timeMs: number;
  /** 原 token 的小数位数：0 / 1 / 2 / 3。 */
  precision: number;
}

export type LrcTimelineEditErrorCode =
  | 'empty-edit'
  | 'invalid-target-time'
  | 'negative-time'
  | 'time-out-of-range'
  | 'unknown-token'
  | 'group-time-mismatch'
  | 'duplicate-token'
  | 'overlapping-edit';

export class LrcTimelineEditError extends Error {
  readonly code: LrcTimelineEditErrorCode;

  constructor(code: LrcTimelineEditErrorCode, message: string) {
    super(message);
    this.name = 'LrcTimelineEditError';
    this.code = code;
  }
}

export interface LrcTimelineLineEdit {
  group: LrcTimelineTokenRef[];
  targetTimeMs: number;
}

export interface LrcTimelineEditOptions {
  globalDeltaMs?: number;
  lineEdits?: LrcTimelineLineEdit[];
}

const TIMESTAMP_SOURCE = /\[(\d{2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
const OFFSET_TAG_REGEX = /^(\s*)\[([A-Za-z][\w-]*):(.*)\]\s*$/;
const MAX_TIME_MS = 99 * 60 * 1000 + 59 * 1000 + 999;

interface BufferLineRange {
  start: number;
  end: number;
}

function tokenKey(ref: LrcTimelineTokenRef): string {
  return `${ref.lineIndex}:${ref.tokenIndex}`;
}

function readBufferLines(buffer: Buffer): BufferLineRange[] {
  const lines: BufferLineRange[] = [];
  let start = 0;
  for (let index = 0; index < buffer.length; index += 1) {
    const byte = buffer[index];
    if (byte === 0x0a || byte === 0x0d) {
      lines.push({ start, end: index });
      if (byte === 0x0d && buffer[index + 1] === 0x0a) {
        index += 1;
      }
      start = index + 1;
    }
  }
  lines.push({ start, end: buffer.length });
  return lines;
}

function parseTimestamp(match: RegExpMatchArray): { timeMs: number; precision: number } {
  const fraction = match[3] ?? '';
  const milli = Number((fraction || '0').padEnd(3, '0').slice(0, 3));
  return {
    timeMs: (Number(match[1]) * 60 + Number(match[2])) * 1000 + milli,
    precision: fraction.length
  };
}

function roundToPrecision(timeMs: number, precision: number): number {
  const unit = precision === 0 ? 1000 : 10 ** (3 - precision);
  return Math.round(timeMs / unit) * unit;
}

function formatTimestamp(timeMs: number, precision: number): string {
  const totalSeconds = Math.floor(timeMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const minuteText = String(minutes).padStart(2, '0');
  const secondText = String(seconds).padStart(2, '0');
  if (precision === 0) {
    return `[${minuteText}:${secondText}]`;
  }
  const milliseconds = timeMs % 1000;
  return `[${minuteText}:${secondText}.${String(milliseconds).padStart(3, '0').slice(0, precision)}]`;
}

/** 扫描全部歌词时间戳 token；方向按物理行与行内出现顺序。 */
export function scanLrcTimeline(buffer: Buffer): LrcTimelineToken[] {
  const tokens: LrcTimelineToken[] = [];
  const lines = readBufferLines(buffer);
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const { start, end } = lines[lineIndex];
    const text = buffer.toString('latin1', start, end);
    const regex = new RegExp(TIMESTAMP_SOURCE.source, 'g');
    let tokenIndex = 0;
    for (const match of text.matchAll(regex)) {
      const { timeMs, precision } = parseTimestamp(match);
      const matchStart = match.index ?? 0;
      tokens.push({
        lineIndex,
        tokenIndex,
        byteStart: start + matchStart,
        byteEnd: start + matchStart + match[0].length,
        timeMs,
        precision
      });
      tokenIndex += 1;
    }
  }
  return tokens;
}

/**
 * 应用整体偏移与/或同时间戳组行编辑，返回新 Buffer。
 *
 * - `globalDeltaMs` 作用于全部歌词时间戳，并把 `[offset:*]` 的标签值置 0；
 * - `lineEdits` 以原始文件的时间戳 token 引用为准，组内时间必须一致；
 * - 同一 token 被多个行编辑覆盖时拒绝；
 * - 所有结果按原 token 精度取整，负数/超过 99:59.999 拒绝。
 */
export function applyLrcTimelineEdit(buffer: Buffer, options: LrcTimelineEditOptions): Buffer {
  const tokens = scanLrcTimeline(buffer);
  const tokenByKey = new Map(tokens.map((token) => [tokenKey(token), token]));
  const nextTimeByKey = new Map<string, number>();
  const lineEditedKeys = new Set<string>();
  let hasEdit = false;

  if (options.globalDeltaMs !== undefined) {
    if (!Number.isFinite(options.globalDeltaMs) || !Number.isInteger(options.globalDeltaMs)) {
      throw new LrcTimelineEditError('invalid-target-time', '整体偏移必须是整数毫秒');
    }
    if (options.globalDeltaMs !== 0) {
      hasEdit = true;
      for (const token of tokens) {
        nextTimeByKey.set(tokenKey(token), token.timeMs + options.globalDeltaMs);
      }
    }
  }

  for (const edit of options.lineEdits ?? []) {
    if (edit.group.length === 0) {
      throw new LrcTimelineEditError('empty-edit', '行编辑组不能为空');
    }
    if (!Number.isFinite(edit.targetTimeMs) || !Number.isInteger(edit.targetTimeMs)) {
      throw new LrcTimelineEditError('invalid-target-time', '行时间必须是整数毫秒');
    }

    const resolved = edit.group.map((ref) => tokenByKey.get(tokenKey(ref)));
    if (resolved.some((token) => token === undefined)) {
      throw new LrcTimelineEditError('unknown-token', '找不到要编辑的歌词时间戳');
    }
    const groupTimeMs = (resolved[0] as LrcTimelineToken).timeMs;
    if (resolved.some((token) => (token as LrcTimelineToken).timeMs !== groupTimeMs)) {
      throw new LrcTimelineEditError('group-time-mismatch', '同时间戳组的时间不一致');
    }

    for (const ref of edit.group) {
      const key = tokenKey(ref);
      if (lineEditedKeys.has(key)) {
        throw new LrcTimelineEditError('duplicate-token', '同一个时间戳被多个行编辑覆盖');
      }
      lineEditedKeys.add(key);
      nextTimeByKey.set(key, edit.targetTimeMs);
    }
    hasEdit = true;
  }

  if (!hasEdit) {
    throw new LrcTimelineEditError('empty-edit', '没有可应用的编辑');
  }

  const replacements: Array<{ start: number; end: number; text: string }> = [];
  for (const [key, nextTimeMs] of nextTimeByKey) {
    const token = tokenByKey.get(key);
    if (!token) {
      continue;
    }
    if (nextTimeMs < 0) {
      throw new LrcTimelineEditError('negative-time', '时间戳不能小于 0');
    }
    const rounded = roundToPrecision(nextTimeMs, token.precision);
    if (rounded > MAX_TIME_MS) {
      throw new LrcTimelineEditError('time-out-of-range', '时间戳超过 LRC 可解析上限 99:59.999');
    }
    replacements.push({
      start: token.byteStart,
      end: token.byteEnd,
      text: formatTimestamp(rounded, token.precision)
    });
  }

  if (options.globalDeltaMs !== undefined && options.globalDeltaMs !== 0) {
    for (const line of readBufferLines(buffer)) {
      const text = buffer.toString('latin1', line.start, line.end);
      const match = text.match(OFFSET_TAG_REGEX);
      if (!match || match[2].toLowerCase() !== 'offset') {
        continue;
      }
      replacements.push({
        start: line.start + match[1].length,
        end: line.end,
        text: '[offset:0]'
      });
    }
  }

  replacements.sort((left, right) => left.start - right.start);
  const chunks: Buffer[] = [];
  let cursor = 0;
  for (const replacement of replacements) {
    if (replacement.start < cursor) {
      throw new LrcTimelineEditError('overlapping-edit', '编辑区间重叠');
    }
    chunks.push(buffer.subarray(cursor, replacement.start), Buffer.from(replacement.text, 'ascii'));
    cursor = replacement.end;
  }
  chunks.push(buffer.subarray(cursor));
  return Buffer.concat(chunks);
}
