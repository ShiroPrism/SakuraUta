import type { IncomingMessage, ServerResponse } from 'node:http';
import type { WordStatsOptions, WordStatsResult } from '@okashi/search';
import {
  SEARCH_PAGE_DEFAULT_HITS,
  SEARCH_PAGE_MAX_HITS,
  type SearchApiResponse,
  type SearchMode,
  type SearchPageRequest
} from '@shared/types/search.js';
import {
  resolveWordStatsLang,
  resolveWordStatsPosFilter,
  resolveWordStatsSort,
  toWordStatsApiResponse
} from '../usecases/wordStats.js';
import type { WordStatsApiResponse, WordStatsScope } from '@shared/types/wordStats.js';

const WORD_STATS_SCOPES: ReadonlySet<string> = new Set(['library', 'playlist', 'media']);
const MAX_MEDIA_SONG_ID_LENGTH = 1024;
const MAX_REQUEST_BODY_BYTES = 8 * 1024 * 1024;
const MAX_PLAYLIST_SONG_IDS = 50_000;

function hasControlCharacter(value: string): boolean {
  return [...value].some((character) => {
    const codePoint = character.codePointAt(0) ?? -1;
    return codePoint <= 31 || (codePoint >= 127 && codePoint <= 159);
  });
}

function emptyWordStatsResponse(): WordStatsApiResponse {
  return { entries: [], totalSongs: 0, totalCount: 0, totalWords: 0, hasMore: false };
}

function writeJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status);
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > MAX_REQUEST_BODY_BYTES) {
      return null;
    }
    chunks.push(buffer);
  }
  if (chunks.length === 0) {
    return {};
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function handleWordStatsRequest(
  req: IncomingMessage,
  res: ServerResponse,
  getWordStats: (options: WordStatsOptions, scope: WordStatsScope) => Promise<WordStatsResult>
): Promise<boolean> {
  if (!req.url?.startsWith('/api/word-stats')) {
    return false;
  }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const isPost = req.method === 'POST';
  if (!isPost && req.method !== 'GET') {
    writeJson(res, 405, { error: 'Method not allowed' });
    return true;
  }

  const body = isPost ? await readJsonBody(req) : {};
  if (body === null) {
    writeJson(res, 400, { error: 'Invalid JSON body' });
    return true;
  }

  const queryValue = (key: string): string | null => {
    if (isPost) {
      const value = body[key];
      return typeof value === 'string' ? value : null;
    }
    return url.searchParams.get(key);
  };

  const scope = queryValue('scope') ?? 'library';
  if (!WORD_STATS_SCOPES.has(scope)) {
    writeJson(res, 400, { error: 'Invalid word stats scope' });
    return true;
  }
  if (scope === 'media' && (isPost ? Array.isArray(body['songIds']) : url.searchParams.has('songIds'))) {
    writeJson(res, 400, { error: 'songIds is not valid for media scope' });
    return true;
  }

  const posFilter = resolveWordStatsPosFilter(queryValue('pos'));
  const sort = resolveWordStatsSort(queryValue('sort'), scope);
  const lang = resolveWordStatsLang(queryValue('lang'));

  let songIds: string[] = [];
  if (scope === 'playlist') {
    if (isPost) {
      const raw = body['songIds'];
      if (raw !== undefined && (!Array.isArray(raw) || !raw.every((value) => typeof value === 'string'))) {
        writeJson(res, 400, { error: 'Invalid songIds' });
        return true;
      }
      songIds = [
        ...new Set(((raw as string[] | undefined) ?? []).map((id) => id.trim()).filter((id) => id.length > 0))
      ];
    } else {
      songIds = [
        ...new Set(
          (url.searchParams.get('songIds') ?? '')
            .split(',')
            .map((id) => id.trim())
            .filter((id) => id.length > 0)
        )
      ];
    }
    if (songIds.length > MAX_PLAYLIST_SONG_IDS) {
      writeJson(res, 413, { error: '播放队列过长，无法统计' });
      return true;
    }
  }

  const rawSongIds = isPost
    ? typeof body['songId'] === 'string'
      ? [body['songId'] as string]
      : []
    : url.searchParams.getAll('songId');
  const rawSongId = rawSongIds[0] ?? null;
  let mediaSongId: string | undefined;
  if (scope === 'media') {
    if (rawSongIds.length !== 1) {
      writeJson(res, 400, { error: 'Invalid media songId' });
      return true;
    }
    const normalizedSongId = rawSongId?.trim() ?? '';
    if (
      !normalizedSongId ||
      normalizedSongId.length > MAX_MEDIA_SONG_ID_LENGTH ||
      hasControlCharacter(normalizedSongId)
    ) {
      writeJson(res, 400, { error: 'Invalid media songId' });
      return true;
    }
    mediaSongId = normalizedSongId;
  } else if (rawSongId !== null) {
    writeJson(res, 400, { error: 'songId is only valid for media scope' });
    return true;
  }

  if (scope === 'playlist' && songIds.length === 0) {
    writeJson(res, 200, emptyWordStatsResponse());
    return true;
  }

  const limitParam = isPost ? body['limit'] : url.searchParams.get('limit');
  const parsedLimit =
    typeof limitParam === 'number'
      ? limitParam
      : typeof limitParam === 'string'
        ? Number.parseInt(limitParam, 10)
        : Number.NaN;
  const offsetParam = isPost ? body['offset'] : url.searchParams.get('offset');
  const parsedOffset =
    typeof offsetParam === 'number'
      ? offsetParam
      : typeof offsetParam === 'string'
        ? Number.parseInt(offsetParam, 10)
        : Number.NaN;

  try {
    const result = await getWordStats(
      {
        lang,
        posFilter,
        songIds: mediaSongId ? [mediaSongId] : songIds.length > 0 ? songIds : undefined,
        sort,
        limit: Number.isNaN(parsedLimit) ? undefined : parsedLimit,
        offset: Number.isNaN(parsedOffset) ? undefined : parsedOffset
      },
      scope as WordStatsScope
    );

    const payload: WordStatsApiResponse = toWordStatsApiResponse(result);
    writeJson(res, 200, payload);
  } catch (error) {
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

  try {
    const results = await handleSearch(word, mode, { cursor, limit });
    res.writeHead(200);
    res.end(JSON.stringify(results));
  } catch (error) {
    console.error('Search error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Search failed' }));
  }

  return true;
}
