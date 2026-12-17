import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import {
  DictionaryImportError,
  type DictionaryImportSummary,
  type DictionaryInfo,
  type DictionaryLookupResult
} from '@okashi/dictionary';
import type { WordDetailResponse } from '@shared/types/tokenization.js';
import { buildLookupCandidates, buildWordDetailResponse } from '../services/dictionaryService.js';
import { parseJsonBody } from './httpBody.js';

function getUrl(req: IncomingMessage): URL {
  return new URL(req.url ?? '', `http://${req.headers.host}`);
}

export async function handleListDictionariesRequest(
  req: IncomingMessage,
  res: ServerResponse,
  list: () => Promise<DictionaryInfo[]>
): Promise<boolean> {
  if (req.url !== '/api/dictionaries' || req.method !== 'GET') {
    return false;
  }

  try {
    const dictionaries = await list();
    res.writeHead(200);
    res.end(JSON.stringify({ dictionaries }));
  } catch (error) {
    console.error('List dictionaries error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'List dictionaries failed' }));
  }

  return true;
}

export async function handleImportDictionaryRequest(
  req: IncomingMessage,
  res: ServerResponse,
  importDictionary: (zipPath: string) => Promise<DictionaryImportSummary>
): Promise<boolean> {
  if (req.url !== '/api/dictionaries/import' || req.method !== 'POST') {
    return false;
  }

  try {
    const body = await parseJsonBody(req);
    const zipPath = typeof body.zipPath === 'string' ? body.zipPath.trim() : '';
    if (!zipPath || !path.isAbsolute(zipPath)) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'zipPath must be an absolute path' }));
      return true;
    }

    const summary = await importDictionary(zipPath);
    res.writeHead(200);
    res.end(JSON.stringify({ summary }));
  } catch (error) {
    if (error instanceof DictionaryImportError) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: error.message }));
      return true;
    }

    console.error('Import dictionary error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Import dictionary failed' }));
  }

  return true;
}

export async function handleSetDictionaryEnabledRequest(
  req: IncomingMessage,
  res: ServerResponse,
  setEnabled: (id: string, enabled: boolean) => Promise<boolean>
): Promise<boolean> {
  if (!req.url?.startsWith('/api/dictionaries/') || req.method !== 'POST') {
    return false;
  }

  const match = getUrl(req).pathname.match(/^\/api\/dictionaries\/([^/]+)\/enabled$/);
  if (!match) {
    return false;
  }

  try {
    const body = await parseJsonBody(req);
    if (typeof body.enabled !== 'boolean') {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'enabled must be a boolean' }));
      return true;
    }

    const success = await setEnabled(decodeURIComponent(match[1]), body.enabled);
    if (!success) {
      res.writeHead(404);
      res.end(JSON.stringify({ error: 'Dictionary not found' }));
      return true;
    }

    res.writeHead(200);
    res.end(JSON.stringify({ success: true }));
  } catch (error) {
    console.error('Set dictionary enabled error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Update dictionary failed' }));
  }

  return true;
}

export async function handleReorderDictionariesRequest(
  req: IncomingMessage,
  res: ServerResponse,
  reorder: (orderedIds: string[]) => Promise<void>
): Promise<boolean> {
  if (req.url !== '/api/dictionaries/reorder' || req.method !== 'POST') {
    return false;
  }

  try {
    const body = await parseJsonBody(req);
    const orderedIds = Array.isArray(body.orderedIds)
      ? [
          ...new Set(
            body.orderedIds
              .filter((value): value is string => typeof value === 'string')
              .map((value) => value.trim())
              .filter(Boolean)
          )
        ]
      : [];

    if (orderedIds.length === 0) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'orderedIds must contain at least one id' }));
      return true;
    }

    await reorder(orderedIds);
    res.writeHead(200);
    res.end(JSON.stringify({ success: true }));
  } catch (error) {
    console.error('Reorder dictionaries error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Reorder dictionaries failed' }));
  }

  return true;
}

export async function handleDeleteDictionaryRequest(
  req: IncomingMessage,
  res: ServerResponse,
  remove: (id: string) => Promise<boolean>
): Promise<boolean> {
  if (!req.url?.startsWith('/api/dictionaries/') || req.method !== 'DELETE') {
    return false;
  }

  const match = getUrl(req).pathname.match(/^\/api\/dictionaries\/([^/]+)$/);
  if (!match) {
    return false;
  }

  try {
    const success = await remove(decodeURIComponent(match[1]));
    if (!success) {
      res.writeHead(404);
      res.end(JSON.stringify({ error: 'Dictionary not found' }));
      return true;
    }

    res.writeHead(200);
    res.end(JSON.stringify({ success: true }));
  } catch (error) {
    console.error('Delete dictionary error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Delete dictionary failed' }));
  }

  return true;
}

export async function handleUpdateDictionaryLanguageRequest(
  req: IncomingMessage,
  res: ServerResponse,
  setSourceLanguage: (id: string, sourceLanguage: string | null) => Promise<boolean>
): Promise<boolean> {
  if (!req.url?.startsWith('/api/dictionaries/') || req.method !== 'PATCH') {
    return false;
  }

  const match = getUrl(req).pathname.match(/^\/api\/dictionaries\/([^/]+)\/language$/);
  if (!match) {
    return false;
  }

  try {
    const body = await parseJsonBody(req);
    const raw = body.sourceLanguage;
    const validLanguages = new Set(['ja', 'en', 'zh', 'ko']);
    if (raw !== null && (typeof raw !== 'string' || !validLanguages.has(raw))) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'sourceLanguage must be ja, en, zh, ko, or null' }));
      return true;
    }

    const success = await setSourceLanguage(decodeURIComponent(match[1]), raw);
    if (!success) {
      res.writeHead(404);
      res.end(JSON.stringify({ error: 'Dictionary not found' }));
      return true;
    }

    res.writeHead(200);
    res.end(JSON.stringify({ success: true }));
  } catch (error) {
    console.error('Update dictionary language error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Update dictionary language failed' }));
  }

  return true;
}

export async function handleWordDetailRequest(
  req: IncomingMessage,
  res: ServerResponse,
  lookup: (candidates: string[], sourceLanguage?: string | null) => Promise<DictionaryLookupResult[]>
): Promise<boolean> {
  if (!req.url?.startsWith('/api/word-detail') || req.method !== 'GET') {
    return false;
  }

  const url = getUrl(req);
  const term = url.searchParams.get('term')?.trim() ?? '';
  const surface = url.searchParams.get('surface')?.trim() ?? '';
  const base = url.searchParams.get('base')?.trim() ?? '';
  const reading = url.searchParams.get('reading')?.trim() ?? '';
  const lang = url.searchParams.get('lang')?.trim() || undefined;
  const candidates = buildLookupCandidates({ term, surface, base, reading });

  if (candidates.length === 0) {
    res.writeHead(400);
    res.end(JSON.stringify({ error: 'Missing lookup parameters' }));
    return true;
  }

  try {
    const response: WordDetailResponse = await buildWordDetailResponse(
      {
        term: term || base || surface || reading,
        surface: surface || undefined,
        base: base || undefined,
        reading: reading || undefined
      },
      await lookup(candidates, lang),
      url.searchParams.get('anki') === '1'
    );
    res.writeHead(200);
    res.end(JSON.stringify(response));
  } catch (error) {
    console.error('Word detail error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Word detail failed' }));
  }

  return true;
}
