import type Database from 'better-sqlite3';
import { SqliteSearchService, type WordStatsPosFilter, type WordStatsResult, type WordStatsSort } from '@okashi/search';
import type { WordStatsLanguage, WordStatsScope } from '@shared/types/wordStats.js';

export interface WordStatsReadRequest {
  lang?: WordStatsLanguage;
  posFilter: WordStatsPosFilter;
  scope: WordStatsScope;
  songIds: string[];
  limit?: number;
  offset?: number;
  sort: WordStatsSort;
}

const EMPTY_WORD_STATS: WordStatsResult = {
  entries: [],
  totalSongs: 0,
  totalCount: 0,
  totalWords: 0,
  hasMore: false
};

/** 只读统计的查询核心；worker 与单元测试共用这一处。 */
export async function executeWordStatsRead(
  db: Database.Database,
  dbPath: string,
  request: WordStatsReadRequest
): Promise<WordStatsResult> {
  let songIds: string[] = [];

  if (request.scope === 'playlist') {
    songIds = [...new Set(request.songIds.map((id) => id.trim()).filter((id) => id.length > 0))];
    // 空播放队列必须是空结果；不能让 @okashi/search 把“无过滤条件”解释成全曲库。
    if (songIds.length === 0) {
      return EMPTY_WORD_STATS;
    }
  } else if (request.scope === 'media') {
    const songId = request.songIds[0]?.trim() ?? '';
    // media 只信实际 song_lyrics 行：renderer 传来的 songId 不能凭空扩大统计面。
    // 没有投影行/没有歌词时返回空结果（HTTP 200），由界面展示“无歌词”空态。
    const hasLyrics =
      Boolean(songId) && Boolean(db.prepare('SELECT 1 FROM song_lyrics WHERE song_id = ? LIMIT 1').get(songId));
    if (!hasLyrics) {
      return EMPTY_WORD_STATS;
    }
    songIds = [songId];
  }

  const service = new SqliteSearchService({ dbPath, database: db });
  return service.wordStats({
    lang: request.lang,
    posFilter: request.posFilter,
    songIds: songIds.length > 0 ? songIds : undefined,
    limit: request.limit,
    offset: request.offset,
    sort: request.sort
  });
}
