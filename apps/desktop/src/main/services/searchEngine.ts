import {
  buildSearchCandidates,
  collectPrimaryBaseForms,
  SEARCH_CANDIDATE_BUDGET,
  SEARCH_CANDIDATE_PRESETS,
  shouldPreferNarrowCandidates
} from '@okashi/nlp';
import { isRecallContentPos, isRemoteSongId, type MediaKind, type SongAudioSourceKind } from '@okashi/core';
import type { SearchPageOptions, SearchPageResult } from '@okashi/search';
import type {
  GroupedSearchResult,
  QueryTokenMeta,
  SearchApiResponse,
  SearchHitItem,
  SearchMediaFilter,
  SearchMode,
  SearchPageMeta,
  SearchPageRequest,
  SearchQueryMeta,
  SearchTokenHit
} from '@shared/types/search.js';

/** 远程命中的展示元数据（标题/艺人来自 `remote_tracks`，ADR-0042；本地条目不填）。 */
export interface RemoteHitMeta {
  title: string;
  artists: string[];
}

export type RemoteHitMetaResolver = (songIds: string[]) => Map<string, RemoteHitMeta>;
export type LocalAudioSourceResolver = (songIds: string[]) => Map<string, SongAudioSourceKind>;

export interface ExecuteSearchOptions {
  /** 搜索模式：缺省 vocabulary；raw 走原文搜索，不依赖分析器。 */
  mode?: SearchMode;
  /**
   * 远程曲目的展示元数据解析（主进程侧注入：`remoteLibraryService` 批量读 `remote_tracks`）。
   * 不注入时远程命中退回 songId 原文（仅用于测试/极端降级；产品路径恒注入）。
   */
  resolveRemoteMeta?: RemoteHitMetaResolver;
  /** 本地条目的音源类型批量解析（识别 `'youtube'` 外链音源曲目）。 */
  resolveLocalAudioSources?: LocalAudioSourceResolver;
  /** 分页请求；缺省时返回全量（仅供测试 / 内部调用）。 */
  page?: SearchPageRequest;
  /** 媒体筛选；缺省 / 'all' = 全部。 */
  mediaFilter?: SearchMediaFilter;
  /** 排除 `remote:` 在线歌单曲目（ADR-0080：在线歌单默认隐藏时生效）。 */
  excludeRemote?: boolean;
  /** 曲库版本；分页响应回传，供 renderer 判断是否重置到第 1 页。 */
  revision?: number;
}

interface SearchTokenLike {
  surface: string;
  base: string;
  pos: string;
  reading?: string;
  lang?: 'ja' | 'ko' | 'zh' | 'en';
}

interface SearchAnalyzerLike {
  analyze(text: string): Promise<SearchTokenLike[]>;
  analyzeForSearch?(text: string): Promise<{ routed: SearchTokenLike[]; jaPath: SearchTokenLike[] | null }>;
}

type SearchHitLike = {
  songId: string;
  time: number;
  rawText?: string;
  mediaKind: MediaKind;
  tokens: SearchTokenHit[];
  matches?: SearchHitItem['matches'];
};

interface SearchServiceLike {
  searchAny?: (
    terms: string[],
    options?: { primaryTerm?: string; primaryBaseForms?: string[]; mediaKind?: MediaKind; excludeRemote?: boolean }
  ) => Promise<SearchHitLike[]>;
  searchPage?: (terms: string[], options?: SearchPageOptions) => Promise<SearchPageResult>;
  searchRaw?: (query: string, options?: { mediaKind?: MediaKind; excludeRemote?: boolean }) => Promise<SearchHitLike[]>;
  searchRawPage?: (query: string, options?: SearchPageOptions) => Promise<SearchPageResult>;
}

function pageMetaFromResult(result: SearchPageResult, revision: number): SearchPageMeta {
  return {
    totalHits: result.totalHits,
    totalGroups: result.totalGroups,
    nextCursor: result.nextCursor,
    hasMore: result.hasMore,
    revision
  };
}

function pageMetaFromHits(hits: readonly SearchHitLike[], revision: number): SearchPageMeta {
  return {
    totalHits: hits.length,
    totalGroups: new Set(hits.map((hit) => hit.songId)).size,
    nextCursor: null,
    hasMore: false,
    revision
  };
}

function emptyPageMeta(revision: number): SearchPageMeta {
  return { totalHits: 0, totalGroups: 0, nextCursor: null, hasMore: false, revision };
}

/**
 * 「整词优先」判定：normalizedWord 无空白 && content token ≥2 && 全部 `動詞*`。
 * content 判定用 core 的**召回口径** `isRecallContentPos`（排除式；与词频统计口径
 * `isContentPos` 是刻意并存的两条规则，ADR-0039 —— 合并会静默改变召回与本判定）。
 */
function shouldPreferWholeWordSearch(tokens: QueryTokenMeta[], normalizedWord: string): boolean {
  if (!normalizedWord.trim() || /\s/.test(normalizedWord)) {
    return false;
  }

  const contentTokens = tokens.filter((token) => isRecallContentPos(token.pos));
  if (contentTokens.length < 2) {
    return false;
  }

  return contentTokens.every((token) => (token.pos?.trim() ?? '').startsWith('動詞'));
}

function groupSearchResults(
  hits: SearchHitLike[],
  resolveRemoteMeta?: RemoteHitMetaResolver,
  resolveLocalAudioSources?: LocalAudioSourceResolver
): GroupedSearchResult[] {
  const grouped = new Map<string, { mediaKind: MediaKind; lines: SearchHitItem[] }>();
  for (const hit of hits) {
    // mediaKind 由每行带出（ADR-0027 §4.4）：同一 songId 的行必然同类型，
    // 取首个命中的值即可，供卡片徽标直接读取。
    const group = grouped.get(hit.songId) ?? { mediaKind: hit.mediaKind, lines: [] };
    group.lines.push({
      songId: hit.songId,
      time: hit.time,
      rawText: hit.rawText,
      mediaKind: hit.mediaKind,
      tokens: hit.tokens,
      matches: hit.matches
    });
    grouped.set(hit.songId, group);
  }

  // 远程组的展示元数据批量解析（ADR-0042）：一次查询覆盖结果集里的全部 `remote:` songId。
  const remoteSongIds = [...grouped.keys()].filter((songId) => isRemoteSongId(songId));
  const remoteMeta = remoteSongIds.length > 0 ? resolveRemoteMeta?.(remoteSongIds) : undefined;
  const localSongIds = [...grouped.keys()].filter((songId) => !isRemoteSongId(songId));
  const localAudioSources =
    localSongIds.length > 0 && resolveLocalAudioSources ? resolveLocalAudioSources(localSongIds) : undefined;

  return [...grouped.entries()].map(([songId, group]) => {
    if (!isRemoteSongId(songId)) {
      // 本地条目：不填展示字段 —— renderer 沿用既有 songId 派生（`stripMediaPrefix` +
      // `parseSongIdFallback`），行为逐字不变。
      return {
        songId,
        mediaKind: group.mediaKind,
        origin: 'local' as const,
        ...(localAudioSources ? { audioSource: localAudioSources.get(songId) ?? ('local' as const) } : {}),
        hits: group.lines
      };
    }
    const meta = remoteMeta?.get(songId);
    return {
      songId,
      mediaKind: group.mediaKind,
      origin: 'remote' as const,
      displayTitle: meta?.title,
      displayArtist: meta?.artists.join('、') || undefined,
      hits: group.lines
    };
  });
}

export async function executeSearch(
  word: string,
  analyzer: SearchAnalyzerLike | null,
  searchService: SearchServiceLike | null,
  options?: ExecuteSearchOptions
): Promise<SearchApiResponse> {
  const revision = options?.revision ?? 0;
  const pageRequest = options?.page;
  const mediaFilter = options?.mediaFilter ?? pageRequest?.mediaFilter;
  const mediaKind = mediaFilter === 'audio' || mediaFilter === 'video' ? mediaFilter : undefined;
  const excludeRemoteOption = options?.excludeRemote ? { excludeRemote: true } : {};
  const mediaOption = { ...(mediaKind ? { mediaKind } : {}), ...excludeRemoteOption };
  const hasFilterOptions = mediaKind !== undefined || options?.excludeRemote === true;
  const pageOptions: SearchPageOptions | undefined = pageRequest
    ? { cursor: pageRequest.cursor, targetHits: pageRequest.limit, ...mediaOption }
    : undefined;

  if (options?.mode === 'raw') {
    if (!searchService) {
      throw new Error('搜索后端未就绪（searchService 未初始化）');
    }
    if (!searchService.searchRaw && !(pageOptions && searchService.searchRawPage)) {
      throw new Error('搜索后端未就绪（searchRaw 未实现）');
    }
    const query = word.trim();
    const queryMeta: SearchQueryMeta = {
      mode: 'raw',
      originalWord: query,
      word: query,
      normalizedByWanakana: false,
      candidates: [],
      tokens: []
    };
    if (!query) {
      return { results: [], query: queryMeta, page: emptyPageMeta(revision) };
    }
    if (pageOptions && searchService.searchRawPage) {
      const page = await searchService.searchRawPage(query, pageOptions);
      return {
        results: groupSearchResults(page.hits, options.resolveRemoteMeta, options.resolveLocalAudioSources),
        query: queryMeta,
        page: pageMetaFromResult(page, revision)
      };
    }
    if (!searchService.searchRaw) {
      throw new Error('搜索后端未就绪（searchRaw 未实现）');
    }
    const hits = await searchService.searchRaw(query, hasFilterOptions ? mediaOption : undefined);
    return {
      results: groupSearchResults(hits, options.resolveRemoteMeta, options.resolveLocalAudioSources),
      query: queryMeta,
      page: pageMetaFromHits(hits, revision)
    };
  }

  if (!analyzer || !searchService) {
    // C6（审计 A-08）：后端未就绪**显式报错**，不再返回空结果 —— 空结果会让界面
    // 显示「没有找到结果」，与「查询坏了」不可区分。启动期 bootstrap 在开窗前完成，
    // 走到这里通常意味着初始化失败（如索引库不可用），属于该被看见的错误。
    throw new Error('搜索后端未就绪（analyzer / searchService 未初始化）');
  }

  // 召回编排的单一实现（@okashi/nlp buildSearchCandidates，ADR-0039 / 审计 A-03）：
  // 归一化（hangul 守卫 + romaji）→ 双路分析 → L1 词形层 → L2 token 层 → L3 汉字变体层。
  // 桌面端的 flag 组合固化在 SEARCH_CANDIDATE_PRESETS.desktop；候选数组由 golden
  // 门禁钉住（pnpm check:search-recall），改口径必须先过它并记 change-log。
  const { wordLayer, candidates, narrowCandidates, normalized, analyzed, englishTokens } = await buildSearchCandidates(
    word,
    analyzer,
    SEARCH_CANDIDATE_PRESETS.desktop
  );
  const queryTokens: QueryTokenMeta[] = analyzed.map((token) => ({
    surface: token.surface,
    base: token.base,
    pos: token.pos,
    reading: token.reading
  }));
  // 「精确表面形 > 词典形 > 其它活用」排序用的查询词典形；与 CLI 共用同一提取口径。
  const primaryBaseForms = collectPrimaryBaseForms([...analyzed, ...englishTokens]);
  const makeQueryMeta = (candidateList: string[]): SearchQueryMeta => ({
    mode: 'vocabulary',
    originalWord: normalized.originalWord,
    word: normalized.normalizedWord,
    normalizedByWanakana: normalized.normalizedByWanakana,
    candidates: candidateList,
    tokens: queryTokens
  });

  const runVocabularyQuery = async (
    terms: string[],
    fullOptions?: { primaryTerm?: string; primaryBaseForms?: string[] }
  ): Promise<{ hits: SearchHitLike[]; page: SearchPageMeta; totalHits: number }> => {
    const hasQueryOptions = fullOptions !== undefined || hasFilterOptions;
    const queryOptions = hasQueryOptions ? { ...(fullOptions ?? {}), ...mediaOption } : undefined;
    if (pageOptions && searchService.searchPage) {
      const result = await searchService.searchPage(terms, { ...pageOptions, ...queryOptions });
      return { hits: result.hits, page: pageMetaFromResult(result, revision), totalHits: result.totalHits };
    }
    const hits = (await searchService.searchAny?.(terms, queryOptions)) ?? [];
    return { hits, page: pageMetaFromHits(hits, revision), totalHits: hits.length };
  };

  if (shouldPreferWholeWordSearch(queryTokens, normalized.normalizedWord)) {
    // 整词优先早退：wordLayer **不做预算截断**、且**刻意不带 primaryTerm**（换了排序键）
    // —— 两条都是既有行为（design.md §6），别顺手"修"。
    const wholeWord = await runVocabularyQuery(wordLayer);
    if (wholeWord.totalHits > 0) {
      return {
        results: groupSearchResults(wholeWord.hits, options?.resolveRemoteMeta, options?.resolveLocalAudioSources),
        query: makeQueryMeta(wordLayer),
        page: wholeWord.page
      };
    }
  }

  // 单个正文长词先查窄候选：只去掉单字 token 派生项（如 `潜在的 → 的`），
  // 保留读音 / 汉字变体 / 形态候选。零命中时回退完整候选，避免合法召回被截断。
  if (shouldPreferNarrowCandidates(analyzed, normalized.normalizedWord)) {
    const narrowTerms = narrowCandidates.slice(0, SEARCH_CANDIDATE_BUDGET);
    const narrow = await runVocabularyQuery(narrowTerms, {
      primaryTerm: normalized.originalWord,
      primaryBaseForms
    });
    if (narrow.totalHits > 0) {
      return {
        results: groupSearchResults(narrow.hits, options?.resolveRemoteMeta, options?.resolveLocalAudioSources),
        query: makeQueryMeta(narrowTerms),
        page: narrow.page
      };
    }
  }

  const finalCandidates = candidates.slice(0, SEARCH_CANDIDATE_BUDGET);
  const final = await runVocabularyQuery(finalCandidates, {
    primaryTerm: normalized.originalWord,
    primaryBaseForms
  });

  return {
    results: groupSearchResults(final.hits, options?.resolveRemoteMeta, options?.resolveLocalAudioSources),
    query: makeQueryMeta(finalCandidates),
    page: final.page
  };
}
