import type { IncomingMessage, ServerResponse } from 'node:http';
import type { WordStatsOptions, WordStatsPosFilter, WordStatsResult, WordStatsSort } from '@okashi/search';
import {
  SEARCH_PAGE_DEFAULT_HITS,
  SEARCH_PAGE_MAX_HITS,
  type SearchApiResponse,
  type SearchMode,
  type SearchPageRequest
} from '@shared/types/search.js';
import {
  WORD_STATS_LANGUAGES,
  WORD_STATS_POS_FILTERS,
  WORD_STATS_SORTS,
  resolveWordStatsLang,
  resolveWordStatsInitial,
  resolveWordStatsSort,
  resolveWordStatsSingleOnly,
  toWordStatsApiResponse
} from '../usecases/wordStats.js';
import { parseJsonObjectBody } from './httpBody.js';
import type { WordStatsApiResponse, WordStatsScope } from '@shared/types/wordStats.js';

const WORD_STATS_SCOPES: ReadonlySet<string> = new Set(['library', 'playlist', 'media']);
const MAX_MEDIA_SONG_ID_LENGTH = 1024;
const MAX_PLAYLIST_SONG_IDS = 50_000;
const WORD_STATS_LIMIT_DEFAULT = 500;
const WORD_STATS_LIMIT_MAX = 1000;

type WordStatsLookupOptions = Omit<WordStatsOptions, 'posFilter' | 'sort'> & {
  posFilter: WordStatsPosFilter;
  sort: WordStatsSort;
  initial?: string;
  singleOnly?: boolean;
};

function hasControlCharacter(value: string): boolean {
  return [...value].some((character) => {
    const codePoint = character.codePointAt(0) ?? -1;
    return codePoint <= 31 || (codePoint >= 127 && codePoint <= 159);
  });
}

function emptyWordStatsResponse(): WordStatsApiResponse {
  return { entries: [], totalSongs: 0, totalCount: 0, totalWords: 0, matchedWords: 0, hasMore: false };
}

function writeJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status);
  res.end(JSON.stringify(payload));
}

export async function handleWordStatsRequest(
  req: IncomingMessage,
  res: ServerResponse,
  getWordStats: (options: WordStatsLookupOptions, scope: WordStatsScope) => Promise<WordStatsResult>
): Promise<boolean> {
  if (!req.url?.startsWith('/api/word-stats')) {
    return false;
  }

  if (req.method !== 'POST') {
    writeJson(res, 405, { error: 'Method not allowed' });
    return true;
  }

  const body = await parseJsonObjectBody(req);
  if (body === null) {
    writeJson(res, 400, { error: 'Invalid JSON body' });
    return true;
  }

  const scopeValue = body['scope'];
  if (typeof scopeValue !== 'string' || !WORD_STATS_SCOPES.has(scopeValue)) {
    writeJson(res, 400, { error: 'Invalid word stats scope' });
    return true;
  }
  const scope = scopeValue as WordStatsScope;

  const posValue = body['pos'];
  if (typeof posValue !== 'string' || !WORD_STATS_POS_FILTERS.has(posValue)) {
    writeJson(res, 400, { error: 'Invalid word stats pos' });
    return true;
  }

  const rawLang = body['lang'];
  if (rawLang !== undefined && (typeof rawLang !== 'string' || !WORD_STATS_LANGUAGES.has(rawLang))) {
    writeJson(res, 400, { error: 'Invalid word stats lang' });
    return true;
  }
  const lang = resolveWordStatsLang(rawLang ?? null);

  const rawSort = body['sort'];
  if (rawSort !== undefined && (typeof rawSort !== 'string' || !WORD_STATS_SORTS.has(rawSort))) {
    writeJson(res, 400, { error: 'Invalid word stats sort' });
    return true;
  }
  const sort = resolveWordStatsSort(rawSort ?? null, scope);

  const rawInitial = body['initial'];
  if (rawInitial !== undefined && typeof rawInitial !== 'string') {
    writeJson(res, 400, { error: 'Invalid word stats initial' });
    return true;
  }
  const initial = resolveWordStatsInitial(lang, rawInitial);
  if (typeof rawInitial === 'string' && rawInitial.trim() && initial === null) {
    writeJson(res, 400, { error: 'Invalid word stats initial' });
    return true;
  }

  const rawSingleOnly = body['singleOnly'];
  if (rawSingleOnly !== undefined && typeof rawSingleOnly !== 'boolean') {
    writeJson(res, 400, { error: 'Invalid word stats singleOnly' });
    return true;
  }
  const singleOnly = resolveWordStatsSingleOnly(rawSingleOnly);

  const rawLimit = body['limit'];
  if (
    rawLimit !== undefined &&
    (typeof rawLimit !== 'number' || !Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > WORD_STATS_LIMIT_MAX)
  ) {
    writeJson(res, 400, { error: 'Invalid word stats limit' });
    return true;
  }
  const limit = typeof rawLimit === 'number' ? rawLimit : WORD_STATS_LIMIT_DEFAULT;

  const rawOffset = body['offset'];
  if (rawOffset !== undefined && (typeof rawOffset !== 'number' || !Number.isInteger(rawOffset) || rawOffset < 0)) {
    writeJson(res, 400, { error: 'Invalid word stats offset' });
    return true;
  }
  const offset = typeof rawOffset === 'number' ? rawOffset : 0;

  const rawSongIds = body['songIds'];
  if (scope !== 'playlist' && rawSongIds !== undefined) {
    writeJson(res, 400, { error: 'songIds is only valid for playlist scope' });
    return true;
  }

  let songIds: string[] = [];
  if (scope === 'playlist') {
    if (
      rawSongIds !== undefined &&
      (!Array.isArray(rawSongIds) || !rawSongIds.every((value) => typeof value === 'string'))
    ) {
      writeJson(res, 400, { error: 'Invalid songIds' });
      return true;
    }
    songIds = [
      ...new Set(((rawSongIds as string[] | undefined) ?? []).map((id) => id.trim()).filter((id) => id.length > 0))
    ];
    if (songIds.some(hasControlCharacter)) {
      writeJson(res, 400, { error: 'Invalid songIds' });
      return true;
    }
    if (songIds.length > MAX_PLAYLIST_SONG_IDS) {
      writeJson(res, 413, { error: '播放队列过长，无法统计' });
      return true;
    }
  }

  const rawMediaSongId = body['songId'];
  let mediaSongId: string | undefined;
  if (scope === 'media') {
    if (typeof rawMediaSongId !== 'string') {
      writeJson(res, 400, { error: 'Invalid media songId' });
      return true;
    }
    const normalizedSongId = rawMediaSongId.trim();
    if (
      !normalizedSongId ||
      normalizedSongId.length > MAX_MEDIA_SONG_ID_LENGTH ||
      hasControlCharacter(normalizedSongId)
    ) {
      writeJson(res, 400, { error: 'Invalid media songId' });
      return true;
    }
    mediaSongId = normalizedSongId;
  } else if (rawMediaSongId !== undefined) {
    writeJson(res, 400, { error: 'songId is only valid for media scope' });
    return true;
  }

  if (scope === 'playlist' && songIds.length === 0) {
    writeJson(res, 200, emptyWordStatsResponse());
    return true;
  }

  try {
    const result = await getWordStats(
      {
        lang,
        posFilter: posValue as WordStatsPosFilter,
        songIds: mediaSongId ? [mediaSongId] : songIds.length > 0 ? songIds : undefined,
        sort,
        initial: initial ?? undefined,
        singleOnly,
        limit,
        offset
      },
      scope
    );

    const payload: WordStatsApiResponse = toWordStatsApiResponse(result);
    writeJson(res, 200, payload);
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === 'not_ready') {
      writeJson(res, 503, {
        error: '词频统计尚未准备好，请先重建索引',
        code: 'not_ready'
      });
      return true;
    }
    console.error('Word stats error:', error);
    writeJson(res, 500, { error: 'Word stats failed' });
  }

  return true;
}

export async function handleSearchRequest(
  req: IncomingMessage,
  res: ServerResponse,
  handleSearch: (word: string, mode: SearchMode, page?: SearchPageRequest) => Promise<SearchApiResponse>
): Promise<boolean> {
  if (!req.url?.startsWith('/api/search')) {
    return false;
  }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const word = url.searchParams.get('word') || '';
  const mode: SearchMode = url.searchParams.get('mode') === 'raw' ? 'raw' : 'vocabulary';
  const rawCursor = url.searchParams.get('cursor');
  const cursor = rawCursor && rawCursor.length > 0 ? rawCursor : undefined;
  const rawLimit = url.searchParams.get('limit');
  const parsedLimit = rawLimit === null ? Number.NaN : Number.parseInt(rawLimit, 10);
  const limit = Number.isNaN(parsedLimit)
    ? SEARCH_PAGE_DEFAULT_HITS
    : Math.min(SEARCH_PAGE_MAX_HITS, Math.max(1, parsedLimit));
  const rawMedia = url.searchParams.get('media');
  const mediaFilter = rawMedia === 'audio' || rawMedia === 'video' ? rawMedia : undefined;

  try {
    const results = await handleSearch(word, mode, {
      cursor,
      limit,
      ...(mediaFilter ? { mediaFilter } : {})
    });
    res.writeHead(200);
    res.end(JSON.stringify(results));
  } catch (error) {
    console.error('Search error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Search failed' }));
  }

  return true;
}
