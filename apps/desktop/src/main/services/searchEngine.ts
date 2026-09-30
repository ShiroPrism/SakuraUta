import { buildSearchCandidates, SEARCH_CANDIDATE_BUDGET, SEARCH_CANDIDATE_PRESETS } from '@okashi/jp-nlp';
import { isRecallContentPos, type MediaKind } from '@okashi/core';
import type {
  GroupedSearchResult,
  QueryTokenMeta,
  SearchHitItem,
  SearchQueryMeta,
  SearchTokenHit
} from '@shared/types/search.js';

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

interface SearchServiceLike {
  searchAny?: (
    terms: string[],
    options?: { primaryTerm?: string }
  ) => Promise<
    Array<{ songId: string; time: number; rawText?: string; mediaKind: MediaKind; tokens: SearchTokenHit[] }>
  >;
}

export interface SearchApiResponse {
  results: GroupedSearchResult[];
  query: SearchQueryMeta;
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
  hits: Array<{ songId: string; time: number; rawText?: string; mediaKind: MediaKind; tokens: SearchTokenHit[] }>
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
      tokens: hit.tokens
    });
    grouped.set(hit.songId, group);
  }

  return [...grouped.entries()].map(([songId, group]) => ({
    songId,
    mediaKind: group.mediaKind,
    hits: group.lines
  }));
}

export async function executeSearch(
  word: string,
  analyzer: SearchAnalyzerLike | null,
  searchService: SearchServiceLike | null
): Promise<SearchApiResponse> {
  if (!analyzer || !searchService) {
    // C6（审计 A-08）：后端未就绪**显式报错**，不再返回空结果 —— 空结果会让界面
    // 显示「没有找到结果」，与「查询坏了」不可区分。启动期 bootstrap 在开窗前完成，
    // 走到这里通常意味着初始化失败（如索引库不可用），属于该被看见的错误。
    throw new Error('搜索后端未就绪（analyzer / searchService 未初始化）');
  }

  // 召回编排的单一实现（@okashi/jp-nlp buildSearchCandidates，ADR-0039 / 审计 A-03）：
  // 归一化（hangul 守卫 + romaji）→ 双路分析 → L1 词形层 → L2 token 层 → L3 汉字变体层。
  // 桌面端的 flag 组合固化在 SEARCH_CANDIDATE_PRESETS.desktop；候选数组由 golden
  // 门禁钉住（pnpm check:search-recall），改口径必须先过它并记 change-log。
  const { wordLayer, candidates, normalized, analyzed } = await buildSearchCandidates(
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

  if (shouldPreferWholeWordSearch(queryTokens, normalized.normalizedWord)) {
    // 整词优先早退：wordLayer **不做预算截断**、且**刻意不带 primaryTerm**（换了排序键）
    // —— 两条都是既有行为（design.md §6），别顺手"修"。
    const wholeWordHits = (await searchService.searchAny?.(wordLayer)) ?? [];
    if (wholeWordHits.length > 0) {
      return {
        results: groupSearchResults(wholeWordHits),
        query: {
          originalWord: normalized.originalWord,
          word: normalized.normalizedWord,
          normalizedByWanakana: normalized.normalizedByWanakana,
          candidates: wordLayer,
          tokens: queryTokens
        }
      };
    }
  }

  const finalCandidates = candidates.slice(0, SEARCH_CANDIDATE_BUDGET);
  const hits =
    (await searchService.searchAny?.(finalCandidates, {
      primaryTerm: normalized.originalWord
    })) ?? [];

  return {
    results: groupSearchResults(hits),
    query: {
      originalWord: normalized.originalWord,
      word: normalized.normalizedWord,
      normalizedByWanakana: normalized.normalizedByWanakana,
      candidates: finalCandidates,
      tokens: queryTokens
    }
  };
}
