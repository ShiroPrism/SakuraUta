import { SqliteSearchService } from '@okashi/search';
import { audioSourceKindFromSourceId, type SongAudioSourceKind } from '@okashi/core';
import {
  DEFAULT_JA_DICT_KIND,
  DEFAULT_ZH_DICT_KIND,
  LinderaAnalyzer,
  WorkerAnalyzer,
  buildJapaneseTokenRomaji,
  detectLanguage,
  findTokenizerDictionary,
  resolveDictPaths
} from '@okashi/nlp';

import type { SearchApiResponse, SearchMode, SearchPageRequest } from '@shared/types/search.js';
import type { TokenDetail } from '@shared/types/tokenization.js';
import type { TokenizeApiResponse, TokenizeLineResult } from '@shared/types/tokenize.js';
import { executeSearch } from './searchEngine.js';
import { getLibraryRevision } from './libraryEvents.js';
import { openIndexReadOnce } from './indexDb.js';
import { resolveAudioPath, resolveAudioSource, resolveCoverSource } from './fileResolver.js';
import { getRemoteTrackMetaMap } from './remoteLibraryService.js';
import {
  getWorkspacePaths,
  readOnlineServicesSettings,
  resolveEffectiveJaDictKind,
  resolveEffectiveZhDictKind
} from './workspaceConfig.js';

let analyzer: WorkerAnalyzer | null = null;
let searchService: SqliteSearchService | null = null;
let currentDbPath = '';
/** 查询侧当前实际生效的日语分词词典 id（与索引同源，见 initializeServices）。 */
let currentJaDictKind = DEFAULT_JA_DICT_KIND;
/** 查询侧当前实际生效的中文分词词典 id（与索引同源）。 */
let currentZhDictKind = DEFAULT_ZH_DICT_KIND;

export function getAnalyzer(): WorkerAnalyzer | null {
  return analyzer;
}

export function getCurrentDbPath(): string {
  return currentDbPath;
}

export function isReady(): boolean {
  return Boolean(analyzer && searchService);
}

/**
 * 初始化 / 重载查询侧，**全局串行**。
 *
 * ⚠️ 为什么串行化落在本函数而不是只落在调用方：本函数是「先 terminate 旧 worker、
 * 再建新的」，两次并发进入除了互相掐掉对方刚建的 worker，还会把其中一个新实例变成
 * **永远不会被 terminate 的孤儿**（后写入 `analyzer` 的存活，另一个线程连同整份词典
 * 留在内存里直到进程退出）。调用方有四条：启动（`main/index.ts`）、自动增量索引收尾、
 * 重建收尾、词典下载完成钩子（`reinitializeServices`）——只给钩子排队挡不住
 * 「钩子 vs 索引收尾」这一对，所以队列放在这里。
 */
let initChain: Promise<void> = Promise.resolve();

export function initializeServices(): Promise<void> {
  const run = initChain.then(() => runInitializeServices());
  // 队列本身必须永远可继续：某一次失败只回给它的调用方，不毒化后续排队者。
  initChain = run.catch(() => undefined);
  return run;
}

async function runInitializeServices(): Promise<void> {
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

  // 试跑分析器也要一起丢掉：它们把「词典缺失」缓存成 `loaded: null`（见
  // `LinderaAnalyzer.getLang`），没有失效入口 —— 刚下载完的词典在调试页仍会
  // 报缺失。清空后按需重建，代价只是一次惰性加载。
  previewAnalyzers.clear();

  // 查询侧取**生效值**（当前索引实际用的那套），不是用户选择的目标值：
  // 换词典要付一次全库重建，在重建完成前查询侧必须与索引同源，否则会静默错配
  // （ADR-0020）。重建成功并回填生效值后再次进入本函数，才真正切换。
  currentJaDictKind = await resolveEffectiveJaDictKind();
  currentZhDictKind = await resolveEffectiveZhDictKind();
  analyzer = createAnalyzer(resolveDictPaths(), currentJaDictKind, currentZhDictKind);
  searchService = new SqliteSearchService({ dbPath: resolvedDbPath });
}

function createAnalyzer(
  dictPaths: { dictDir: string; bundledDictDir?: string; userDictDir: string },
  jaDictKind: string,
  zhDictKind: string
): WorkerAnalyzer {
  return new WorkerAnalyzer({
    dictDir: dictPaths.dictDir,
    bundledDictDir: dictPaths.bundledDictDir,
    userDictDir: dictPaths.userDictDir,
    jaDictKind,
    zhDictKind
  });
}

/**
 * 重载查询侧（分析器 + 搜索服务）；供词典下载完成钩子调用。
 *
 * 串行化已下沉到 `initializeServices`（对全部调用方生效）；这里只多一层语义：
 * 重载失败不进 `catch` 之外——重载失败不应让调用方（下载完成钩子）以为下载失败。
 */
export function reinitializeServices(): Promise<void> {
  return initializeServices().catch((error: unknown) => {
    console.error('[search-runtime] 重载失败：', error);
  });
}

/** 当前查询侧实际使用的日语分词词典 id（与索引同源）。 */
export function getJaDictKind(): string {
  return currentJaDictKind;
}

/** 当前查询侧实际使用的中文分词词典 id（与索引同源）。 */
export function getZhDictKind(): string {
  return currentZhDictKind;
}

export const handleResolveAudioPath = (songId: string): Promise<string | null> =>
  resolveAudioPath(currentDbPath, songId);
export const handleResolveAudioSource = (songId: string) => resolveAudioSource(currentDbPath, songId);
export const handleResolveCoverSource = (songId: string) => resolveCoverSource(currentDbPath, songId);

function resolveLocalAudioSourceMap(dbPath: string, songIds: string[]): Map<string, SongAudioSourceKind> {
  const result = new Map<string, SongAudioSourceKind>();
  if (!dbPath || songIds.length === 0) {
    return result;
  }
  let db;
  try {
    db = openIndexReadOnce(dbPath);
    const placeholders = songIds.map(() => '?').join(', ');
    const rows = db
      .prepare(`SELECT song_id, source_id FROM song_state WHERE song_id IN (${placeholders})`)
      .all(...songIds) as Array<{ song_id: string; source_id: string | null }>;
    for (const row of rows) {
      result.set(row.song_id, audioSourceKindFromSourceId(row.source_id));
    }
  } catch {
    // 读降级时省略标注，不阻断搜索返回
  } finally {
    db?.close();
  }
  return result;
}

export async function handleSearch(
  word: string,
  mode: SearchMode = 'vocabulary',
  page?: SearchPageRequest
): Promise<SearchApiResponse> {
  const { showOnlinePlaylists } = await readOnlineServicesSettings();
  // 远程命中的展示元数据解析（ADR-0042）：读面在 remoteLibraryService（与索引库同源），
  // 解析器经参数注入 —— searchEngine 不知道也不该知道"库从哪来"。
  return executeSearch(word, analyzer, searchService, {
    mode,
    page,
    mediaFilter: page?.mediaFilter,
    excludeRemote: !showOnlinePlaylists,
    revision: getLibraryRevision(),
    resolveRemoteMeta: (songIds) => getRemoteTrackMetaMap(currentDbPath, songIds),
    resolveLocalAudioSources: (songIds) => resolveLocalAudioSourceMap(currentDbPath, songIds)
  });
}

/**
 * 分词调试页（`POST /api/tokenize`）：对任意文本做**实时**分词。
 *
 * 与 `/api/line-tokens` 的区别：后者读 `lyric_tokens` 表（建库期入库的分词），
 * 本函数直接调引擎，不读库、不写库、不 `emitLibraryUpdated`——调试行为不得
 * 影响曲库版本与派生数据缓存（ADR-0018 的缓存归属只认曲库变更）。
 *
 * **词典即语种**：整段强制语种取所选词典的 `language` 字段（`forcedLanguage`），
 * 不再逐行自动检测——纯汉字行没有假名线索，自动检测必然判 zh，与用户选的日语
 * 词典分裂。查询语种判定仍只有 `detectLanguage` 一处真相（ADR-0010/0017）。
 *
 * 按行切分后一次性走 `analyzeBatch`：worker 协议里这是一条消息，
 * 而逐行 `analyze` 会发 N 条；现在每行的 context 都带同一个强制语种。
 *
 * `previewDictionary` 的含义由所选词典的语种决定（ADR-0020 / ADR-0057）：
 *   - 日语候选词典 → 改用该词典**试跑**（`jaPreview`），同时提示"索引未重建"；
 *   - 中文候选词典 → 用该词典试跑中文分词（`zhPreview`），只影响本页，不提重建；
 *   - 已安装的韩语词典 → 只切换本页解析语种，走共享 worker analyzer；
 *   - 未知 id → 回落当前生效日语词典（`findTokenizerDictionary` 返回 undefined）。
 * 试跑与强制语种全程零副作用：不碰词典选择、不写库、不写缓存。
 */
export async function handleTokenize(text: string, previewDictionary?: string | null): Promise<TokenizeApiResponse> {
  if (!analyzer) {
    throw new Error('Search backend is not ready');
  }

  const previewSpec = previewDictionary ? findTokenizerDictionary(previewDictionary) : undefined;
  const selectedId = previewSpec?.id ?? currentJaDictKind;
  const language = previewSpec?.language ?? 'ja';
  // 「试跑」只对日语产生「索引未重建」提示；中文两套词典只影响本页解析。
  const jaPreview = previewSpec?.language === 'ja' && selectedId !== currentJaDictKind ? selectedId : null;
  const zhPreview = previewSpec?.language === 'zh' && selectedId !== currentZhDictKind ? selectedId : null;

  const startedAt = Date.now();
  const sourceLines = text.replace(/\r\n?/g, '\n').split('\n');

  if (text.trim().length === 0) {
    return {
      lines: [],
      lineCount: 0,
      tokenCount: 0,
      engine: { mode: 'normal', dictionary: selectedId, language, previewDictionary: jaPreview },
      elapsedMs: Date.now() - startedAt
    };
  }

  const contexts = sourceLines.map(() => ({ forcedLanguage: language }));
  const target = jaPreview
    ? getPreviewAnalyzer(jaPreview, undefined)
    : zhPreview
      ? getPreviewAnalyzer(undefined, zhPreview)
      : analyzer;
  const batches = await target.analyzeBatch(sourceLines, contexts);

  let tokenCount = 0;
  const lines: TokenizeLineResult[] = sourceLines.map((line, index) => {
    const rawTokens = batches[index] ?? [];
    const tokens: TokenDetail[] = rawTokens.map((token) => ({
      surface: token.surface,
      base: token.base,
      pos: token.pos,
      reading: token.reading,
      // 罗马音与语种都由引擎侧数据派生：renderer 不得自行实现 NLP 逻辑
      // （apps/desktop/AGENTS.md：NLP 能力统一通过 @okashi/nlp 暴露）。
      romaji: buildJapaneseTokenRomaji({ surface: token.surface, reading: token.reading }),
      // 这行赋值同时是编译期锁定：token.lang 是引擎的 LanguageCode，
      // 若引擎新增语种而 shared 的 TokenLang 未跟进，此处会报类型错误。
      lang: token.lang
    }));

    tokenCount += tokens.length;

    return {
      lineIndex: index,
      text: line,
      // 行语言 = 路由结果，不能取首个 token：混合行可能是 en 开头、ja 结尾，
      // 但整行仍是 ja（句级 TTS / 语法 / 纯汉字覆写都依赖它）。
      // 纯符号/空白行 detectLanguage 返回 null，与无 token 时一致。
      lang: detectLanguage(line, { forcedLanguage: language }),
      tokens
    };
  });

  return {
    lines,
    lineCount: sourceLines.length,
    tokenCount,
    engine: { mode: 'normal', dictionary: selectedId, language, previewDictionary: jaPreview },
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

function getPreviewAnalyzer(jaDictKind: string | undefined, zhDictKind: string | undefined): LinderaAnalyzer {
  const cacheKey = jaDictKind ? `ja:${jaDictKind}` : `zh:${zhDictKind}`;
  const cached = previewAnalyzers.get(cacheKey);
  if (cached) {
    // 刷新最近使用顺序
    previewAnalyzers.delete(cacheKey);
    previewAnalyzers.set(cacheKey, cached);
    return cached;
  }
  const dictPaths = resolveDictPaths();
  const created = new LinderaAnalyzer({
    dictDir: dictPaths.dictDir,
    bundledDictDir: dictPaths.bundledDictDir,
    userDictDir: dictPaths.userDictDir,
    jaDictKind: jaDictKind ?? currentJaDictKind,
    zhDictKind: zhDictKind ?? currentZhDictKind,
    quiet: true
  });
  previewAnalyzers.set(cacheKey, created);
  while (previewAnalyzers.size > PREVIEW_ANALYZER_LIMIT) {
    const oldest = previewAnalyzers.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    previewAnalyzers.delete(oldest);
  }
  return created;
}

// 词频统计的响应整形已收敛到 `main/usecases/wordStats.ts`（ADR-0038 决策 4）：
// 本模块只负责 searchService 的生命周期与查询转发，不再持有词性白名单与 API 形状。
