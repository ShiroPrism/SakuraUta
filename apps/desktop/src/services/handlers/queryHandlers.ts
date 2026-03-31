import type { IncomingMessage, ServerResponse } from 'node:http';
import type { SearchApiResponse } from '../searchEngine.js';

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
