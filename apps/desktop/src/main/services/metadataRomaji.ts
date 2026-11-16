import type Database from 'better-sqlite3';
import { FULL_LEARNING_NLP_LANGUAGE } from '@okashi/core';
import { buildPerTokenRomajiText, toRomajiFromKana } from '@okashi/nlp';
import type { TokenDetail } from '@shared/types/tokenization.js';

import { SONG_LINES_SQL } from './songLinesQuery.js';

export interface PerTokenLineData {
  romajiText?: string;
  tokens: TokenDetail[];
}

/**
 * 歌词元信息面板的逐行数据：句级罗马音 + 词元。
 *
 * 罗马音必须按 `lyric_tokens` 的 token 边界整词转换，与 `/api/line-tokens` 同源；
 * **不是**滚动歌词的逐假名单位口径（ADR-0033）。词元与罗马音出自同一次整首读取，
 * 不另开查询。
 *
 * 只读、纯查询：调用方负责连接生命周期。没有入库 token 的行不产生条目，
 * 避免静默退回另一套口径。
 */
export function readPerTokenDataByTime(db: Database.Database, songId: string): Record<string, PerTokenLineData> {
  const rows = db.prepare(SONG_LINES_SQL).all(songId) as Array<{ id: number; time: number }>;
  if (rows.length === 0) {
    return {};
  }

  const lyricIds = rows.map((row) => row.id);
  const placeholders = lyricIds.map(() => '?').join(', ');
  const tokenRows = db
    .prepare(
      `
        SELECT lyric_id, token_index, surface, base_form, reading, pos
        FROM lyric_tokens
        WHERE lyric_id IN (${placeholders})
          AND lang = ?
          AND (pos IS NULL OR pos != 'unknown')
        ORDER BY lyric_id ASC, token_index ASC
      `
    )
    .all(...lyricIds, FULL_LEARNING_NLP_LANGUAGE) as Array<{
    lyric_id: number;
    token_index: number;
    surface: string;
    base_form: string;
    reading: string | null;
    pos: string | null;
  }>;

  const tokensByLyricId = new Map<number, TokenDetail[]>();
  for (const token of tokenRows) {
    const reading = token.reading ?? undefined;
    const list = tokensByLyricId.get(token.lyric_id) ?? [];
    list.push({
      surface: token.surface,
      base: token.base_form,
      reading,
      pos: token.pos ?? undefined,
      romaji: reading ? toRomajiFromKana(reading) : undefined
    });
    tokensByLyricId.set(token.lyric_id, list);
  }

  const dataByTime: Record<string, PerTokenLineData> = {};
  for (const row of rows) {
    const tokens = tokensByLyricId.get(row.id);
    if (!tokens || tokens.length === 0) {
      continue;
    }
    dataByTime[Number(row.time).toFixed(3)] = {
      romajiText: buildPerTokenRomajiText(tokens),
      tokens
    };
  }
  return dataByTime;
}
