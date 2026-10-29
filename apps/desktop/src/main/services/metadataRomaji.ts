import type Database from 'better-sqlite3';
import { buildPerTokenRomajiText, type DisplayToken } from '@okashi/jp-nlp';

import { SONG_LINES_SQL } from './songLinesQuery.js';

/**
 * 歌词元信息面板的句级罗马音：按 `lyric_tokens` 的 token 边界整词转换，
 * 与 `/api/line-tokens` 同源；**不是**滚动歌词的逐假名单位口径（ADR-0033）。
 *
 * 只读、纯查询：调用方负责连接生命周期。没有入库 token 的行不生成罗马音，
 * 避免静默退回另一套口径。
 */
export function readPerTokenRomajiByTime(db: Database.Database, songId: string): Record<string, string> {
  const rows = db.prepare(SONG_LINES_SQL).all(songId) as Array<{ id: number; time: number }>;
  if (rows.length === 0) {
    return {};
  }

  const lyricIds = rows.map((row) => row.id);
  const placeholders = lyricIds.map(() => '?').join(', ');
  const tokenRows = db
    .prepare(
      `
        SELECT lyric_id, token_index, surface, reading
        FROM lyric_tokens
        WHERE lyric_id IN (${placeholders})
          AND (pos IS NULL OR pos != 'unknown')
        ORDER BY lyric_id ASC, token_index ASC
      `
    )
    .all(...lyricIds) as Array<{
    lyric_id: number;
    token_index: number;
    surface: string;
    reading: string | null;
  }>;

  const tokensByLyricId = new Map<number, DisplayToken[]>();
  for (const token of tokenRows) {
    const list = tokensByLyricId.get(token.lyric_id) ?? [];
    list.push({
      surface: token.surface,
      reading: token.reading ?? undefined
    });
    tokensByLyricId.set(token.lyric_id, list);
  }

  const romajiByTime: Record<string, string> = {};
  for (const row of rows) {
    const tokens = tokensByLyricId.get(row.id);
    if (!tokens || tokens.length === 0) {
      continue;
    }
    const romaji = buildPerTokenRomajiText(tokens);
    if (romaji) {
      romajiByTime[Number(row.time).toFixed(3)] = romaji;
    }
  }
  return romajiByTime;
}
