import type { IncomingMessage, ServerResponse } from 'node:http';
import type { WordStatsOptions, WordStatsResult } from '@okashi/search';
import type { SearchApiResponse } from '../services/searchEngine.js';
import { resolveWordStatsPosFilter, toWordStatsApiResponse } from '../usecases/wordStats.js';
import type { WordStatsApiResponse } from '@shared/types/wordStats.js';

export async function handleWordStatsRequest(
  req: IncomingMessage,
  res: ServerResponse,
  getWordStats: (options: WordStatsOptions) => Promise<WordStatsResult>
): Promise<boolean> {
  if (!req.url?.startsWith('/api/word-stats')) {
    return false;
  }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const scope = url.searchParams.get('scope') ?? 'library';
  const posFilter = resolveWordStatsPosFilter(url.searchParams.get('pos'));

  const songIds =
    scope === 'playlist'
      ? [
          ...new Set(
            (url.searchParams.get('songIds') ?? '')
              .split(',')
              .map((id) => id.trim())
              .filter((id) => id.length > 0)
          )
        ]
      : [];

  if (scope === 'playlist' && songIds.length === 0) {
    res.writeHead(200);
    res.end(JSON.stringify({ entries: [], totalCount: 0, totalWords: 0 }));
    return true;
  }

  const limitParam = url.searchParams.get('limit');
  const parsedLimit = limitParam === null ? Number.NaN : Number.parseInt(limitParam, 10);

  try {
    const result = await getWordStats({
      posFilter,
      songIds: songIds.length > 0 ? songIds : undefined,
      limit: Number.isNaN(parsedLimit) ? undefined : parsedLimit
    });

    const payload: WordStatsApiResponse = toWordStatsApiResponse(result);
    res.writeHead(200);
    res.end(JSON.stringify(payload));
  } catch (error) {
    console.error('Word stats error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Word stats failed' }));
  }

  return true;
}

export async function handleSearchRequest(
  req: IncomingMessage,
  res: ServerResponse,
  handleSearch: (word: string) => Promise<SearchApiResponse>
): Promise<boolean> {
  if (!req.url?.startsWith('/api/search')) {
    return false;
  }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const word = url.searchParams.get('word') || '';

  try {
    const results = await handleSearch(word);
    res.writeHead(200);
    res.end(JSON.stringify(results));
  } catch (error) {
    console.error('Search error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Search failed' }));
  }

  return true;
}
