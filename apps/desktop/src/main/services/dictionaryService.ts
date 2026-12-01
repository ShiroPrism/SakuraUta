import path from 'node:path';
import { Worker } from 'node:worker_threads';
import {
  DictionaryStore,
  DictionaryImportError,
  renderGlossaryToHtml,
  buildSandboxedGlossaryDocument,
  type DictionaryInfo,
  type DictionaryImportSummary,
  type DictionaryLookupResult
} from '@okashi/dictionary';
import type { WordDetailDictionaryResult, WordDetailEntry, WordDetailResponse } from '@shared/types/tokenization.js';
import { getWorkspacePaths } from './workspaceConfig.js';

interface WordDetailQuery {
  term: string;
  surface?: string;
  base?: string;
  reading?: string;
}

let store: DictionaryStore | null = null;
let currentStorePath = '';

async function getStore(): Promise<DictionaryStore> {
  const { dictionaryDbPath } = await getWorkspacePaths();
  const resolvedPath = path.resolve(dictionaryDbPath);
  if (store && currentStorePath === resolvedPath) {
    return store;
  }

  store?.close();
  store = new DictionaryStore(resolvedPath);
  currentStorePath = resolvedPath;
  return store;
}

export function buildLookupCandidates(input: {
  term?: string;
  surface?: string;
  base?: string;
  reading?: string;
}): string[] {
  return [
    ...new Set(
      [input.surface, input.base, input.reading, input.term]
        .map((value) => (typeof value === 'string' ? value.trim() : ''))
        .filter((value) => value.length > 0)
    )
  ];
}

function htmlToPreviewText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#39;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractPreviewGlosses(results: DictionaryLookupResult[], limit: number = 4): string[] {
  const previews: string[] = [];
  const seen = new Set<string>();

  for (const result of results) {
    for (const entry of result.entries) {
      const preview = htmlToPreviewText(renderGlossaryToHtml(entry.glossary));
      if (!preview || seen.has(preview)) {
        continue;
      }
      seen.add(preview);
      previews.push(preview);
      if (previews.length >= limit) {
        return previews;
      }
    }
  }

  return previews;
}

export async function buildWordDetailResponse(
  query: WordDetailQuery,
  results: DictionaryLookupResult[]
): Promise<WordDetailResponse> {
  const previewGlosses = extractPreviewGlosses(results);
  if (results.length === 0) {
    return {
      term: query.term,
      surface: query.surface,
      base: query.base,
      reading: query.reading,
      previewGlosses,
      results: []
    };
  }

  const dictionaryStore = await getStore();
  const stylesByDictionary = new Map<string, string | null>();
  const resolveStyles = (dictionaryId: string): string | null => {
    const cached = stylesByDictionary.get(dictionaryId);
    if (cached !== undefined) {
      return cached;
    }
    const stylesCss = dictionaryStore.getStylesCss(dictionaryId);
    stylesByDictionary.set(dictionaryId, stylesCss);
    return stylesCss;
  };

  return {
    term: query.term,
    surface: query.surface,
    base: query.base,
    reading: query.reading,
    previewGlosses,
    results: results.map((result): WordDetailDictionaryResult => ({
      dictionaryId: result.dictionaryId,
      dictionaryTitle: result.dictionaryTitle,
      priority: result.priority,
      entries: result.entries.map((entry): WordDetailEntry => ({
        id: entry.id,
        dictionaryId: entry.dictionaryId,
        expression: entry.expression,
        reading: entry.reading,
        definitionTags: entry.definitionTags,
        termTags: entry.termTags,
        rules: entry.rules,
        score: entry.score,
        sequence: entry.sequence,
        matchRank: entry.matchRank,
        glossaryHtml: buildSandboxedGlossaryDocument(
          renderGlossaryToHtml(entry.glossary),
          resolveStyles(result.dictionaryId)
        )
      }))
    }))
  };
}

export async function listDictionaries(): Promise<DictionaryInfo[]> {
  return (await getStore()).list();
}

/**
 * Runs a dictionary import inside a worker thread. better-sqlite3 is fully
 * synchronous, so importing hundreds of thousands of entries on the main
 * process would freeze the event loop (HTTP backend + IPC unresponsive,
 * cursor spinning) for the whole import. The worker opens its own
 * DictionaryStore; WAL mode lets the main process keep reading while the
 * import transaction is in flight.
 */
const IMPORT_WORKER_URL = new URL('./dictionaryImportWorker.js', import.meta.url);
let inFlightImport: Promise<DictionaryImportSummary> | null = null;

function runImportWorker(zipPath: string, dbPath: string): Promise<DictionaryImportSummary> {
  return new Promise<DictionaryImportSummary>((resolve, reject) => {
    const worker = new Worker(IMPORT_WORKER_URL, {
      workerData: { zipPath, dbPath }
      // ESM is inferred from package.json "type": "module" — worker_threads
      // has no `type` option (that's the Web Worker API).
    });
    worker.once(
      'message',
      (message: { ok: boolean; summary?: DictionaryImportSummary; message?: string; isImportError?: boolean }) => {
        worker.terminate().catch(() => undefined);
        if (message.ok && message.summary) {
          resolve(message.summary);
          return;
        }
        const error = new DictionaryImportError(message.message ?? 'Dictionary import failed');
        if (message.isImportError) {
          reject(error);
        } else {
          reject(new Error(message.message ?? 'Dictionary import failed', { cause: error }));
        }
      }
    );
    worker.once('error', (error) => {
      reject(new Error(`Dictionary import worker crashed: ${error.message}`, { cause: error }));
    });
    worker.once('exit', (code) => {
      // Message or error should have settled the promise already; guard against
      // an abnormal exit without either (e.g. OOM kill).
      reject(new Error(`Dictionary import worker exited unexpectedly (code ${code})`));
    });
  });
}

export async function importDictionary(zipPath: string): Promise<DictionaryImportSummary> {
  // Collapse concurrent import calls onto the same in-flight worker.
  if (inFlightImport) {
    return inFlightImport;
  }
  const { dictionaryDbPath } = await getWorkspacePaths();
  inFlightImport = runImportWorker(zipPath, path.resolve(dictionaryDbPath)).finally(() => {
    inFlightImport = null;
  });
  return inFlightImport;
}

export async function removeDictionary(id: string): Promise<boolean> {
  return (await getStore()).remove(id);
}

export async function setDictionaryEnabled(id: string, enabled: boolean): Promise<boolean> {
  return (await getStore()).setEnabled(id, enabled);
}

export async function setDictionarySourceLanguage(id: string, sourceLanguage: string | null): Promise<boolean> {
  return (await getStore()).setSourceLanguage(id, sourceLanguage);
}

export async function reorderDictionaries(orderedIds: string[]): Promise<void> {
  (await getStore()).reorder(orderedIds);
}

export async function lookupToken(
  candidates: string[],
  sourceLanguage?: string | null
): Promise<DictionaryLookupResult[]> {
  return (await getStore()).lookup(candidates, sourceLanguage ? { sourceLanguage } : undefined);
}

export function closeDictionaryService(): void {
  store?.close();
  store = null;
  currentStorePath = '';
}
