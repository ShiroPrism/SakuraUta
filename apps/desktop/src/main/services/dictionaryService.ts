import path from 'node:path';
import { Worker } from 'node:worker_threads';
import {
  DictionaryStore,
  DictionaryImportError,
  renderGlossaryToHtml,
  buildSandboxedGlossaryDocument,
  type DictionaryInfo,
  type DictionaryImportSummary,
  type DictionaryLookupResult,
  type GlossaryEntry,
  type StructuredContentNode
} from '@okashi/dictionary';
import type {
  AnkiDefinitionSource,
  WordDetailDictionaryResult,
  WordDetailEntry,
  WordDetailResponse
} from '@shared/types/tokenization.js';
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

function glossaryHtmlToText(html: string, preserveLines = false): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, (tag) => {
      if (!preserveLines) return ' ';
      return /^<(?:br\b|\/(?:div|li|p|tr|table|ul|ol)\b)/i.test(tag) ? '\n' : '';
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#39;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, '&')
    .replace(preserveLines ? /[^\S\n]+/g : /\s+/g, ' ')
    .replace(/ *\n[ \n]*/g, '\n')
    .trim();
}

export function extractPreviewGlosses(results: DictionaryLookupResult[], limit: number = 4): string[] {
  const previews: string[] = [];
  const seen = new Set<string>();

  for (const result of results) {
    for (const entry of result.entries) {
      const preview = glossaryHtmlToText(renderGlossaryToHtml(entry.glossary));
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

const ANKI_DEFINITION_DRAFT_MAX_LINES = 3;
const ANKI_DEFINITION_DRAFT_MAX_LENGTH = 500;
const OALD_DEFINITION_CLASSES = new Set(['oald-eng', 'oald-chn']);
const OALD_SKIP_CLASS_PREFIXES = ['oald-ex', 'oald-phonetic', 'oald-panel', 'oald-sense-header'];
const NON_DEFINITION_SECTION_PATTERN =
  /^(?:forms?|word forms?|verb forms?|spelling(?: and reading variants)?|reading|variants?|word origin|usage notes?|collocations?|synonyms?|antonyms?|related words?|idioms?|phrases?)$/i;
const EXCLUDED_STYLE_PATTERN =
  /(?:^|[-_])(?:tag|example|examples|forms?|phonetic|pronunciation|collocation|usage|origin)(?:$|[-_])/i;

type StructuredElement = Exclude<StructuredContentNode, string>;

function normalizeDraftText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function isStructuredElement(node: StructuredContentNode | undefined): node is StructuredElement {
  return typeof node === 'object' && node !== null;
}

function isExcludedDraftNode(node: StructuredElement): boolean {
  const styleClass = node.styleClass ?? '';
  return (
    styleClass === 'tag' ||
    Boolean(styleClass && EXCLUDED_STYLE_PATTERN.test(styleClass)) ||
    node.tag === 'a' ||
    node.tag === 'img' ||
    node.tag === 'script' ||
    node.tag === 'style'
  );
}

function plainTextWithoutMetadata(node: StructuredContentNode | StructuredContentNode[] | undefined): string {
  const parts: string[] = [];
  const visit = (value: StructuredContentNode | StructuredContentNode[] | undefined): void => {
    if (value === undefined) {
      return;
    }
    if (typeof value === 'string') {
      parts.push(value);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        visit(item);
      }
      return;
    }
    if (isExcludedDraftNode(value)) {
      return;
    }
    visit(value.content);
  };
  visit(node);
  return normalizeDraftText(parts.join(''));
}

function isNonDefinitionTag(node: StructuredContentNode): boolean {
  if (!isStructuredElement(node) || node.styleClass !== 'tag') {
    return false;
  }
  const text = plainTextWithoutMetadata(node.content);
  const title = typeof node.attributes?.title === 'string' ? normalizeDraftText(node.attributes.title) : '';
  return (
    (Boolean(text) && NON_DEFINITION_SECTION_PATTERN.test(text)) ||
    (Boolean(title) && NON_DEFINITION_SECTION_PATTERN.test(title))
  );
}

function hasNonDefinitionSection(node: StructuredElement): boolean {
  const content = Array.isArray(node.content) ? node.content : node.content ? [node.content] : [];
  return content.some(isNonDefinitionTag);
}

function containsOaldClass(node: StructuredContentNode | StructuredContentNode[] | undefined): boolean {
  if (node === undefined) {
    return false;
  }
  if (typeof node === 'string') {
    return false;
  }
  if (Array.isArray(node)) {
    return node.some((item) => containsOaldClass(item));
  }
  if ((node.styleClass ?? '').startsWith('oald-eng')) {
    return true;
  }
  return containsOaldClass(node.content);
}

function findFirstOaldSense(
  node: StructuredContentNode | StructuredContentNode[] | undefined
): StructuredElement | null {
  if (node === undefined || typeof node === 'string') {
    return null;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findFirstOaldSense(item);
      if (found) return found;
    }
    return null;
  }
  const styleClass = node.styleClass ?? '';
  if ((styleClass === 'oald-sense' || styleClass === 'oald-sense-single') && containsOaldClass(node.content)) {
    return node;
  }
  return findFirstOaldSense(node.content);
}

function collectOaldDefinitionLines(node: StructuredContentNode | StructuredContentNode[] | undefined): string[] {
  const lines: string[] = [];
  const visit = (value: StructuredContentNode | StructuredContentNode[] | undefined): void => {
    if (value === undefined || typeof value === 'string') {
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        visit(item);
      }
      return;
    }
    const styleClass = value.styleClass ?? '';
    if (OALD_SKIP_CLASS_PREFIXES.some((prefix) => styleClass.startsWith(prefix))) {
      return;
    }
    if (OALD_DEFINITION_CLASSES.has(styleClass)) {
      const text = plainTextWithoutMetadata(value.content);
      if (text) lines.push(text);
      return;
    }
    visit(value.content);
  };
  visit(node);
  return lines;
}

function collectGenericDefinitionLines(root: StructuredContentNode): string[] {
  const lines: string[] = [];
  const collect = (value: StructuredContentNode | StructuredContentNode[] | undefined): void => {
    if (value === undefined) {
      return;
    }
    if (typeof value === 'string') {
      const text = normalizeDraftText(value);
      if (text) lines.push(text);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        collect(item);
      }
      return;
    }
    if (isExcludedDraftNode(value)) {
      return;
    }
    if (hasNonDefinitionSection(value)) {
      return;
    }
    if (value.tag === 'ul' || value.tag === 'ol') {
      const items = Array.isArray(value.content) ? value.content : value.content ? [value.content] : [];
      for (const item of items) {
        if (isStructuredElement(item) && item.tag === 'li') {
          const text = plainTextWithoutMetadata(item.content);
          if (text) lines.push(text);
        } else {
          collect(item);
        }
      }
      return;
    }
    if (typeof value.content === 'string') {
      const text = plainTextWithoutMetadata(value);
      if (text) lines.push(text);
      return;
    }
    collect(value.content);
  };
  collect(root);
  return lines;
}

function definitionLinesForEntry(entry: GlossaryEntry[]): string[] {
  const lines: string[] = [];
  for (const glossary of entry) {
    if (glossary.type === 'text') {
      const text = normalizeDraftText(glossary.text);
      if (text) lines.push(text);
    } else if (glossary.type === 'structured-content') {
      if (containsOaldClass(glossary.content)) {
        const sense = findFirstOaldSense(glossary.content);
        lines.push(...collectOaldDefinitionLines(sense ?? glossary.content));
      } else {
        lines.push(...collectGenericDefinitionLines(glossary.content));
      }
    }
    if (lines.length >= ANKI_DEFINITION_DRAFT_MAX_LINES) {
      break;
    }
  }
  return lines;
}

export function extractAnkiDefinitionSources(
  results: DictionaryLookupResult[],
  query: Pick<WordDetailQuery, 'base' | 'surface'>
): AnkiDefinitionSource[] {
  return results.flatMap(({ dictionaryId, dictionaryTitle, entries }) => {
    const headword =
      entries.find((entry) => entry.expression === query.base) ??
      entries.find((entry) => entry.expression === query.surface) ??
      entries[0];
    if (!headword) return [];

    const matches = entries.filter((entry) => entry.expression === headword.expression);
    const definitions = new Set<string>();
    let draft = '';
    for (const entry of matches) {
      const text = glossaryHtmlToText(
        renderGlossaryToHtml(entry.glossary.filter((item) => item.type !== 'image')),
        true
      );
      if (!text) continue;
      definitions.add(text);
      if (draft) continue;
      const lines = [...new Set(definitionLinesForEntry(entry.glossary).map(normalizeDraftText).filter(Boolean))].slice(
        0,
        ANKI_DEFINITION_DRAFT_MAX_LINES
      );
      draft = lines.join('\n');
      if (draft.length > ANKI_DEFINITION_DRAFT_MAX_LENGTH) {
        draft = `${draft.slice(0, ANKI_DEFINITION_DRAFT_MAX_LENGTH - 1).trimEnd()}…`;
      }
    }
    return definitions.size ? [{ dictionaryId, dictionaryTitle, draft, text: [...definitions].join('\n\n') }] : [];
  });
}

export async function buildWordDetailResponse(
  query: WordDetailQuery,
  results: DictionaryLookupResult[],
  includeAnkiDefinitions = false
): Promise<WordDetailResponse> {
  const previewGlosses = extractPreviewGlosses(results);
  const ankiDefinitions = includeAnkiDefinitions ? extractAnkiDefinitionSources(results, query) : undefined;
  if (results.length === 0) {
    return {
      term: query.term,
      surface: query.surface,
      base: query.base,
      reading: query.reading,
      previewGlosses,
      ankiDefinitions,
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
    ankiDefinitions,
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
