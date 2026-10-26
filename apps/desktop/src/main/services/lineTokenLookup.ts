import type Database from 'better-sqlite3';

export interface LyricRow {
  id: number;
  time: number;
  raw_text: string;
}

export type SchemaDb = Database.Database;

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
