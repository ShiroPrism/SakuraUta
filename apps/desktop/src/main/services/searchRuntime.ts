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

export function getAnalyzer(): WorkerAnalyzer | null {
  return analyzer;
}

export function getSearchService(): SqliteSearchService | null {
  return searchService;
}

export function getCurrentDbPath(): string {
  return currentDbPath;
}

export function isReady(): boolean {
  return Boolean(analyzer && searchService);
}

export async function initializeServices(): Promise<void> {
  const { dbPath: resolvedDbPath } = await getWorkspacePaths();
  currentDbPath = resolvedDbPath;
  const dictPaths = resolveDictPaths();
  analyzer = new WorkerAnalyzer({ dictDir: dictPaths.dictDir, userDictDir: dictPaths.userDictDir });
  searchService = new SqliteSearchService({ dbPath: resolvedDbPath });
}

export const handleResolveAudioPath = (songId: string): Promise<string | null> =>
  resolveAudioPath(currentDbPath, songId);
export const handleResolveCoverSource = (songId: string) => resolveCoverSource(currentDbPath, songId);

export async function handleSearch(word: string): Promise<SearchApiResponse> {
  return executeSearch(word, analyzer, searchService);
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
