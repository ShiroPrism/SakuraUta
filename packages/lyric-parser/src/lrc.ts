import type { LyricLine } from '@okashi/core';

/**
 * LRC 解析（0.29.0 起本文件是纯搬迁：原 `src/index.ts` 的实现一字未改，
 * 只为给 `src/subtitle/` 腾出同一包的第二个方言入口，见 C1 design §1）。
 *
 * `src/index.ts` 继续再导出本文件的全部导出名与签名 —— 包外调用方零改动。
 */

const LRC_LINE_REGEX = /^\[(\d{2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)$/;
const TITLE_LINE_MAX_TIME = 2.5;
const TITLE_LINE_SEPARATOR = /^(.+?)(?:\s+-\s+|\s*[－–—]\s*)(.+)$/u;

/**
 * 署名行（Credit Line）模式（ADR-0017）。
 *
 * 词曲谱写者署名常被歌词站导出成**带时间戳的普通行**（如 `[00:02.58]词：川上洋平`），
 * 它们不是歌词句：既不参与词频统计，也不该在播放界面当歌词显示，故在解析层整行排除。
 * 模式仅匹配「行首标签 + 冒号/空格」这一窄形态，实测真实库 77,311 行命中 2,880 行、
 * 覆盖 1,231 首歌，无一首歌因此变成空歌词。
 */
const CREDIT_LINE_PATTERNS: readonly RegExp[] = [
  // 中日文标签：词/曲/编曲/制作/演唱 等
  /^\s*(?:词|詞|作词|作詞|作曲|曲|编曲|編曲|編词|編詞|混音|录音|錄音|制作人|製作人|歌|唄|演唱|歌手)\s*[:：]/,
  // 英文标签，允许 `Lyrics by：` 形态
  /^\s*(?:Lyrics?|Music|Arrangement|Arrange|Composed|Composer|Produced|Producer|Singer|Vocal|Vo\.?)\s*(?:by\s*)?[:：]/i,
  // 英文标签 + by 但无冒号（`Lyrics by 菅野祐悟`）
  /^\s*(?:Lyrics?|Music|Arrangement|Composed|Produced)\s+by\s+\S/i
];

/** 行文本是否为署名行（词曲编曲等staff信息，不是歌词句）。 */
export function isCreditLine(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) {
    return false;
  }
  return CREDIT_LINE_PATTERNS.some((pattern) => pattern.test(trimmed));
}

export function parseLrcLine(line: string, songId: string): LyricLine | null {
  const match = line.match(LRC_LINE_REGEX);
  if (!match) {
    return null;
  }

  const minutes = Number(match[1]);
  const seconds = Number(match[2]);
  const fraction = match[3] ?? '0';
  const rawText = match[4] ?? '';

  const milli = Number(fraction.padEnd(3, '0').slice(0, 3));
  const time = minutes * 60 + seconds + milli / 1000;

  return {
    songId,
    time,
    rawText
  };
}

export interface ParseLrcOptions {
  /**
   * 语法投影需要与外部生成器保持同一正文口径：保留 timed「标题 - 艺人」行。
   * 默认关闭；歌词显示 / 索引继续排除标题行（ADR-0017）。
   */
  includeTitleLines?: boolean;
}

export function parseLrc(content: string, songId: string, options: ParseLrcOptions = {}): LyricLine[] {
  return parseLrcWithStats(content, songId, options).lines;
}

export interface ParsedLrcResult {
  /** 歌词句（署名行、标题行与元数据标签已被排除） */
  lines: LyricLine[];
  invalidLineCount: number;
  /** 被排除的署名行数（ADR-0017） */
  creditLineCount: number;
  /** 被排除的歌曲首部「标题 - 艺人」行数。 */
  titleLineCount: number;
}

function normalizeTitleLinePart(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

function splitTitleLine(value: string): [string, string] | null {
  const match = value.trim().match(TITLE_LINE_SEPARATOR);
  if (!match) {
    return null;
  }
  const left = normalizeTitleLinePart(match[1]);
  const right = normalizeTitleLinePart(match[2]);
  return left && right ? [left, right] : null;
}

function songTitleLineReferences(songId: string): string[] {
  const basename = songId.split(/[\\/]/).filter(Boolean).at(-1) ?? songId;
  const parts = splitTitleLine(basename) ?? [normalizeTitleLinePart(basename), ''];
  return parts.filter((part) => Array.from(part).length >= 2);
}

function isTitleArtistHeaderLine(line: LyricLine, references: readonly string[]): boolean {
  if (line.time > TITLE_LINE_MAX_TIME || references.length === 0) {
    return false;
  }
  const parts = splitTitleLine(line.rawText);
  if (!parts) {
    return false;
  }
  return references.some((reference) => parts.some((part) => part.includes(reference)));
}

export function parseLrcWithStats(content: string, songId: string, options: ParseLrcOptions = {}): ParsedLrcResult {
  let invalidLineCount = 0;
  let creditLineCount = 0;
  const parsedLines: LyricLine[] = [];

  for (const line of content.split(/\r\n|\n|\r/)) {
    const parsed = parseLrcLine(line, songId);
    if (!parsed) {
      if (line.trim().length > 0) {
        invalidLineCount += 1;
      }
      continue;
    }

    // 署名行带时间戳但内容是词曲编曲信息，不是歌词句（ADR-0017）
    if (isCreditLine(parsed.rawText)) {
      creditLineCount += 1;
      continue;
    }

    parsedLines.push(parsed);
  }

  const titleReferences = songTitleLineReferences(songId);
  const titleCandidates = parsedLines.map((line) => isTitleArtistHeaderLine(line, titleReferences));
  const canExcludeTitleLines =
    options.includeTitleLines !== true &&
    titleCandidates.some(Boolean) &&
    parsedLines.some((line, index) => !titleCandidates[index] && line.rawText.trim().length > 0);

  let titleLineCount = 0;
  const lines: LyricLine[] = [];
  for (let index = 0; index < parsedLines.length; index += 1) {
    if (canExcludeTitleLines && titleCandidates[index]) {
      titleLineCount += 1;
      continue;
    }
    lines.push(parsedLines[index]);
  }

  return {
    lines,
    invalidLineCount,
    creditLineCount,
    titleLineCount
  };
}

export interface LrcExternalMediaSource {
  provider: 'youtube';
  videoId: string;
  rawValue: string;
  tagKey: string;
}

export interface LrcMediaSourceParseResult {
  source: LrcExternalMediaSource | null;
  invalidValues: string[];
}

const YOUTUBE_VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
const ALLOWED_YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be'
]);
const SCHEMELESS_YOUTUBE_PREFIX = /^(?:(?:www\.|m\.|music\.)?youtube\.com|youtu\.be)\//i;
const LRC_METADATA_TAG_REGEX = /^\s*\[([A-Za-z][\w-]*):([^\]]*)\]\s*$/;
const YOUTUBE_TAG_KEYS = new Set(['yt', 'youtube']);

/**
 * 将 YouTube 链接或裸 Video ID 归一化为 11 位 Video ID（ADR-0077）。
 * 兼容 watch / youtu.be / music.youtube.com / shorts / embed 与裸 11 位 ID。
 */
export function normalizeYoutubeVideoId(raw: string): string | null {
  let trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  if (YOUTUBE_VIDEO_ID_PATTERN.test(trimmed)) {
    return trimmed;
  }

  const candidateUrl = SCHEMELESS_YOUTUBE_PREFIX.test(trimmed) ? `https://${trimmed}` : trimmed;
  let parsed: URL;
  try {
    parsed = new URL(candidateUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_YOUTUBE_HOSTS.has(host)) {
    return null;
  }

  const segments = parsed.pathname.split('/').filter(Boolean);
  let videoId: string | null = null;
  if (host === 'youtu.be') {
    videoId = segments[0] ?? null;
  } else if (segments[0] === 'watch') {
    videoId = parsed.searchParams.get('v');
  } else if (segments[0] === 'shorts' || segments[0] === 'embed' || segments[0] === 'live') {
    videoId = segments[1] ?? null;
  }

  if (!videoId || !YOUTUBE_VIDEO_ID_PATTERN.test(videoId)) {
    return null;
  }
  return videoId;
}

/**
 * 从 LRC 文本中提取外链音源声明（ADR-0077）。
 * 大小写不敏感匹配 `[yt:...]` 与 `[youtube:...]`；多条时取第一条合法值。
 */
export function extractLrcMediaSource(content: string): LrcMediaSourceParseResult {
  const normalizedContent = content.charCodeAt(0) === 0xfeff ? content.slice(1) : content;
  let source: LrcExternalMediaSource | null = null;
  const invalidValues: string[] = [];

  for (const line of normalizedContent.split(/\r\n|\n|\r/)) {
    const match = LRC_METADATA_TAG_REGEX.exec(line);
    if (!match) {
      continue;
    }
    const tagKey = match[1].toLowerCase();
    if (!YOUTUBE_TAG_KEYS.has(tagKey)) {
      continue;
    }
    const rawValue = match[2].trim();
    const videoId = normalizeYoutubeVideoId(rawValue);
    if (videoId) {
      if (!source) {
        source = {
          provider: 'youtube',
          videoId,
          rawValue,
          tagKey
        };
      }
    } else {
      invalidValues.push(rawValue);
    }
  }

  return { source, invalidValues };
}
