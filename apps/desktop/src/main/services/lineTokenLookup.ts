import type Database from 'better-sqlite3';
import { TOKEN_LEARNING_NLP_LANGUAGES, isTokenLearningNlpLanguage } from '@okashi/core';
import type { LanguageCode } from '@okashi/nlp';

export interface LyricRow {
  id: number;
  time: number;
  raw_text: string;
}

export type SchemaDb = Database.Database;

export interface LearningLineTokenRow {
  tokenIndex: number;
  surface: string;
  baseForm: string;
  reading: string | null;
  pos: string | null;
  lang: LanguageCode;
}

/**
 * 找与请求时间最近的歌词行时间。
 *
 * 正常播放路径传的是精确行时间；这里额外兜住「调用方时间落在两行之间」的场景，
 * 不扩大同时间戳分组的容差。
 */
export function findNearestLineTime(db: SchemaDb, songId: string, time: number): number | null {
  const row = db
    .prepare(
      `
        SELECT timestamp AS time
        FROM song_lyrics
        WHERE song_id = ?
        ORDER BY ABS(timestamp - ?) ASC, timestamp ASC
        LIMIT 1
      `
    )
    .get(songId, time) as { time: number } | undefined;

  return row ? Number(row.time) : null;
}

/** 取同一时间戳组的歌词行；0.005s 只用于吸收浮点误差，不承担找行职责。 */
export function findLineRowsAtTime(db: SchemaDb, songId: string, lineTime: number): LyricRow[] {
  return db
    .prepare(
      `
        SELECT id, timestamp AS time, original_text AS raw_text
        FROM song_lyrics
        WHERE song_id = ? AND ABS(timestamp - ?) < 0.005
        ORDER BY id ASC
        LIMIT 8
      `
    )
    .all(songId, lineTime) as LyricRow[];
}

/**
 * 同一时间戳组内挑正文与译文。
 *
 * 与 `classifyTimedLyricLines` 一致：查询已按 `id ASC` 恢复入库顺序；组内第 1 条
 * 固定为正文、其余全部是译文。`translationRow` 保留既有的“第 2 条”单值形状
 * （`handleLineTokens` 一次只展示一条译文），但正文绝不再按假名重新挑选。
 */
export function selectJapaneseAndTranslationRows(rows: LyricRow[]): {
  japaneseRow: LyricRow;
  translationRow?: LyricRow;
} {
  if (rows.length === 0) {
    throw new Error('selectJapaneseAndTranslationRows requires at least one row');
  }

  return { japaneseRow: rows[0], translationRow: rows[1] };
}

/**
 * 空白过渡行（LRC 中常用于停顿）没有可学习的当前句。
 *
 * `/api/line-tokens` 必须把它当作“无结果”，而不是返回
 * `rawText: '' + tokens: []` 的空壳 —— 后者会让分词面板渲染一张空白当前句卡片。
 */
export function hasTokenizableLineText(rawText: string): boolean {
  return rawText.trim().length > 0;
}

/**
 * `handleLineTokens` 实际使用的完整定位路径：找最近行 → 取同时间戳组 → 选日文/译文。
 *
 * 保持为纯 DB 查询，便于环境无关测试直接钉住生产路径，而不必拉起 Electron 或全局服务状态。
 */
export function resolveLineTokenRows(
  db: SchemaDb,
  songId: string,
  time: number
): { lineTime: number; japaneseRow: LyricRow; translationRow?: LyricRow } | null {
  const lineTime = findNearestLineTime(db, songId, time);
  if (lineTime === null) {
    return null;
  }

  const rows = findLineRowsAtTime(db, songId, lineTime);
  if (rows.length === 0) {
    return null;
  }

  return {
    lineTime,
    ...selectJapaneseAndTranslationRows(rows)
  };
}

/**
 * 读取词形学习面（ja / en）的入库 token；ko / zh 保持“只搜索、不展示词卡”。
 *
 * 行语言仍是**句级路由**（决定 ja/en 学习面是否开放），但 token 语言按词元自身
 * 语言读取：ja 行可能包含 en token（混合行），en 行也只由 en token 组成。
 * 过滤 `unknown` 兜底残留的口径与旧版 `/api/line-tokens` 相同；纯查询、无副作用。
 */
export function readLearningLineTokenRows(
  db: SchemaDb,
  lyricId: number,
  language: LanguageCode | null
): LearningLineTokenRow[] {
  if (!isTokenLearningNlpLanguage(language)) {
    return [];
  }

  const langPlaceholders = TOKEN_LEARNING_NLP_LANGUAGES.map(() => '?').join(', ');
  return (
    db
      .prepare(
        `
          SELECT token_index AS tokenIndex, surface, base_form AS baseForm, reading, pos, lang
          FROM lyric_tokens
          WHERE lyric_id = ?
            AND lang IN (${langPlaceholders})
            AND (pos IS NULL OR pos != 'unknown')
          ORDER BY token_index ASC
        `
      )
      .all(lyricId, ...TOKEN_LEARNING_NLP_LANGUAGES) as LearningLineTokenRow[]
  ).map((row) => ({
    ...row,
    tokenIndex: Number(row.tokenIndex)
  }));
}
