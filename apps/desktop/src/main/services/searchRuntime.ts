import Database from 'better-sqlite3';

import { SqliteSearchService, type WordStatsPosFilter } from '@okashi/search';
import { WorkerAnalyzer, resolveDictPaths, toRomajiFromKana } from '@okashi/jp-nlp';

import type { WordStatsApiEntry, WordStatsApiResponse, WordStatsQuery } from '@shared/types/wordStats.js';
import { executeSearch, type SearchApiResponse } from './searchEngine.js';
import { resolveAudioPath, resolveCoverSource } from './fileResolver.js';
import { getWorkspacePaths } from './workspaceConfig.js';

const WORD_STATS_POS_FILTERS: ReadonlySet<string> = new Set<string>([
  'content',
  'noun',
  'verb',
  'adjective',
  'adverb',
  'all'
]);

let analyzer: WorkerAnalyzer | null = null;
let searchService: SqliteSearchService | null = null;
let currentDbPath = '';
let currentJmdictDbPath = '';

export function getAnalyzer(): WorkerAnalyzer | null {
  return analyzer;
}

export function getSearchService(): SqliteSearchService | null {
  return searchService;
}

export function getCurrentDbPath(): string {
  return currentDbPath;
}

export function getCurrentJmdictDbPath(): string {
  return currentJmdictDbPath;
}

export function isReady(): boolean {
  return Boolean(analyzer && searchService);
}

export async function initializeServices(): Promise<void> {
  const { dbPath: resolvedDbPath, jmdictDbPath } = await getWorkspacePaths();
  currentDbPath = resolvedDbPath;
  currentJmdictDbPath = jmdictDbPath;
  const dictPaths = resolveDictPaths();
  analyzer = new WorkerAnalyzer({ dictDir: dictPaths.dictDir, userDictDir: dictPaths.userDictDir });
  searchService = new SqliteSearchService({ dbPath: resolvedDbPath, jmdictDbPath });
}

export const handleResolveAudioPath = (songId: string): Promise<string | null> =>
  resolveAudioPath(currentDbPath, songId);
export const handleResolveCoverSource = (songId: string) => resolveCoverSource(currentDbPath, songId);

// 处理搜索请求
export async function handleSearch(word: string): Promise<SearchApiResponse> {
  return executeSearch(word, analyzer, searchService, currentJmdictDbPath);
}

export async function handleDictionaryLookup(term: string): Promise<{ term: string; glosses: string[] }> {
  const normalized = term.trim();
  if (!normalized || !currentJmdictDbPath) {
    return { term: normalized, glosses: [] };
  }

  let db: Database.Database | undefined;
  try {
    db = new Database(currentJmdictDbPath, { readonly: true });
    const tableRow = db
      .prepare(
        `
          SELECT name
          FROM sqlite_master
          WHERE type = 'table' AND name IN ('jmdict', 'jmdict_examples')
          ORDER BY CASE name WHEN 'jmdict' THEN 0 ELSE 1 END
          LIMIT 1
        `
      )
      .get() as { name?: string } | undefined;

    const tableName = tableRow?.name;
    if (!tableName) {
      return { term: normalized, glosses: [] };
    }

    const columns = db.prepare(`PRAGMA table_info(${tableName});`).all() as Array<{ name: string }>;
    const hasJapanese = columns.some((column) => column.name === 'japanese');
    const hasKanji = columns.some((column) => column.name === 'kanji');
    const hasKana = columns.some((column) => column.name === 'kana');
    const hasEnglish = columns.some((column) => column.name === 'english');
    const hasGloss = columns.some((column) => column.name === 'gloss');

    const termColumns = [hasJapanese ? 'japanese' : null, hasKanji ? 'kanji' : null, hasKana ? 'kana' : null].filter(
      (column): column is string => Boolean(column)
    );

    const glossColumn = hasGloss ? 'gloss' : hasEnglish ? 'english' : null;
    if (termColumns.length === 0 || !glossColumn) {
      return { term: normalized, glosses: [] };
    }

    const whereClause = termColumns.map((column) => `${column} = ?`).join(' OR ');
    const statement = db.prepare(
      `
        SELECT ${glossColumn} AS gloss
        FROM ${tableName}
        WHERE ${whereClause}
        LIMIT 8
      `
    );

    const params = termColumns.map(() => normalized);
    const rows = statement.all(...params) as Array<{ gloss?: string | null }>;
    const glosses = [...new Set(rows.map((row) => (row.gloss ?? '').trim()).filter((item) => item.length > 0))];

    return {
      term: normalized,
      glosses
    };
  } catch {
    return { term: normalized, glosses: [] };
  } finally {
    db?.close();
  }
}

export async function getWordStats(query: Partial<WordStatsQuery> = {}): Promise<WordStatsApiResponse> {
  if (!searchService) {
    throw new Error('Search backend is not ready');
  }

  const posParam = query.pos ?? '';
  const posFilter = (WORD_STATS_POS_FILTERS.has(posParam) ? posParam : 'content') as WordStatsPosFilter;
  const songIds = query.songIds && query.songIds.length > 0 ? query.songIds : undefined;

  const result = await searchService.wordStats({
    posFilter,
    songIds,
    limit: typeof query.limit === 'number' ? query.limit : undefined
  });

  const entries: WordStatsApiEntry[] = result.entries.map((entry) => ({
    word: entry.word,
    reading: entry.reading,
    romaji: entry.reading ? toRomajiFromKana(entry.reading) : '',
    pos: entry.pos,
    count: entry.count,
    percentage: result.totalCount > 0 ? entry.count / result.totalCount : 0
  }));

  return {
    entries,
    totalCount: result.totalCount,
    totalWords: result.totalWords
  };
}
