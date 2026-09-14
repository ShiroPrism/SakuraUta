import { SqliteSearchService, type WordStatsPosFilter } from '@okashi/search';
import {
  DEFAULT_JA_DICT_KIND,
  LinderaAnalyzer,
  WorkerAnalyzer,
  isConfigurableTokenizerDictionary,
  resolveDictPaths,
  toRomajiFromKana
} from '@okashi/jp-nlp';

import type { TokenDetail } from '@shared/types/tokenization.js';
import type { TokenizeApiResponse, TokenizeLineResult } from '@shared/types/tokenize.js';
import type { WordStatsApiEntry, WordStatsApiResponse, WordStatsQuery } from '@shared/types/wordStats.js';
import { executeSearch, type SearchApiResponse } from './searchEngine.js';
import { resolveAudioPath, resolveCoverSource } from './fileResolver.js';
import { getWorkspacePaths, resolveEffectiveJaDictKind } from './workspaceConfig.js';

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
/** 查询侧当前实际生效的日语分词词典 id（与索引同源，见 initializeServices）。 */
let currentJaDictKind = DEFAULT_JA_DICT_KIND;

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

  // 重建后本函数会被再次调用；必须先把旧 worker 收掉。词典是加载在 worker 内的
  // （ipadic 数十 MB、unidic 约 200MB），漏掉 terminate 就是每次重建泄漏一个线程
  // 连同一份词典内存。首次启动时 analyzer 为 null，是空操作。
  const previousAnalyzer = analyzer;
  analyzer = null;
  if (previousAnalyzer) {
    await previousAnalyzer.terminate().catch(() => undefined);
  }

  // 查询侧取**生效值**（当前索引实际用的那套），不是用户选择的目标值：
  // 换词典要付一次全库重建，在重建完成前查询侧必须与索引同源，否则会静默错配
  // （ADR-0020）。重建成功并回填生效值后再次进入本函数，才真正切换。
  currentJaDictKind = await resolveEffectiveJaDictKind();
  analyzer = createAnalyzer(resolveDictPaths(), currentJaDictKind);
  searchService = new SqliteSearchService({ dbPath: resolvedDbPath });
}

function createAnalyzer(dictPaths: { dictDir: string; userDictDir: string }, jaDictKind: string): WorkerAnalyzer {
  return new WorkerAnalyzer({
    dictDir: dictPaths.dictDir,
    userDictDir: dictPaths.userDictDir,
    jaDictKind
  });
}

/** 当前查询侧实际使用的日语分词词典 id（与索引同源）。 */
export function getJaDictKind(): string {
  return currentJaDictKind;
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
 *
 * `previewDictionary` 非空时改用该词典**试跑**（ADR-0020）：换词典要付一次全库
 * 重建，先在这里看候选词典的切分效果再决定是否切换。试跑同样是零副作用——
 * 走一次性进程内分析器，不碰共享 worker、不改选择、不写任何缓存。
 */
export async function handleTokenize(text: string, previewDictionary?: string | null): Promise<TokenizeApiResponse> {
  if (!analyzer) {
    throw new Error('Search backend is not ready');
  }

  const previewKind =
    previewDictionary && previewDictionary !== currentJaDictKind && isConfigurableTokenizerDictionary(previewDictionary)
      ? previewDictionary
      : null;

  const startedAt = Date.now();
  const sourceLines = text.replace(/\r\n?/g, '\n').split('\n');

  if (text.trim().length === 0) {
    return {
      lines: [],
      lineCount: 0,
      tokenCount: 0,
      engine: { mode: 'normal', previewDictionary: previewKind },
      elapsedMs: Date.now() - startedAt
    };
  }

  const batches = previewKind
    ? await getPreviewAnalyzer(previewKind).analyzeBatch(sourceLines)
    : await analyzer.analyzeBatch(sourceLines);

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
    engine: { mode: 'normal', previewDictionary: previewKind },
    elapsedMs: Date.now() - startedAt
  };
}

/**
 * 试跑用的进程内分析器，按词典 id 复用。
 *
 * 必须复用而不是每次新建：加载一套词典（UniDic 约 200MB）要近一秒，
 * 而试跑是交互式操作。上限 2 份是为了兜住内存——词典是 native 侧的大对象，
 * 留太多份会让常驻内存失控；超过上限时丢掉最久未用的引用，交给 GC 回收。
 */
const previewAnalyzers = new Map<string, LinderaAnalyzer>();
const PREVIEW_ANALYZER_LIMIT = 2;

function getPreviewAnalyzer(jaDictKind: string): LinderaAnalyzer {
  const cached = previewAnalyzers.get(jaDictKind);
  if (cached) {
    // 刷新最近使用顺序
    previewAnalyzers.delete(jaDictKind);
    previewAnalyzers.set(jaDictKind, cached);
    return cached;
  }
  const dictPaths = resolveDictPaths();
  const created = new LinderaAnalyzer({
    dictDir: dictPaths.dictDir,
    userDictDir: dictPaths.userDictDir,
    jaDictKind,
    quiet: true
  });
  previewAnalyzers.set(jaDictKind, created);
  while (previewAnalyzers.size > PREVIEW_ANALYZER_LIMIT) {
    const oldest = previewAnalyzers.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    previewAnalyzers.delete(oldest);
  }
  return created;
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
