/**
 * ASS 解析（ADR-0029 / ADR-0066）。
 *
 * 核心约束：**字段映射由 `Format:` 行驱动，不得写死列序**。
 * `[Events]` 与 `[V4+ Styles]` / `[V4 Styles]` 都各自按 Format 行解析；
 * `Text` 是事件里的最后一个字段（允许中间出现，使用尾部字段数定位）。
 */

import { cleanSubtitleText, isAssDrawingCommand, splitAssTextSegments, stripBom } from './text.js';
import {
  buildAssStyleContext,
  isExcludedAssStyle,
  resolveAssStyleRole,
  type AssStyleContext,
  type AssStyleProfile
} from './style-role.js';
import { inspectScript } from './script.js';
import type { SubtitleLine, SubtitleLanguageHint } from './types.js';

const ASS_TIME_REGEX = /^(\d+):(\d{1,2}):(\d{1,2})\.(\d{1,2})$/;
const SECTION_HEADER_REGEX = /^\[([^\]]+)\]$/;
const FIELD_LINE_REGEX = /^([A-Za-z][A-Za-z0-9]*):(.*)$/;
const EVENT_TYPES = new Set(['dialogue', 'comment']);

export interface AssStyleInfo {
  name: string;
  fontName?: string;
  alignment?: number;
  marginV?: number;
}

export interface AssParseOutput {
  lines: SubtitleLine[];
  invalidCount: number;
  styles: AssStyleInfo[];
  styleContext: AssStyleContext;
}

interface RawEvent {
  kind: 'dialogue' | 'comment';
  time: number;
  endTime: number;
  styleName: string;
  actorName: string;
  rawText: string;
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
 * `Text` 吸收剩余部分 —— 文本里可能含逗号。即使发布组把 Text 写在中间，
 * 也用「字段总数 − Text 之后应有的字段数」定位，不写死列序。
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

function parseStyleFields(body: string, fieldIndex: Map<string, number>): Map<string, string> | null {
  const parts = body.split(',');
  if (parts.length < fieldIndex.size) {
    return null;
  }
  const values = new Map<string, string>();
  for (const [name, index] of fieldIndex) {
    values.set(name, (parts[index] ?? '').trim());
  }
  return values;
}

function parseFormatNames(body: string, allowTextAlias = false): Map<string, number> {
  const names = body.split(',').map((name) => name.trim().toLowerCase());
  const index = new Map<string, number>();
  names.forEach((name, position) => {
    if (name && !index.has(name)) {
      index.set(name, position);
    }
  });
  // 少量旧文件把 Text 写成 `Textext` / `Text打`；只接受「以 text 开头」的唯一别名，
  // 避免为每个畸形名字单独打补丁。
  if (allowTextAlias && !index.has('text')) {
    const alias = names.find((name) => name.startsWith('text'));
    if (alias) {
      const position = index.get(alias) ?? names.indexOf(alias);
      // 别名必须替换而不是追加：否则 fieldIndex.size 多 1，Text 会被截断。
      index.delete(alias);
      index.set('text', position);
    }
  }
  return index;
}

/**
 * 同一事件内「日文段落 + 非日文段落」拆分。
 * 只在有强边界时拆：字体覆写、样式 mixed、同族中文样式。
 */
function splitBilingualEvent(
  rawText: string,
  profile: AssStyleProfile | undefined
): { text: string; translation: string; translationLanguage: SubtitleLanguageHint; ambiguous: boolean } | null {
  const segments = splitAssTextSegments(rawText).filter((segment) => segment.text.trim() !== '');
  if (segments.length < 2) {
    return null;
  }

  const japanese = segments.filter((segment) => inspectScript(segment.text).hasKana);
  const other = segments.filter((segment) => {
    const script = inspectScript(segment.text);
    return !script.hasKana && (script.hasHan || script.hasLatin);
  });
  if (japanese.length === 0 || other.length === 0) {
    return null;
  }

  const hasHanTranslation = other.some((segment) => inspectScript(segment.text).hasHan);
  const hasFontBoundary = other.some((segment) => segment.hasFontOverride);
  // 日文歌词里夹一句英文是常见写法（`産まれたばかり / a sense of wonder`），
  // 没有字体边界时不把英文当译文；中文译文则允许样式 mixed 作为边界。
  if (!hasHanTranslation && !hasFontBoundary) {
    return null;
  }

  const strongBoundary = hasFontBoundary || profile?.mixedScript === true || profile?.hasFamilyChinese === true;
  if (!strongBoundary) {
    return null;
  }

  const translationLanguage: SubtitleLanguageHint = hasHanTranslation ? 'zh' : 'en';
  const text = japanese.map((segment) => segment.text).join('\n');
  const translation = other.map((segment) => segment.text).join('\n');
  if (!text || !translation) {
    return null;
  }
  return { text, translation, translationLanguage, ambiguous: !hasFontBoundary };
}

const CHINESE_PUNCTUATION_REGEX = /[，。！？、；：（）「」『』《》…—]/;
const KANA_COUNT_REGEX = /[\u3040-\u30ff]/g;
const HAN_COUNT_REGEX = /[\u4e00-\u9fff]/g;

/**
 * 中文样式里混进了一行纯日文（Nagi no Asukara 的 `zw-up` 就是这种）。
 * 判据：有假名、假名数不少于汉字数、且没有中文标点。
 * 中文句子里引用日文（`他说「こんにちは」`）带中文引号，不会被误判。
 */
function looksJapaneseDespiteChineseStyle(text: string): boolean {
  if (CHINESE_PUNCTUATION_REGEX.test(text)) {
    return false;
  }
  const kana = text.match(KANA_COUNT_REGEX)?.length ?? 0;
  const han = text.match(HAN_COUNT_REGEX)?.length ?? 0;
  return kana > 0 && kana >= han;
}

/**
 * 同一样式、同一时间戳的双语兜底：例如 Ghost in the Shell 的 `Default`
 * 在同一时间戳分别挂 `ひぃ！` / `呃…！`。只对 mixed 样式生效，且只把
 * 纯汉字/拉丁那一侧降为译文。
 */
function applySameStyleMixedPairing(lines: SubtitleLine[], styleContext: AssStyleContext): void {
  const groups = new Map<string, SubtitleLine[]>();
  for (const line of lines) {
    if (line.role === 'excluded' || !line.styleName) {
      continue;
    }
    const key = `${line.time.toFixed(3)}\u0000${line.styleName.toLowerCase()}`;
    const group = groups.get(key) ?? [];
    group.push(line);
    groups.set(key, group);
  }

  for (const group of groups.values()) {
    if (group.length < 2) {
      continue;
    }
    const profile = styleContext.profiles.get((group[0].styleName ?? '').toLowerCase());
    if (!profile?.mixedScript || isExcludedAssStyle(profile.name)) {
      continue;
    }
    // 显式语言样式（`Text - CN` / `OPJP`）已有发布组语义，不能被事件级启发式
    // 反过来改角色：中文字幕里偶尔夹一行日文引用时，中文仍是正文。
    if (profile.explicitLanguage) {
      continue;
    }
    const japanese = group.find((line) => inspectScript(line.rawText).hasKana);
    const other = group.find((line) => {
      const script = inspectScript(line.rawText);
      return !script.hasKana && (script.hasHan || script.hasLatin);
    });
    if (!japanese || !other) {
      continue;
    }
    japanese.role = 'text';
    japanese.language = 'ja';
    japanese.roleSource = 'script-pair';
    japanese.ambiguous = true;
    other.role = 'translation';
    other.language = inspectScript(other.rawText).hasHan ? 'zh' : 'en';
    other.roleSource = 'script-pair';
    other.ambiguous = true;
  }
}

/**
 * 解析 ASS 内容。纯函数：只吃 `content` 字符串，不碰文件系统。
 */
export function parseAss(content: string): AssParseOutput {
  const lines: SubtitleLine[] = [];
  const stylesByName = new Map<string, AssStyleInfo>();
  let invalidCount = 0;
  let inEventsSection = false;
  let sawEventsSection = false;
  let eventFieldIndex: Map<string, number> | null = null;
  let inStylesSection = false;
  let styleFieldIndex: Map<string, number> | null = null;
  const events: RawEvent[] = [];

  for (const rawLine of stripBom(content).split(/\r\n|\n|\r/)) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }

    const sectionMatch = SECTION_HEADER_REGEX.exec(line);
    if (sectionMatch) {
      const section = sectionMatch[1].trim().toLowerCase();
      inEventsSection = section === 'events';
      inStylesSection = section === 'v4+ styles' || section === 'v4 styles';
      if (inEventsSection) {
        sawEventsSection = true;
      }
      continue;
    }

    if (inStylesSection) {
      const fieldLineMatch = FIELD_LINE_REGEX.exec(line);
      if (!fieldLineMatch) {
        continue;
      }
      const fieldType = fieldLineMatch[1].toLowerCase();
      const body = fieldLineMatch[2].trimStart();
      if (fieldType === 'format') {
        styleFieldIndex = parseFormatNames(body);
        continue;
      }
      if (fieldType !== 'style' || !styleFieldIndex) {
        continue;
      }
      const values = parseStyleFields(body, styleFieldIndex);
      if (!values) {
        invalidCount += 1;
        continue;
      }
      const name = values.get('name') ?? '';
      if (!name) {
        continue;
      }
      const alignment = Number(values.get('alignment'));
      const marginV = Number(values.get('marginv'));
      stylesByName.set(name.toLowerCase(), {
        name,
        fontName: values.get('fontname') || undefined,
        alignment: Number.isFinite(alignment) ? alignment : undefined,
        marginV: Number.isFinite(marginV) ? marginV : undefined
      });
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
      const index = parseFormatNames(body, true);
      if (!index.has('start') || !index.has('end') || !index.has('text')) {
        invalidCount += 1;
        eventFieldIndex = null;
      } else {
        eventFieldIndex = index;
      }
      continue;
    }

    if (!EVENT_TYPES.has(fieldType)) {
      continue;
    }
    if (!eventFieldIndex) {
      invalidCount += 1;
      continue;
    }

    const values = splitEventFields(body, eventFieldIndex);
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

    const styleName = values.get('style') ?? '';
    const actorName = values.get('name') ?? values.get('actor') ?? '';
    const rawText = values.get('text') ?? '';

    events.push({
      kind: fieldType === 'comment' ? 'comment' : 'dialogue',
      time: startTime,
      endTime,
      styleName,
      actorName,
      rawText
    });
  }

  const styleNames = new Set<string>([
    ...[...stylesByName.values()].map((style) => style.name),
    ...events.map((event) => event.styleName)
  ]);
  const dialogues = events.filter((event) => event.kind === 'dialogue');
  const styleContext = buildAssStyleContext(
    styleNames,
    dialogues.map((dialogue) => ({ styleName: dialogue.styleName, rawText: dialogue.rawText }))
  );

  for (const event of events) {
    if (event.kind === 'comment') {
      lines.push({
        time: event.time,
        endTime: event.endTime,
        rawText: cleanSubtitleText(event.rawText),
        role: 'excluded',
        styleName: event.styleName || undefined,
        excludedReason: 'comment',
        language: 'unknown',
        roleSource: 'excluded'
      });
      continue;
    }

    const dialogue = event;
    const profile = styleContext.profiles.get(dialogue.styleName.trim().toLowerCase());
    const decision = resolveAssStyleRole(dialogue.styleName, dialogue.actorName, styleContext, dialogue.rawText);
    if (decision.role === 'excluded') {
      lines.push({
        time: dialogue.time,
        endTime: dialogue.endTime,
        rawText: cleanSubtitleText(dialogue.rawText),
        role: 'excluded',
        styleName: dialogue.styleName || undefined,
        excludedReason: decision.excludedReason ?? 'style',
        language: decision.language,
        roleSource: decision.roleSource
      });
      continue;
    }

    const rawText = cleanSubtitleText(dialogue.rawText);
    if (!rawText) {
      lines.push({
        time: dialogue.time,
        endTime: dialogue.endTime,
        rawText: '',
        role: 'excluded',
        styleName: dialogue.styleName || undefined,
        excludedReason: 'empty',
        language: decision.language,
        roleSource: 'excluded'
      });
      continue;
    }

    if (isAssDrawingCommand(rawText)) {
      lines.push({
        time: dialogue.time,
        endTime: dialogue.endTime,
        rawText,
        role: 'excluded',
        styleName: dialogue.styleName || undefined,
        excludedReason: 'drawing',
        language: decision.language,
        roleSource: 'excluded'
      });
      continue;
    }

    if (decision.role === 'text') {
      const split = splitBilingualEvent(dialogue.rawText, profile);
      if (split) {
        lines.push({
          time: dialogue.time,
          endTime: dialogue.endTime,
          rawText: split.text,
          role: 'text',
          styleName: dialogue.styleName || undefined,
          language: 'ja',
          roleSource: 'script-pair',
          ambiguous: split.ambiguous
        });
        lines.push({
          time: dialogue.time,
          endTime: dialogue.endTime,
          rawText: split.translation,
          role: 'translation',
          styleName: dialogue.styleName || undefined,
          language: split.translationLanguage,
          roleSource: 'script-pair',
          ambiguous: split.ambiguous
        });
        continue;
      }
    }

    lines.push({
      time: dialogue.time,
      endTime: dialogue.endTime,
      rawText,
      role: decision.role,
      styleName: dialogue.styleName || undefined,
      language: decision.language === 'zh' && looksJapaneseDespiteChineseStyle(rawText) ? 'ja' : decision.language,
      roleSource: decision.roleSource,
      ambiguous: decision.ambiguous
    });
  }

  applySameStyleMixedPairing(lines, styleContext);

  if (!sawEventsSection && lines.length === 0 && invalidCount === 0) {
    invalidCount = 1;
  }

  return {
    lines,
    invalidCount,
    styles: [...stylesByName.values()],
    styleContext
  };
}
