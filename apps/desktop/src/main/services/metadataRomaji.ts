import type Database from 'better-sqlite3';
import { TOKEN_LEARNING_NLP_LANGUAGES } from '@okashi/core';
import {
  buildJapaneseTokenRomaji,
  buildKoreanPerTokenRomajiText,
  buildPerTokenRomajiText,
  romanizeKorean
} from '@okashi/nlp';
import type { TokenDetail } from '@shared/types/tokenization.js';

import { SONG_LINES_SQL } from './songLinesQuery.js';

export interface PerTokenLineData {
  romajiText?: string;
  tokens: TokenDetail[];
}

export interface LearningLineTokenLike {
  surface: string;
  baseForm: string;
  reading: string | null;
  pos: string | null;
  lang: string;
}

export function mapLearningTokenRowToDetail(token: LearningLineTokenLike): TokenDetail {
  const reading = token.reading ?? undefined;
  const romaji =
    token.lang === 'ja'
      ? buildJapaneseTokenRomaji({ surface: token.surface, reading })
      : token.lang === 'ko'
        ? romanizeKorean(token.surface) || undefined
        : undefined;
  return {
    surface: token.surface,
    base: token.baseForm,
    reading,
    pos: token.pos ?? undefined,
    romaji,
    lang: token.lang as TokenDetail['lang']
  };
}

export function buildPerTokenLineDataFromRows(
  tokenRows: ReadonlyArray<LearningLineTokenLike>
): PerTokenLineData | null {
  if (tokenRows.length === 0) {
    return null;
  }
  const tokens = tokenRows.map(mapLearningTokenRowToDetail);
  const japaneseTokens = tokens.filter((token) => token.lang === 'ja');
  const koreanTokens = tokens.filter((token) => token.lang === 'ko');
  const romajiText =
    japaneseTokens.length > 0
      ? buildPerTokenRomajiText(japaneseTokens)
      : koreanTokens.length > 0
        ? buildKoreanPerTokenRomajiText(koreanTokens) || undefined
        : undefined;
  return {
    romajiText,
    tokens
  };
}

/**
 * 歌词元信息面板的逐行数据：词元 + 日语句级罗马音。
 *
 * 罗马音必须按 `lyric_tokens` 的 token 边界整词转换，与 `/api/line-tokens` 同源；
 * **不是**滚动歌词的逐假名单位口径（ADR-0033）。词元与罗马音出自同一次整首读取，
 * 不另开查询。
 *
 * 词元覆盖词形学习面（ja / en / zh / ko）；罗马音只对日语 / 韩语 token 生成。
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
  const langPlaceholders = TOKEN_LEARNING_NLP_LANGUAGES.map(() => '?').join(', ');
  const tokenRows = db
    .prepare(
      `
        SELECT lyric_id, token_index, surface, base_form, reading, pos, lang
        FROM lyric_tokens
        WHERE lyric_id IN (${placeholders})
          AND lang IN (${langPlaceholders})
          AND (pos IS NULL OR pos != 'unknown')
        ORDER BY lyric_id ASC, token_index ASC
      `
    )
    .all(...lyricIds, ...TOKEN_LEARNING_NLP_LANGUAGES) as Array<{
    lyric_id: number;
    token_index: number;
    surface: string;
    base_form: string;
    reading: string | null;
    pos: string | null;
    lang: string;
  }>;

  const tokensByLyricId = new Map<number, LearningLineTokenLike[]>();
  for (const token of tokenRows) {
    const list = tokensByLyricId.get(token.lyric_id) ?? [];
    list.push({
      surface: token.surface,
      baseForm: token.base_form,
      reading: token.reading,
      pos: token.pos,
      lang: token.lang
    });
    tokensByLyricId.set(token.lyric_id, list);
  }

  const dataByTime: Record<string, PerTokenLineData> = {};
  for (const row of rows) {
    const lineData = buildPerTokenLineDataFromRows(tokensByLyricId.get(row.id) ?? []);
    if (lineData) {
      dataByTime[Number(row.time).toFixed(3)] = lineData;
    }
  }
  return dataByTime;
}
