import Database from 'better-sqlite3';
import { isJapanese as wanakanaIsJapanese, toHiragana as wanakanaToHiragana, toKana } from 'wanakana';
import type { GroupedSearchResult, QueryTokenMeta, SearchHitItem, SearchQueryMeta, SearchTokenHit } from '../types/search.js';

interface NormalizedSearchWord {
  originalWord: string;
  normalizedWord: string;
  hiraganaWord: string;
  normalizedByWanakana: boolean;
}

interface SearchAnalyzerLike {
  analyze(text: string): Promise<Array<{ surface: string; base: string; pos: string; reading?: string }>>;
}

interface SearchServiceLike {
  searchAny?: (terms: string[]) => Promise<Array<{ songId: string; time: number; rawText?: string; tokens: SearchTokenHit[] }>>;
}

export interface SearchApiResponse {
  results: GroupedSearchResult[];
  query: SearchQueryMeta;
}

function normalizeSearchWord(word: string): NormalizedSearchWord {
  const originalWord = word.trim();
  if (!originalWord) {
    return {
      originalWord: '',
      normalizedWord: '',
      hiraganaWord: '',
      normalizedByWanakana: false
    };
  }

  const normalizedWord = wanakanaIsJapanese(originalWord)
    ? originalWord
    : toKana(originalWord, { IMEMode: true });

  return {
    originalWord,
    normalizedWord,
    hiraganaWord: wanakanaToHiragana(normalizedWord),
    normalizedByWanakana: normalizedWord !== originalWord
  };
}

function splitDictionaryCell(value: string): string[] {
  return value
    .split(/\s*\|\s*|\s*；\s*|\s*;\s*|\s*、\s*|\s*／\s*|\s*\/\s*/g)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

async function expandSearchCandidatesWithDictionary(terms: string[], jmdictDbPath: string): Promise<string[]> {
  const baseTerms = [...new Set(terms.map((term) => term.trim()).filter((term) => term.length > 0))].slice(0, 16);
  if (baseTerms.length === 0 || !jmdictDbPath) {
    return baseTerms;
  }

  const expanded = new Set(baseTerms);
  let db: Database.Database | undefined;
  try {
    db = new Database(jmdictDbPath, { readonly: true });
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
      return [...expanded].slice(0, 16);
    }

    const columns = db.prepare(`PRAGMA table_info(${tableName});`).all() as Array<{ name: string }>;
    const hasJapanese = columns.some((column) => column.name === 'japanese');
    const hasKanji = columns.some((column) => column.name === 'kanji');
    const hasKana = columns.some((column) => column.name === 'kana');

    const termColumns = [
      hasJapanese ? 'japanese' : null,
      hasKanji ? 'kanji' : null,
      hasKana ? 'kana' : null
    ].filter((column): column is string => Boolean(column));

    if (termColumns.length === 0) {
      return [...expanded].slice(0, 16);
    }

    const whereClause = termColumns.map((column) => `${column} LIKE ?`).join(' OR ');
    const statement = db.prepare(
      `
        SELECT ${termColumns.join(', ')}
        FROM ${tableName}
        WHERE ${whereClause}
        LIMIT 20
      `
    );

    for (const term of baseTerms) {
      const rows = statement.all(...termColumns.map(() => `%${term}%`)) as Array<Record<string, unknown>>;
      for (const row of rows) {
        const rowVariants = new Set<string>();
        for (const column of termColumns) {
          const value = typeof row[column] === 'string' ? row[column].trim() : '';
          if (!value) {
            continue;
          }
          for (const variant of splitDictionaryCell(value)) {
            rowVariants.add(variant);
          }
        }

        if (!rowVariants.has(term)) {
          continue;
        }

        for (const variant of rowVariants) {
          if (variant.length > 0) {
            expanded.add(variant);
          }
        }
      }
    }
  } catch {
    return [...expanded].slice(0, 16);
  } finally {
    db?.close();
  }

  return [...expanded].slice(0, 16);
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
    hits: lines.sort((left, right) => left.time - right.time)
  }));
}

export async function executeSearch(
  word: string,
  analyzer: SearchAnalyzerLike | null,
  searchService: SearchServiceLike | null,
  jmdictDbPath: string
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

  const analyzed = await analyzer.analyze(normalizedInput.normalizedWord);
  const queryTokens: QueryTokenMeta[] = analyzed.map((token) => ({
    surface: token.surface,
    base: token.base,
    pos: token.pos,
    reading: token.reading
  }));

  const wholeWordCandidates = new Set<string>();
  if (normalizedInput.normalizedWord) {
    wholeWordCandidates.add(normalizedInput.normalizedWord);
  }
  if (normalizedInput.hiraganaWord && normalizedInput.hiraganaWord !== normalizedInput.normalizedWord) {
    wholeWordCandidates.add(normalizedInput.hiraganaWord);
  }

  const expandedWholeWordCandidates = [...new Set([
    ...wholeWordCandidates,
    ...(await expandSearchCandidatesWithDictionary([...wholeWordCandidates], jmdictDbPath))
  ])];

  if (shouldPreferWholeWordSearch(queryTokens, normalizedInput.normalizedWord)) {
    const wholeWordHits = await searchService.searchAny?.(expandedWholeWordCandidates) ?? [];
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

  const directCandidates = new Set<string>(expandedWholeWordCandidates);
  const expansionSeeds = new Set<string>();
  for (const token of analyzed) {
    if (!isContentTokenPos(token.pos)) {
      continue;
    }

    const base = token.base?.trim() ?? '';
    if (!base) {
      continue;
    }

    directCandidates.add(base);
    expansionSeeds.add(base);
  }

  const expandedCandidates = [...new Set([
    ...directCandidates,
    ...(await expandSearchCandidatesWithDictionary(
      expansionSeeds.size > 0 ? [...expansionSeeds] : [...directCandidates],
      jmdictDbPath
    ))
  ])];
  const hits = await searchService.searchAny?.(expandedCandidates) ?? [];

  return {
    results: groupSearchResults(hits),
    query: {
      originalWord: normalizedInput.originalWord,
      word: normalizedInput.normalizedWord,
      normalizedByWanakana: normalizedInput.normalizedByWanakana,
      candidates: expandedCandidates,
      tokens: queryTokens
    }
  };
}
