import fsPromises from 'node:fs/promises';
import type Database from 'better-sqlite3';
import {
  DEFAULT_ROUTE_LANGUAGE,
  MAX_SUTA_BUNDLE_BYTES,
  classifyStoredLyricLines,
  classifyTimedLyricLines,
  isIndexedNlpLanguage,
  isLyricToken,
  isSutaBundlePath,
  mediaKindOfSongId,
  parseSutaContainer,
  timedLyricGroupKey,
  type StoredLyricLineLike
} from '@okashi/core';
import {
  ENGLISH_TOKENIZER_ENGINE_ID,
  detectLanguage,
  detectSongPrimaryLanguage,
  tokenizeFallback,
  type LanguageCode,
  type LanguageContext,
  type Token
} from '@okashi/nlp';
import { decodeSubtitleBuffer, detectSubtitleFormat, parseLrcWithStats, parseSubtitle } from '@okashi/lyric-parser';
import { DriveCircuit, mapWithConcurrency } from './scanner.js';
import type { SongState } from './songState.js';

/**
 * 行文本 → 缓存 key：引擎版本前缀 + 词典标识 + 路由结果 + trim + NFC
 * （ADR-0007 / ADR-0082 两阶段入库的持久缓存地址）。
 */
export const LINE_TOKEN_KEY_PREFIX = 'lindera-v10:v11-zhko:';

export const TRANSLATION_TOKEN_DELETE_CHUNK_SIZE = 500;

export interface IndexRecord {
  songId: string;
  lineIndex: number;
  time: number;
  base: string;
  surface: string;
  rawText: string;
  tokenIndex?: number;
  reading?: string;
  pos?: string;
  lang?: string;
  /**
   * 该行的**自带结束时间**（秒）。只有字幕来源才有 —— `.lrc` 格式没有结束时间，
   * 音频行一律 `undefined`（入库为 NULL），音频侧的"下一行 − 0.2s"推断因此保持不变。
   */
  endTime?: number | null;
}

export type ParsedSongResult =
  | {
      ok: true;
      song: SongState;
      lines: Array<{ time: number; rawText: string; endTime?: number | null }>;
      invalidLineCount: number;
    }
  | { ok: false; song: SongState; errorMessage: string };

export type PreparedSongResult =
  | {
      ok: true;
      song: SongState;
      records: IndexRecord[];
      invalidLineCount: number;
      duplicateTimestampLineCount: number;
    }
  | { ok: false; song: SongState; errorMessage: string };

/** 行路由对应的分词词典 id：缓存键必须与实际使用的词典同源（ADR-0057）。 */
export function dictKindForRoute(route: LanguageCode | null, jaDictKind: string, zhDictKind: string): string {
  if (route === 'zh') {
    return zhDictKind;
  }
  if (route === 'ko') {
    return 'ko-dic';
  }
  if (route === 'en') {
    return ENGLISH_TOKENIZER_ENGINE_ID;
  }
  return jaDictKind;
}

/**
 * 行分词缓存键（含引擎版本、字典标识、行路由、英语分析器版本与 NFC 归一化文本）。
 */
export function lineTokenKey(text: string, route: LanguageCode | null, dictKind: string): string {
  return (
    LINE_TOKEN_KEY_PREFIX +
    dictKind +
    ':' +
    (route ?? 'x') +
    ':' +
    ENGLISH_TOKENIZER_ENGINE_ID +
    ':' +
    text.trim().normalize('NFC')
  );
}

/**
 * 历史数据收敛：删除所有明确判为译文的 `song_lyrics` 行的 token，保留行本身。
 */
export function pruneTranslationTokens(db: Database.Database): number {
  const rows = db
    .prepare(
      `SELECT id, song_id AS songId, timestamp AS time, original_text AS rawText
       FROM song_lyrics
       ORDER BY song_id ASC, id ASC`
    )
    .all() as StoredLyricLineLike[];
  if (rows.length === 0) {
    return 0;
  }

  const translationIds = classifyStoredLyricLines(rows).translation.map((row) => row.id);
  if (translationIds.length === 0) {
    return 0;
  }

  let deleted = 0;
  const run = db.transaction(() => {
    for (let i = 0; i < translationIds.length; i += TRANSLATION_TOKEN_DELETE_CHUNK_SIZE) {
      const chunk = translationIds.slice(i, i + TRANSLATION_TOKEN_DELETE_CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(', ');
      const result = db.prepare(`DELETE FROM lyric_tokens WHERE lyric_id IN (${placeholders})`).run(...chunk);
      deleted += result.changes;
    }
  });
  run();
  return deleted;
}

/**
 * 只解析文本文件（不触发分词），按媒体类型分派（`.lrc` vs 字幕正文轨）。
 */
export async function parseSongForIndex(song: SongState, circuit: DriveCircuit): Promise<ParsedSongResult> {
  if (!song.textSourceId && circuit.isTripped(song.textPath)) {
    return { ok: false, song, errorMessage: 'drive circuit open' };
  }
  try {
    const contentBuffer = await fsPromises.readFile(song.textPath);
    if (!song.textSourceId) {
      circuit.recordSuccess(song.textPath);
    }

    const subtitleFormat = detectSubtitleFormat(song.textPath);
    if (song.mediaKind === 'video' || subtitleFormat !== null) {
      if (!subtitleFormat) {
        return { ok: false, song, errorMessage: `unsupported subtitle format: ${song.textPath}` };
      }
      const content = decodeSubtitleBuffer(contentBuffer).text;
      const parsed = parseSubtitle(content, subtitleFormat, { sourcePath: song.textPath });
      return {
        ok: true,
        song,
        lines: parsed.lines
          .filter((line) => line.role === 'text')
          .map((line) => ({
            time: line.time,
            rawText: line.rawText,
            endTime: line.endTime
          })),
        invalidLineCount: parsed.counts.invalid
      };
    }

    let lrcText: string;
    if (isSutaBundlePath(song.textPath)) {
      if (contentBuffer.byteLength > MAX_SUTA_BUNDLE_BYTES) {
        return {
          ok: false,
          song,
          errorMessage: `suta bundle exceeds ${MAX_SUTA_BUNDLE_BYTES} bytes: ${song.textPath}`
        };
      }
      let utf8Text: string;
      try {
        utf8Text = new TextDecoder('utf-8', { fatal: true }).decode(contentBuffer);
      } catch {
        return {
          ok: false,
          song,
          errorMessage: `invalid UTF-8 in suta bundle: ${song.textPath}`
        };
      }
      const container = parseSutaContainer(utf8Text);
      if (!container.ok) {
        return {
          ok: false,
          song,
          errorMessage: `${container.code}: ${container.message}`
        };
      }
      lrcText = container.lrcText;
    } else {
      lrcText = contentBuffer.toString('utf8');
    }

    const parsed = parseLrcWithStats(lrcText, song.songId);
    return {
      ok: true,
      song,
      lines: parsed.lines,
      invalidLineCount: parsed.invalidLineCount
    };
  } catch (error) {
    if (!song.textSourceId) {
      circuit.recordFailure(song.textPath);
    }
    return {
      ok: false,
      song,
      errorMessage: (error as Error).message
    };
  }
}

/**
 * 按 key 批量读取持久 token 缓存。JSON 损坏的条目视为未命中。
 */
export function readLineTokenCache(db: Database.Database, keys: string[]): Map<string, Token[]> {
  const result = new Map<string, Token[]>();
  if (keys.length === 0) {
    return result;
  }

  const stmt = db.prepare('SELECT text_key, tokens_json FROM line_token_cache WHERE text_key = ?');
  for (const key of keys) {
    const row = stmt.get(key) as { text_key: string; tokens_json: string } | undefined;
    if (!row) {
      continue;
    }
    try {
      const tokens = JSON.parse(row.tokens_json) as Token[];
      if (Array.isArray(tokens)) {
        result.set(key, tokens);
      }
    } catch {
      // 损坏条目视为未命中，enrichTokens 会重写
    }
  }
  return result;
}

export function buildRecordsFromTokens(
  songId: string,
  lines: Array<{ time: number; rawText: string; endTime?: number | null }>,
  tokenBatches: Token[][]
): { records: IndexRecord[]; duplicateTimestampLineCount: number } {
  let duplicateTimestampLineCount = 0;
  const searchableTimestamps = new Set<string>();
  const indexableLines = new Set(classifyTimedLyricLines(lines).text);
  const records: IndexRecord[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const endTime = line.endTime ?? null;
    records.push({
      songId,
      lineIndex: index,
      time: line.time,
      base: '',
      surface: '',
      rawText: line.rawText,
      endTime
    });

    const timestampKey = timedLyricGroupKey(line.time);
    if (searchableTimestamps.has(timestampKey)) {
      duplicateTimestampLineCount += 1;
    }

    searchableTimestamps.add(timestampKey);
    if (!indexableLines.has(line)) {
      continue;
    }

    // ADR-0017：入库前挡下非歌词 token（标点/符号/空格/长音符）
    const tokens = (tokenBatches[index] ?? []).filter(isLyricToken);
    for (let tokenIndex = 0; tokenIndex < tokens.length; tokenIndex += 1) {
      const token = tokens[tokenIndex];
      records.push({
        songId,
        lineIndex: index,
        time: line.time,
        tokenIndex,
        base: token.base,
        surface: token.surface,
        rawText: line.rawText,
        reading: token.reading,
        pos: token.pos,
        lang: token.lang,
        endTime
      });
    }
  }

  return {
    records,
    duplicateTimestampLineCount
  };
}

export async function prepareBatchForCommit(
  db: Database.Database,
  batch: SongState[],
  circuit: DriveCircuit,
  options: { processConcurrency: number; jaDictKind: string; zhDictKind: string }
): Promise<PreparedSongResult[]> {
  const parsedBatch = await mapWithConcurrency(batch, options.processConcurrency, (song) =>
    parseSongForIndex(song, circuit)
  );

  const okParsed = parsedBatch.filter((parsed) => parsed.ok);
  // ADR-0010：入库期先按正文行（排除同时间戳译文行）做歌曲级主语种判定，行级路由随行携带 context。
  const contextBySong = new Map<string, LanguageContext>();
  for (const parsed of okParsed) {
    const primaryLines = classifyTimedLyricLines(parsed.lines).text;
    contextBySong.set(parsed.song.songId, {
      songPrimary: detectSongPrimaryLanguage(primaryLines.map((line) => line.rawText))
    });
  }
  const routeFor = (songId: string, text: string): LanguageCode | null =>
    detectLanguage(text, contextBySong.get(songId));

  const allKeys = [
    ...new Set(
      okParsed.flatMap((parsed) =>
        parsed.lines.flatMap((line) => {
          const route = routeFor(parsed.song.songId, line.rawText);
          if (!isIndexedNlpLanguage(route)) {
            return [];
          }
          const key = lineTokenKey(
            line.rawText,
            route,
            dictKindForRoute(route, options.jaDictKind, options.zhDictKind)
          );
          return key ? [key] : [];
        })
      )
    )
  ];
  const cache = readLineTokenCache(db, allKeys);

  return parsedBatch.map((parsed) => {
    if (!parsed.ok) {
      return parsed;
    }
    const context = contextBySong.get(parsed.song.songId) ?? {};
    const tokensPerLine = parsed.lines.map((line) => {
      const route = detectLanguage(line.rawText, context);
      if (!isIndexedNlpLanguage(route)) {
        return [] as Token[];
      }
      const key = lineTokenKey(line.rawText, route, dictKindForRoute(route, options.jaDictKind, options.zhDictKind));
      if (!key) {
        return [] as Token[];
      }
      const cached = cache.get(key);
      if (cached) {
        return cached;
      }
      return route === DEFAULT_ROUTE_LANGUAGE ? tokenizeFallback(line.rawText, context) : ([] as Token[]);
    });
    const { records, duplicateTimestampLineCount } = buildRecordsFromTokens(
      parsed.song.songId,
      parsed.lines,
      tokensPerLine
    );
    return {
      ok: true as const,
      song: parsed.song,
      records,
      invalidLineCount: parsed.invalidLineCount,
      duplicateTimestampLineCount
    };
  });
}

export function upsertWithDb(db: Database.Database, records: IndexRecord[]): void {
  if (records.length === 0) {
    return;
  }

  const lineMap = new Map<string, IndexRecord[]>();
  for (const record of records) {
    const key = `${record.songId}|${record.lineIndex}|${record.time}|${record.rawText}`;
    const lines = lineMap.get(key) ?? [];
    lines.push(record);
    lineMap.set(key, lines);
  }

  const insertLine = db.prepare(`
    INSERT INTO song_lyrics (song_id, timestamp, original_text, media_kind, end_sec)
    VALUES (?, ?, ?, ?, ?)
  `);

  const insertToken = db.prepare(`
    INSERT INTO lyric_tokens (lyric_id, token_index, surface, reading, base_form, pos, lang)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  for (const [, tokenRecords] of lineMap) {
    const first = tokenRecords[0];
    const lineResult = insertLine.run(
      first.songId,
      first.time,
      first.rawText,
      mediaKindOfSongId(first.songId),
      first.endTime ?? null
    );
    const lyricId = Number(lineResult.lastInsertRowid);

    const sortedTokens = tokenRecords
      .filter(
        (tokenRecord) =>
          typeof tokenRecord.tokenIndex === 'number' &&
          isIndexedNlpLanguage(tokenRecord.lang ?? DEFAULT_ROUTE_LANGUAGE) &&
          tokenRecord.base.trim().length > 0 &&
          tokenRecord.surface.trim().length > 0
      )
      .sort((left, right) => (left.tokenIndex ?? 0) - (right.tokenIndex ?? 0));

    sortedTokens.forEach((tokenRecord, index) => {
      insertToken.run(
        lyricId,
        index,
        tokenRecord.surface,
        tokenRecord.reading ?? null,
        tokenRecord.base,
        tokenRecord.pos ?? null,
        tokenRecord.lang ?? DEFAULT_ROUTE_LANGUAGE
      );
    });
  }
}
