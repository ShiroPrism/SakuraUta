import type { IncomingMessage, ServerResponse } from 'node:http';
import { toRomajiFromKana } from '@okashi/jp-nlp';
import type { WordStatsOptions, WordStatsPosFilter, WordStatsResult } from '@okashi/search';
import type { SearchApiResponse } from '../services/searchEngine.js';
import type { WordStatsApiEntry, WordStatsApiResponse } from '@shared/types/wordStats.js';

const WORD_STATS_POS_FILTERS: ReadonlySet<string> = new Set<string>([
  'content',
  'noun',
  'verb',
  'adjective',
  'adverb',
  'all'
]);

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
  const posParam = url.searchParams.get('pos') ?? '';
  const posFilter = (WORD_STATS_POS_FILTERS.has(posParam) ? posParam : 'content') as WordStatsPosFilter;

  // 播放列表范围：前端必须附 songIds（逗号分隔）；为空直接返回空结果。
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

    const entries: WordStatsApiEntry[] = result.entries.map((entry) => ({
      word: entry.word,
      reading: entry.reading,
      romaji: entry.reading ? toRomajiFromKana(entry.reading) : '',
      pos: entry.pos,
      count: entry.count,
      percentage: result.totalCount > 0 ? entry.count / result.totalCount : 0
    }));

    const payload: WordStatsApiResponse = {
      entries,
      totalCount: result.totalCount,
      totalWords: result.totalWords
    };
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

export async function handleDictionaryRequest(
  req: IncomingMessage,
  res: ServerResponse,
  handleDictionaryLookup: (term: string) => Promise<{ term: string; glosses: string[] }>
): Promise<boolean> {
  if (!req.url?.startsWith('/api/dict')) {
    return false;
  }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const term = url.searchParams.get('term') || '';

  try {
    const payload = await handleDictionaryLookup(term);
    res.writeHead(200);
    res.end(JSON.stringify(payload));
  } catch (error) {
    console.error('Dictionary lookup error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Dictionary lookup failed' }));
  }

  return true;
}
