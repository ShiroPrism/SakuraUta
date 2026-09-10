import { containsHan, containsHangul, expandKanjiVariants, normalizeJapaneseInput } from '@okashi/jp-nlp';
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
  ) => Promise<Array<{ songId: string; time: number; rawText?: string; tokens: SearchTokenHit[] }>>;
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
  hits: Array<{ songId: string; time: number; rawText?: string; tokens: SearchTokenHit[] }>
): GroupedSearchResult[] {
  const grouped = new Map<string, SearchHitItem[]>();
  for (const hit of hits) {
    const lines = grouped.get(hit.songId) ?? [];
    lines.push({
      songId: hit.songId,
      time: hit.time,
      rawText: hit.rawText,
      tokens: hit.tokens
    });
    grouped.set(hit.songId, lines);
  }

  return [...grouped.entries()].map(([songId, lines]) => ({
    songId,
    hits: lines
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
    for (const token of tokenSource) {
      if (!isContentTokenPos(token.pos)) {
        continue;
      }

      const base = token.base?.trim() ?? '';
      if (!base) {
        continue;
      }

      expandedCandidates.add(base);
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
