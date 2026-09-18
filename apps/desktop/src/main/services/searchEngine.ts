import {
  containsHan,
  containsHangul,
  expandKanaVariants,
  expandKanjiVariants,
  expandReadingCandidates,
  normalizeJapaneseInput
} from '@okashi/jp-nlp';
import type { MediaKind } from '@okashi/core';
import type {
  GroupedSearchResult,
  QueryTokenMeta,
  SearchHitItem,
  SearchQueryMeta,
  SearchTokenHit
} from '@shared/types/search.js';

interface NormalizedSearchWord {
  originalWord: string;
  normalizedWord: string;
  hiraganaWord: string;
  normalizedByWanakana: boolean;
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

const SEARCH_CANDIDATE_BUDGET = 32;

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

function normalizeSearchWord(word: string): NormalizedSearchWord {
  const trimmed = word.trim();
  if (containsHangul(trimmed)) {
    return {
      originalWord: trimmed,
      normalizedWord: trimmed,
      hiraganaWord: trimmed,
      normalizedByWanakana: false
    };
  }
  return normalizeJapaneseInput(word);
}

function isContentTokenPos(pos?: string): boolean {
  const normalized = pos?.trim() ?? '';
  if (!normalized) {
    return false;
  }

  return !(normalized.startsWith('助詞') || normalized.startsWith('助動詞') || normalized.startsWith('記号'));
}

function shouldPreferWholeWordSearch(tokens: QueryTokenMeta[], normalizedWord: string): boolean {
  if (!normalizedWord.trim() || /\s/.test(normalizedWord)) {
    return false;
  }

  const contentTokens = tokens.filter((token) => isContentTokenPos(token.pos));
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
  const normalizedInput = normalizeSearchWord(word);
  if (!analyzer || !searchService) {
    return {
      results: [],
      query: {
        originalWord: normalizedInput.originalWord,
        word: normalizedInput.normalizedWord,
        normalizedByWanakana: normalizedInput.normalizedByWanakana,
        candidates: [],
        tokens: []
      }
    };
  }

  const analysis = analyzer.analyzeForSearch
    ? await analyzer.analyzeForSearch(normalizedInput.normalizedWord)
    : { routed: await analyzer.analyze(normalizedInput.normalizedWord), jaPath: null };

  const analyzed = analysis.jaPath && analysis.jaPath.length > 0 ? analysis.jaPath : analysis.routed;
  const queryTokens: QueryTokenMeta[] = analyzed.map((token) => ({
    surface: token.surface,
    base: token.base,
    pos: token.pos,
    reading: token.reading
  }));

  const wholeWordCandidates = new Set<string>();
  if (normalizedInput.originalWord) {
    wholeWordCandidates.add(normalizedInput.originalWord);
  }
  if (normalizedInput.normalizedWord) {
    wholeWordCandidates.add(normalizedInput.normalizedWord);
  }
  if (normalizedInput.hiraganaWord && normalizedInput.hiraganaWord !== normalizedInput.normalizedWord) {
    wholeWordCandidates.add(normalizedInput.hiraganaWord);
  }
  // 纯假名查询补另一脚本形（かわいい ↔ カワイイ），整词优先路径同样跨形。
  for (const term of [...wholeWordCandidates]) {
    for (const variant of expandKanaVariants(term)) {
      wholeWordCandidates.add(variant);
    }
  }

  const expandedWholeWordCandidates = [...wholeWordCandidates];

  if (shouldPreferWholeWordSearch(queryTokens, normalizedInput.normalizedWord)) {
    const wholeWordHits = (await searchService.searchAny?.(expandedWholeWordCandidates)) ?? [];
    if (wholeWordHits.length > 0) {
      return {
        results: groupSearchResults(wholeWordHits),
        query: {
          originalWord: normalizedInput.originalWord,
          word: normalizedInput.normalizedWord,
          normalizedByWanakana: normalizedInput.normalizedByWanakana,
          candidates: expandedWholeWordCandidates,
          tokens: queryTokens
        }
      };
    }
  }

  const expandedCandidates = new Set<string>(expandedWholeWordCandidates);
  for (const tokenSource of [analyzed, analysis.routed]) {
    const contentTokens = tokenSource.filter((token) => isContentTokenPos(token.pos));
    for (const token of contentTokens) {
      const base = token.base?.trim() ?? '';
      if (base) {
        expandedCandidates.add(base);
      }
    }
    // 跨形召回：ja 实词 token 的 reading（+假名脚本变体）入候选，配合 reading 列
    // 匹配命中 可愛い ↔ かわいい ↔ カワイイ（zh 拼音/ko 谚文不入候选；
    // 助词读音如 を 会淹没结果，仅与 base 同口径取实词）。
    for (const reading of expandReadingCandidates(contentTokens)) {
      expandedCandidates.add(reading);
    }
  }

  for (const term of [...expandedCandidates]) {
    if (!containsHan(term)) {
      continue;
    }
    for (const variant of expandKanjiVariants(term)) {
      expandedCandidates.add(variant);
    }
  }
  const finalCandidates = [...expandedCandidates].slice(0, SEARCH_CANDIDATE_BUDGET);
  const hits =
    (await searchService.searchAny?.(finalCandidates, {
      primaryTerm: normalizedInput.originalWord
    })) ?? [];

  return {
    results: groupSearchResults(hits),
    query: {
      originalWord: normalizedInput.originalWord,
      word: normalizedInput.normalizedWord,
      normalizedByWanakana: normalizedInput.normalizedByWanakana,
      candidates: finalCandidates,
      tokens: queryTokens
    }
  };
}
