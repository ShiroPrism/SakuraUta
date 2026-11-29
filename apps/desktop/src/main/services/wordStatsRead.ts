import type Database from 'better-sqlite3';
import { isRemoteSongId } from '@okashi/core';
import {
  SqliteSearchService,
  type WordStatsOptions,
  type WordStatsPosFilter,
  type WordStatsResult,
  type WordStatsSort
} from '@okashi/search';
import type { WordStatsLanguage, WordStatsScope } from '@shared/types/wordStats.js';

export type WordStatsReadResult = WordStatsResult;

export interface WordStatsReadRequest {
  lang?: WordStatsLanguage;
  posFilter: WordStatsPosFilter;
  scope: WordStatsScope;
  songIds: string[];
  excludeRemote?: boolean;
  limit?: number;
  offset?: number;
  sort: WordStatsSort;
  initial?: string;
  singleOnly?: boolean;
}

const EMPTY_WORD_STATS: WordStatsReadResult = {
  entries: [],
  totalSongs: 0,
  totalCount: 0,
  totalWords: 0,
  matchedWords: 0,
  hasMore: false
};

interface CachedScopedWordStats {
  result: WordStatsResult;
  cacheToken: string;
}

const SCOPED_CACHE_LIMIT = 2;
const scopedCaches: Record<'playlist' | 'media', Map<string, CachedScopedWordStats>> = {
  playlist: new Map(),
  media: new Map()
};

/** 派生表版本键：schema 与 built_at 任一变化都必须换缓存。 */
function readWordStatsCacheToken(db: Database.Database): string | null {
  try {
    const row = db.prepare('SELECT schema_version, built_at FROM word_stats_meta WHERE id = 1').get() as
      { schema_version: number | bigint; built_at: number | bigint } | undefined;
    if (!row) {
      return null;
    }
    return `${Number(row.schema_version)}:${Number(row.built_at)}`;
  } catch {
    return null;
  }
}

function cacheKey(input: {
  dbPath: string;
  scope: 'playlist' | 'media';
  lang: string;
  posFilter: string;
  sort: string;
  initial: string;
  singleOnly: boolean;
  excludeRemote: boolean;
  songIds: string[];
  songId: string;
  cacheToken: string;
}): string {
  const songKey = input.scope === 'playlist' ? [...input.songIds].sort().join('\u001f') : input.songId;
  return [
    input.dbPath,
    input.scope,
    input.lang,
    input.posFilter,
    input.sort,
    input.initial,
    input.singleOnly ? '1' : '0',
    input.excludeRemote ? '1' : '0',
    songKey,
    input.cacheToken
  ].join('\u0000');
}

function rememberScopedResult(
  cache: Map<string, CachedScopedWordStats>,
  key: string,
  value: CachedScopedWordStats
): void {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > SCOPED_CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    cache.delete(oldest);
  }
}

/** 全量结果只聚合一次；分页只切片并重算 hasMore。 */
function pageScopedResult(result: WordStatsResult, request: WordStatsReadRequest): WordStatsResult {
  const rawLimit = request.limit;
  const limit =
    typeof rawLimit === 'number' && Number.isFinite(rawLimit) ? (rawLimit > 0 ? Math.floor(rawLimit) : 0) : 500;
  if (limit === 0) {
    return { ...result, hasMore: false };
  }
  const offset =
    typeof request.offset === 'number' && Number.isFinite(request.offset) && request.offset > 0
      ? Math.floor(request.offset)
      : 0;
  const entries = result.entries.slice(offset, offset + limit);
  return {
    ...result,
    entries,
    hasMore: offset + entries.length < result.matchedWords
  };
}

/** 只读统计的查询核心；worker 与单元测试共用这一处。 */
export async function executeWordStatsRead(
  db: Database.Database,
  dbPath: string,
  request: WordStatsReadRequest
): Promise<WordStatsReadResult> {
  const excludeRemote = request.excludeRemote === true;
  let songIds: string[] = [];

  if (request.scope === 'playlist') {
    songIds = [...new Set(request.songIds.map((id) => id.trim()).filter((id) => id.length > 0))];
    if (excludeRemote) {
      songIds = songIds.filter((id) => !isRemoteSongId(id));
    }
    // 空播放队列必须是空结果；不能让 @okashi/search 把“无过滤条件”解释成全曲库。
    if (songIds.length === 0) {
      return EMPTY_WORD_STATS;
    }
  } else if (request.scope === 'media') {
    const songId = request.songIds[0]?.trim() ?? '';
    if (excludeRemote && isRemoteSongId(songId)) {
      return EMPTY_WORD_STATS;
    }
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
  const query = {
    lang: request.lang,
    posFilter: request.posFilter,
    songIds: songIds.length > 0 ? songIds : undefined,
    excludeRemote,
    sort: request.sort,
    initial: request.initial,
    singleOnly: request.singleOnly
  } satisfies WordStatsOptions;

  if (request.scope === 'library') {
    return service.wordStats({
      ...query,
      limit: request.limit,
      offset: request.offset
    });
  }

  const cacheToken = readWordStatsCacheToken(db);
  if (cacheToken === null) {
    // 让 search 层按统一错误模型抛 not_ready，而不是在这里造第二种错误。
    return service.wordStats({
      ...query,
      limit: request.limit,
      offset: request.offset
    });
  }

  const scope = request.scope;
  const cache = scopedCaches[scope];
  const key = cacheKey({
    dbPath,
    scope,
    lang: request.lang ?? 'ja',
    posFilter: request.posFilter,
    sort: request.sort,
    initial: request.initial?.trim() ?? '',
    singleOnly: Boolean(request.singleOnly),
    excludeRemote,
    songIds,
    songId: songIds[0] ?? '',
    cacheToken
  });

  const cached = cache.get(key);
  if (cached) {
    rememberScopedResult(cache, key, cached);
    return pageScopedResult(cached.result, request);
  }

  const full = await service.wordStats({ ...query, limit: 0, offset: 0 });
  rememberScopedResult(cache, key, { result: full, cacheToken });
  return pageScopedResult(full, request);
}

/** 仅供测试/诊断：清空 scoped 缓存，避免临时库路径复用造成串数据。 */
export function clearWordStatsScopedCache(): void {
  scopedCaches.playlist.clear();
  scopedCaches.media.clear();
}
