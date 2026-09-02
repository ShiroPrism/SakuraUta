import Database from 'better-sqlite3';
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
  /** ADR-0009 双路解析。缺失时降级为单路 analyze。 */
  analyzeForSearch?(text: string): Promise<{ routed: SearchTokenLike[]; jaPath: SearchTokenLike[] | null }>;
}

/** ADR-0009：候选分层预算（原文/双路 base 优先，变体填充剩余名额）。 */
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
  // ADR-0008 查询侧语种闸门：wanakana 的罗马音→假名只适用于日语；
  // 谚文输入若走 toKana 会被破坏，直接透传原文。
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

function splitDictionaryCell(value: string): string[] {
  return value
    .split(/\s*\|\s*|\s*；\s*|\s*;\s*|\s*、\s*|\s*／\s*|\s*\/\s*/g)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

async function expandSearchCandidatesWithDictionary(terms: string[], jmdictDbPath: string): Promise<string[]> {
  const baseTerms = [...new Set(terms.map((term) => term.trim()).filter((term) => term.length > 0))].slice(
    0,
    SEARCH_CANDIDATE_BUDGET
  );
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
      return [...expanded].slice(0, SEARCH_CANDIDATE_BUDGET);
    }

    const columns = db.prepare(`PRAGMA table_info(${tableName});`).all() as Array<{ name: string }>;
    const hasJapanese = columns.some((column) => column.name === 'japanese');
    const hasKanji = columns.some((column) => column.name === 'kanji');
    const hasKana = columns.some((column) => column.name === 'kana');

    const termColumns = [hasJapanese ? 'japanese' : null, hasKanji ? 'kanji' : null, hasKana ? 'kana' : null].filter(
      (column): column is string => Boolean(column)
    );

    if (termColumns.length === 0) {
      return [...expanded].slice(0, SEARCH_CANDIDATE_BUDGET);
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
    return [...expanded].slice(0, SEARCH_CANDIDATE_BUDGET);
  } finally {
    db?.close();
  }

  return [...expanded].slice(0, SEARCH_CANDIDATE_BUDGET);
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

  // 保留 searchAny 的相关性顺序（整词命中置顶、匹配率降序）：
  // 歌曲分组按首条命中的相关性顺序（Map 插入序），同歌内保持命中顺序。
  return [...grouped.entries()].map(([songId, lines]) => ({
    songId,
    hits: lines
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

  // ADR-0009 双路解析：纯汉字查询追加 IPADIC 一路，避免被 CC-CEDICT 简体化漏检。
  const analysis = analyzer.analyzeForSearch
    ? await analyzer.analyzeForSearch(normalizedInput.normalizedWord)
    : { routed: await analyzer.analyze(normalizedInput.normalizedWord), jaPath: null };

  // 展示与内容词逻辑优先 ja 路（日语汉字查询不再显示中文词性/拼音）
  const analyzed = analysis.jaPath && analysis.jaPath.length > 0 ? analysis.jaPath : analysis.routed;
  const queryTokens: QueryTokenMeta[] = analyzed.map((token) => ({
    surface: token.surface,
    base: token.base,
    pos: token.pos,
    reading: token.reading
  }));

  const wholeWordCandidates = new Set<string>();
  if (normalizedInput.originalWord) {
    // ADR-0008：原文始终是候选（拉丁原文可直接命中英语歌词）
    wholeWordCandidates.add(normalizedInput.originalWord);
  }
  if (normalizedInput.normalizedWord) {
    wholeWordCandidates.add(normalizedInput.normalizedWord);
  }
  if (normalizedInput.hiraganaWord && normalizedInput.hiraganaWord !== normalizedInput.normalizedWord) {
    wholeWordCandidates.add(normalizedInput.hiraganaWord);
  }

  const expandedWholeWordCandidates = [
    ...new Set([
      ...wholeWordCandidates,
      ...(await expandSearchCandidatesWithDictionary([...wholeWordCandidates], jmdictDbPath))
    ])
  ];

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

  const directCandidates = new Set<string>(expandedWholeWordCandidates);
  const expansionSeeds = new Set<string>();
  // 双路 base 并入候选（ja 路优先展示，routed 路保证 zh/ko/en 查询召回；Set 天然去重）
  for (const tokenSource of [analyzed, analysis.routed]) {
    for (const token of tokenSource) {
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
  }

  const expandedCandidates = new Set([
    ...directCandidates,
    ...(await expandSearchCandidatesWithDictionary(
      expansionSeeds.size > 0 ? [...expansionSeeds] : [...directCandidates],
      jmdictDbPath
    ))
  ]);

  // ADR-0009 汉字变体扩展（跨输入法互搜：铁/鐵/鉄），随后按分层预算截断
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
