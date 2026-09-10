import yauzl from 'yauzl';
import type { Entry, ZipFile } from 'yauzl';
import type {
  DictionaryEntryInput,
  DictionaryImportInput,
  DictionaryStore,
  DictionaryTagInput,
  DictionaryTermMetaInput
} from '../store.js';
import { DictionaryImportError } from '../types.js';
import type { GlossaryEntry, StructuredContentNode } from '../types.js';

interface YomitanIndexJson {
  title?: string;
  revision?: string;
  format?: number;
  version?: number;
  sequenced?: boolean;
  sourceLanguage?: string;
  targetLanguage?: string;
  author?: string;
  url?: string;
  description?: string;
}

/** Raw shape of one row inside `term_bank_*.json` (Yomitan term bank v1/v3). */
type RawTermBankRow = [
  expression: string,
  reading: string,
  definitionTags: string | null,
  rules: string,
  score: number,
  glossary: unknown[],
  sequence: number,
  termTags: string
];

/** Raw shape of one row inside `term_meta_bank_*.json`. */
type RawTermMetaRow = [expression: string, mode: string, data: unknown];

/** Raw shape of one row inside `tag_bank_*.json`. */
type RawTagBankRow = [name: string, category: string, sortOrder: number, notes: string, score: number];

const BATCH_SIZE = 2000;

function splitTags(value: string | null | undefined): string[] {
  if (!value) return [];
  return value
    .split(/\s+/)
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0);
}

/** Converts a Yomitan structured-content node into our format-neutral tree. */
function toStructuredContentNode(node: unknown): StructuredContentNode {
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) {
    // Bare arrays are not valid structured-content nodes on their own; wrap
    // defensively so callers always get a single-root tree.
    return { tag: 'span', content: node.map(toStructuredContentNode) };
  }
  if (node && typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    const tag = typeof obj.tag === 'string' ? obj.tag : 'span';
    const data = obj.data as Record<string, unknown> | undefined;
    const styleClass = data && typeof data.class === 'string' ? data.class : undefined;
    const attributes: Record<string, string | number | boolean> = {};
    for (const key of ['href', 'lang', 'title', 'style', 'colspan', 'rowspan', 'src', 'alt']) {
      const raw = obj[key];
      if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') {
        attributes[key] = raw;
      }
    }
    let content: StructuredContentNode | StructuredContentNode[] | undefined;
    if (Array.isArray(obj.content)) {
      content = obj.content.map(toStructuredContentNode);
    } else if (obj.content !== undefined) {
      content = toStructuredContentNode(obj.content);
    }
    return { tag, attributes, styleClass, content };
  }
  return { tag: 'span', content: String(node ?? '') };
}

function toGlossaryEntry(raw: unknown): GlossaryEntry {
  if (typeof raw === 'string') {
    return { type: 'text', text: raw };
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (obj.type === 'structured-content') {
      return { type: 'structured-content', content: toStructuredContentNode(obj.content) };
    }
    if (obj.type === 'image' && typeof obj.path === 'string') {
      return {
        type: 'image',
        path: obj.path,
        description: typeof obj.description === 'string' ? obj.description : undefined
      };
    }
    if (obj.type === 'text' && typeof obj.text === 'string') {
      return { type: 'text', text: obj.text };
    }
  }
  return { type: 'unknown', raw };
}

function toEntryInput(row: RawTermBankRow): DictionaryEntryInput {
  const [expression, reading, definitionTags, rules, score, glossary, sequence, termTags] = row;
  return {
    expression,
    reading,
    definitionTags: splitTags(definitionTags),
    termTags: splitTags(termTags),
    rules: splitTags(rules),
    score: typeof score === 'number' ? score : 0,
    glossary: Array.isArray(glossary) ? glossary.map(toGlossaryEntry) : [],
    sequence: typeof sequence === 'number' ? sequence : null
  };
}

function toTermMetaInput(row: RawTermMetaRow): DictionaryTermMetaInput {
  const [expression, mode, data] = row;
  return { expression, mode, data };
}

function toTagInput(row: RawTagBankRow): DictionaryTagInput {
  const [name, category, sortOrder, notes, score] = row;
  return {
    name,
    category: category ?? '',
    sortOrder: typeof sortOrder === 'number' ? sortOrder : 0,
    notes: notes ?? '',
    score: typeof score === 'number' ? score : 0
  };
}

/** Reads an entire zip entry's contents into a UTF-8 string. */
function readEntryText(zip: ZipFile, entry: Entry): Promise<string> {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (error, stream) => {
      if (error || !stream) {
        reject(error ?? new Error(`Failed to open zip entry stream: ${entry.fileName}`));
        return;
      }
      const chunks: Buffer[] = [];
      stream.on('data', (chunk) => chunks.push(chunk as Buffer));
      stream.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      stream.on('error', reject);
    });
  });
}

function openZip(zipPath: string): Promise<ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true, autoClose: false }, (error, zip) => {
      if (error || !zip) {
        reject(new DictionaryImportError(`Failed to open zip file: ${zipPath}`, error));
        return;
      }
      resolve(zip);
    });
  });
}

/** Walks every entry in the zip, invoking `onEntry` sequentially (yauzl lazyEntries mode). */
async function walkEntries(zip: ZipFile, onEntry: (entry: Entry) => Promise<void>): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (error?: unknown) => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve();
    };

    zip.on('error', done);
    zip.on('end', () => done());
    zip.on('entry', (entry: Entry) => {
      onEntry(entry)
        .then(() => zip.readEntry())
        .catch(done);
    });
    zip.readEntry();
  });
}

export interface ImportYomitanZipOptions {
  zipPath: string;
  store: DictionaryStore;
}

/**
 * Imports a standard Yomitan `.zip` dictionary into the local
 * format-neutral store. The whole import (index metadata + every bank +
 * styles.css) happens inside a single transaction: any failure — a
 * malformed zip, an unreadable `index.json`, malformed bank JSON — leaves
 * the store completely untouched.
 */
export async function importYomitanZip({ zipPath, store }: ImportYomitanZipOptions) {
  const fileContents = new Map<string, string>();
  let zip: ZipFile;
  try {
    zip = await openZip(zipPath);
  } catch (error) {
    if (error instanceof DictionaryImportError) throw error;
    throw new DictionaryImportError(`Failed to open zip file: ${zipPath}`, error);
  }

  try {
    await walkEntries(zip, async (entry) => {
      const name = entry.fileName.replace(/\\/g, '/').split('/').pop() ?? entry.fileName;
      const isRelevant =
        name === 'index.json' ||
        name === 'styles.css' ||
        /^term_bank_\d+\.json$/.test(name) ||
        /^term_meta_bank_\d+\.json$/.test(name) ||
        /^tag_bank_\d+\.json$/.test(name);
      if (!isRelevant || entry.fileName.endsWith('/')) return;
      const text = await readEntryText(zip, entry);
      fileContents.set(name, text);
    });
  } catch (error) {
    throw new DictionaryImportError(`Failed to read zip contents: ${zipPath}`, error);
  } finally {
    zip.close();
  }

  const indexRaw = fileContents.get('index.json');
  if (!indexRaw) {
    throw new DictionaryImportError(`Not a valid Yomitan dictionary: missing index.json (${zipPath})`);
  }

  let index: YomitanIndexJson;
  try {
    index = JSON.parse(indexRaw);
  } catch (error) {
    throw new DictionaryImportError(`Not a valid Yomitan dictionary: malformed index.json (${zipPath})`, error);
  }
  if (!index.title || typeof index.title !== 'string') {
    throw new DictionaryImportError(`Not a valid Yomitan dictionary: index.json is missing a title (${zipPath})`);
  }

  const importInput: DictionaryImportInput = {
    title: index.title,
    sourceFormat: 'yomitan',
    revision: index.revision ?? null,
    sourceLanguage: index.sourceLanguage ?? null,
    targetLanguage: index.targetLanguage ?? null,
    stylesCss: fileContents.get('styles.css') ?? null
  };

  const tx = store.beginImport(importInput);
  try {
    const bankNames = [...fileContents.keys()].sort((a, b) => {
      const aNum = Number(a.match(/_(\d+)\.json$/)?.[1] ?? 0);
      const bNum = Number(b.match(/_(\d+)\.json$/)?.[1] ?? 0);
      return aNum - bNum;
    });

    for (const name of bankNames) {
      const content = fileContents.get(name);
      if (!content) continue;

      if (/^term_bank_\d+\.json$/.test(name)) {
        const rows = parseBankJson<RawTermBankRow>(content, name);
        for (let i = 0; i < rows.length; i += BATCH_SIZE) {
          tx.addEntries(rows.slice(i, i + BATCH_SIZE).map(toEntryInput));
        }
      } else if (/^term_meta_bank_\d+\.json$/.test(name)) {
        const rows = parseBankJson<RawTermMetaRow>(content, name);
        for (let i = 0; i < rows.length; i += BATCH_SIZE) {
          tx.addTermMeta(rows.slice(i, i + BATCH_SIZE).map(toTermMetaInput));
        }
      } else if (/^tag_bank_\d+\.json$/.test(name)) {
        const rows = parseBankJson<RawTagBankRow>(content, name);
        tx.addTags(rows.map(toTagInput));
      }
    }

    return tx.commit();
  } catch (error) {
    tx.rollback();
    throw error instanceof DictionaryImportError
      ? error
      : new DictionaryImportError(`Failed to import Yomitan dictionary: ${zipPath}`, error);
  }
}

function parseBankJson<T>(content: string, fileName: string): T[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (error) {
    throw new DictionaryImportError(`Malformed bank file: ${fileName}`, error);
  }
  if (!Array.isArray(parsed)) {
    throw new DictionaryImportError(`Malformed bank file (expected an array): ${fileName}`);
  }
  return parsed as T[];
}
