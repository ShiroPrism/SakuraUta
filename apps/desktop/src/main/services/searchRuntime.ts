import { SqliteSearchService, type WordStatsPosFilter } from '@okashi/search';
import { WorkerAnalyzer, resolveDictPaths, toRomajiFromKana } from '@okashi/jp-nlp';

import type { TokenDetail } from '@shared/types/tokenization.js';
import type { TokenizeApiResponse, TokenizeLineResult } from '@shared/types/tokenize.js';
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

/**
 * 分词调试页（`POST /api/tokenize`）：对任意文本做**实时**分词。
 *
 * 与 `/api/line-tokens` 的区别：后者读 `lyric_tokens` 表（建库期入库的分词），
 * 本函数直接调引擎，不读库、不写库、不 `emitLibraryUpdated`——调试行为不得
 * 影响曲库版本与派生数据缓存（ADR-0018 的缓存归属只认曲库变更）。
 *
 * 按行切分后一次性走 `analyzeBatch`：worker 协议里这是一条消息，
 * 而逐行 `analyze` 会发 N 条；语义上 `analyzeBatch` 内部就是逐行独立路由。
 */
export async function handleTokenize(text: string): Promise<TokenizeApiResponse> {
  if (!analyzer) {
    throw new Error('Search backend is not ready');
  }

  const startedAt = Date.now();
  const sourceLines = text.replace(/\r\n?/g, '\n').split('\n');

  if (text.trim().length === 0) {
    return {
      lines: [],
      lineCount: 0,
      tokenCount: 0,
      engine: { mode: 'normal' },
      elapsedMs: Date.now() - startedAt
    };
  }

  const batches = await analyzer.analyzeBatch(sourceLines);

  let tokenCount = 0;
  const lines: TokenizeLineResult[] = sourceLines.map((line, index) => {
    const rawTokens = batches[index] ?? [];
    const tokens: TokenDetail[] = rawTokens.map((token) => ({
      surface: token.surface,
      base: token.base,
      pos: token.pos,
      reading: token.reading,
      // 罗马音与语种都由引擎侧数据派生：renderer 不得自行实现 NLP 逻辑
      // （apps/desktop/AGENTS.md：NLP 能力统一通过 @okashi/jp-nlp 暴露）。
      romaji: token.reading ? toRomajiFromKana(token.reading) : undefined,
      // 这行赋值同时是编译期锁定：token.lang 是引擎的 LanguageCode，
      // 若引擎新增语种而 shared 的 TokenLang 未跟进，此处会报类型错误。
      lang: token.lang
    }));

    tokenCount += tokens.length;

    return {
      lineIndex: index,
      text: line,
      // 一行内所有 token 由同一个语种 mapper 产出，因此取首个即可代表该行路由结果；
      // 无 token 时（空白行、或纯符号行——detectLanguage 返回 null）为 null。
      lang: tokens[0]?.lang ?? null,
      tokens
    };
  });

  return {
    lines,
    lineCount: sourceLines.length,
    tokenCount,
    engine: { mode: 'normal' },
    elapsedMs: Date.now() - startedAt
  };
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
