/**
 * 字幕解析入口（ADR-0029 / ADR-0066）。
 *
 * 纯函数：`content + format → result`，不碰文件系统、不依赖 Electron，能在 Node 下单测。
 * 文件字节 → 文本的解码由 `decodeSubtitleBuffer` 在调用方边界完成。
 */

import path from 'node:path';
import { parseAss } from './ass.js';
import { parseSrt } from './srt.js';
import { parseVtt } from './vtt.js';
import type {
  SubtitleFormat,
  SubtitleLanguageHint,
  SubtitleLine,
  SubtitleLineRole,
  SubtitleParseOptions,
  SubtitleParseResult
} from './types.js';

export type {
  SubtitleFormat,
  SubtitleLanguageHint,
  SubtitleLine,
  SubtitleLineRole,
  SubtitleParseOptions,
  SubtitleParseResult,
  SubtitleRoleSource
} from './types.js';
export { decodeSubtitleBuffer } from './decode.js';
export type { DecodedSubtitle, SubtitleEncoding } from './decode.js';

/** 译文与正文的时间吸附容差；只允许唯一候选，不强行多对多。 */
const SUBTITLE_TRANSLATION_MATCH_TOLERANCE_SEC = 0.08;

/** 由文件名后缀探测字幕格式；不是字幕文件返回 null。 */
export function detectSubtitleFormat(filePath: string): SubtitleFormat | null {
  const extension = path.extname(filePath).toLowerCase();
  if (extension === '.ass') {
    return 'ass';
  }
  if (extension === '.srt') {
    return 'srt';
  }
  if (extension === '.vtt') {
    return 'vtt';
  }
  return null;
}

function languageTextPriority(language: SubtitleLanguageHint | undefined): number {
  switch (language) {
    case 'ja':
      return 0;
    case 'zh':
      return 1;
    case 'en':
      return 2;
    case 'other':
      return 3;
    default:
      return 4;
  }
}

function languageTranslationPriority(language: SubtitleLanguageHint | undefined): number {
  switch (language) {
    case 'zh':
      return 0;
    case 'en':
      return 1;
    case 'other':
      return 2;
    case 'ja':
      return 3;
    default:
      return 4;
  }
}

/**
 * 在时间戳组内做一次保守的角色收敛：
 * - 有多个不同语言的正文 → 保留日语/中文等高优先级语言，其余降为译文；
 * - 不同未知样式的多条正文 → 第一条保留正文，其余降为译文。
 *
 * 这一步保证一个时间戳最多一条正文，同时不把不同语言拼成一条。
 */
function normalizeTimestampRoles(lines: SubtitleLine[], hasJapaneseDialogue: boolean): void {
  const groups = new Map<string, SubtitleLine[]>();
  for (const line of lines) {
    if (line.role === 'excluded') {
      continue;
    }
    const key = line.time.toFixed(3);
    const group = groups.get(key) ?? [];
    group.push(line);
    groups.set(key, group);
  }

  for (const group of groups.values()) {
    let texts = group.filter((line) => line.role === 'text');
    const translations = group.filter((line) => line.role === 'translation');

    // **整份文件**没有日文对白、且本组没有任何正文：这是「中英双语、无日文对白」
    // 的文件（LoveLive 的 `the cn` / `the en`）。把主语言译文提升为正文，
    // 否则整个视频条目会一条可搜索文本都没有。
    // ⚠️ 判据必须是文件级，不能是「本组没有日文行」：真实双语字幕里
    // 中文译文与日文原文的时间戳常有几十毫秒错位，按组判断会把译文误升成正文。
    if (
      !hasJapaneseDialogue &&
      texts.length === 0 &&
      translations.length > 0 &&
      !group.some((line) => line.language === 'ja')
    ) {
      const bestLanguage = [...translations].sort(
        (left, right) => languageTranslationPriority(left.language) - languageTranslationPriority(right.language)
      )[0].language;
      const toPromote = translations.filter((line) => line.language === bestLanguage);
      for (const line of toPromote.length > 0 ? toPromote : [translations[0]]) {
        line.role = 'text';
        line.roleSource = 'fallback';
        line.ambiguous = true;
      }
      texts = group.filter((line) => line.role === 'text');
    }

    if (texts.length <= 1) {
      continue;
    }

    const knownLanguages = texts
      .map((line) => line.language)
      .filter((language): language is SubtitleLanguageHint => Boolean(language));
    const bestLanguage =
      [...knownLanguages].sort((left, right) => languageTextPriority(left) - languageTextPriority(right))[0] ??
      'unknown';

    if (bestLanguage === 'unknown') {
      const firstStyle = texts[0].styleName ?? '';
      for (const line of texts.slice(1)) {
        if ((line.styleName ?? '') !== firstStyle) {
          line.role = 'translation';
          line.roleSource = 'fallback';
          line.ambiguous = true;
        }
      }
      continue;
    }

    for (const line of texts) {
      if (line.language !== bestLanguage) {
        line.role = 'translation';
        line.roleSource = 'fallback';
        line.ambiguous = true;
      }
    }
  }
}

/**
 * 同时间戳正文合并。只合并同角色、同语言类的行（ADR-0066）；
 * `text` / `translation` 永不混合。`language` 缺省时沿用旧的同样式合并口径。
 */
function mergeSameTimestampTextLines(lines: SubtitleLine[]): SubtitleLine[] {
  const mergedByTimestamp = new Map<string, SubtitleLine>();
  const merged: SubtitleLine[] = [];

  for (const line of lines) {
    if (line.role !== 'text') {
      merged.push(line);
      continue;
    }

    const key = line.time.toFixed(3);
    const existing = mergedByTimestamp.get(key);
    if (!existing) {
      const copy: SubtitleLine = { ...line };
      mergedByTimestamp.set(key, copy);
      merged.push(copy);
      continue;
    }

    const sameLanguage =
      existing.language === line.language || (existing.language === undefined && line.language === undefined);
    const sameStyle = (existing.styleName ?? '') === (line.styleName ?? '');
    if (!sameLanguage || (existing.language === 'unknown' && !sameStyle)) {
      // 理论上的兜底：规范化后不应再有不同语言/不同未知样式的正文；
      // 真出现时保留两条，绝不拼成混合文本。
      merged.push({ ...line });
      continue;
    }

    existing.rawText = `${existing.rawText}\n${line.rawText}`;
    if (line.endTime !== null) {
      existing.endTime = existing.endTime === null ? line.endTime : Math.max(existing.endTime, line.endTime);
    }
    existing.ambiguous = existing.ambiguous || line.ambiguous;
  }

  return merged;
}

function intervalsOverlap(left: SubtitleLine, right: SubtitleLine): boolean {
  if (left.endTime === null || right.endTime === null) {
    return true;
  }
  return left.time <= right.endTime && right.time <= left.endTime;
}

function findTextForTranslation(translation: SubtitleLine, texts: SubtitleLine[]): SubtitleLine | null {
  const exact = texts.filter((line) => Math.abs(line.time - translation.time) < 1e-6);
  if (exact.length === 1) {
    return exact[0];
  }
  if (exact.length > 1) {
    return null;
  }

  const candidates = texts.filter(
    (line) =>
      Math.abs(line.time - translation.time) <= SUBTITLE_TRANSLATION_MATCH_TOLERANCE_SEC &&
      intervalsOverlap(line, translation)
  );
  if (candidates.length === 0) {
    return null;
  }

  const nearest = [...candidates].sort(
    (left, right) => Math.abs(left.time - translation.time) - Math.abs(right.time - translation.time)
  );
  if (
    nearest.length >= 2 &&
    Math.abs(Math.abs(nearest[0].time - translation.time) - Math.abs(nearest[1].time - translation.time)) < 1e-6
  ) {
    return null;
  }
  return nearest[0];
}

interface TimedCandidate {
  time: number;
  rawText: string;
  order: number;
  role: SubtitleLineRole;
  language?: SubtitleLanguageHint;
}

function buildTimedCandidates(lines: SubtitleLine[]): TimedCandidate[] {
  const texts = lines.filter((line) => line.role === 'text');
  const translations = lines.filter((line) => line.role === 'translation');
  const candidates: TimedCandidate[] = [];

  texts.forEach((line, index) => {
    candidates.push({
      time: line.time,
      rawText: line.rawText,
      order: index,
      role: 'text',
      language: line.language
    });
  });

  translations.forEach((line, index) => {
    const paired = findTextForTranslation(line, texts);
    if (!paired) {
      return;
    }
    candidates.push({
      time: paired.time,
      rawText: line.rawText,
      order: texts.length + index,
      role: 'translation',
      language: line.language
    });
  });

  candidates.sort((left, right) => {
    if (left.time !== right.time) {
      return left.time - right.time;
    }
    const roleRank = (role: SubtitleLineRole): number => (role === 'text' ? 0 : 1);
    const roleDiff = roleRank(left.role) - roleRank(right.role);
    if (roleDiff !== 0) {
      return roleDiff;
    }
    const languageDiff =
      (left.role === 'translation' ? languageTranslationPriority(left.language) : 0) -
      (right.role === 'translation' ? languageTranslationPriority(right.language) : 0);
    return languageDiff || left.order - right.order;
  });

  candidates.forEach((candidate, index) => {
    candidate.order = index;
  });
  return candidates;
}

/**
 * 解析字幕内容。
 *
 * `timedCandidates` 只含正文/译文，供展示层复用「同时间戳分组 + 挑主行」；
 * `lines` 保留被排除行与译文原始时间，供诊断。
 */
export function parseSubtitle(
  content: string,
  format: SubtitleFormat,
  options?: SubtitleParseOptions
): SubtitleParseResult {
  const assParsed = format === 'ass' ? parseAss(content) : null;
  const parsed = assParsed ?? (format === 'vtt' ? parseVtt(content) : parseSrt(content));
  const hasJapaneseDialogue = assParsed?.styleContext.hasJapaneseDialogueStyle ?? false;
  normalizeTimestampRoles(parsed.lines, hasJapaneseDialogue);
  const lines = mergeSameTimestampTextLines(parsed.lines);

  const counts = {
    text: 0,
    translation: 0,
    excluded: 0,
    invalid: parsed.invalidCount,
    ambiguous: 0
  };
  for (const line of lines) {
    if (line.role === 'excluded') {
      counts.excluded += 1;
    } else {
      counts[line.role] += 1;
    }
    if (line.ambiguous) {
      counts.ambiguous += 1;
    }
  }

  return {
    format,
    ...(options?.sourcePath ? { sourcePath: options.sourcePath } : {}),
    lines,
    counts,
    timedCandidates: buildTimedCandidates(lines)
  };
}
