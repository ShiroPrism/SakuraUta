import type Database from 'better-sqlite3';
import { INDEXED_NLP_LANGUAGES, type MediaKind } from '@okashi/core';
import { groupBySong, parseGroupCursor, resolveSearchPageTarget, takeGroupPage } from './pagination.js';
import type { SearchAnyOptions, SearchHit, SearchPageOptions, SearchPageResult, SearchTokenLang } from './types.js';

interface MatchedLyricMeta {
  lyricId: number;
  songId: string;
  time: number;
  rawText: string;
  mediaKind: MediaKind;
}

interface RankedLyric extends MatchedLyricMeta {
  strength: number;
  matchedTermCount: number;
  matchedCount: number;
}

interface MatchedLyricFact {
  meta: MatchedLyricMeta;
  matchedTerms: Set<string>;
  matchedCount: number;
}

interface TokenStrengthFlags {
  exactSurface: boolean;
  dictionaryForm: boolean;
  otherInflection: boolean;
}

function loadMatchedFacts(
  db: Database.Database,
  normalizedTerms: readonly string[],
  mediaKind?: MediaKind,
  excludeRemote?: boolean
): Map<number, MatchedLyricFact> {
  const placeholders = normalizedTerms.map(() => '?').join(', ');
  const langPlaceholders = INDEXED_NLP_LANGUAGES.map(() => '?').join(', ');
  const mediaKindFilter = mediaKind ? 'AND sl.media_kind = ?' : '';
  const remoteFilter = excludeRemote ? "AND sl.song_id NOT LIKE 'remote:%'" : '';
  const params: string[] = [
    ...INDEXED_NLP_LANGUAGES,
    ...normalizedTerms,
    ...normalizedTerms,
    ...(mediaKind ? [mediaKind] : [])
  ];
  const matchedRows = db
    .prepare(
      `
        SELECT
          sl.id AS lyric_id,
          sl.song_id,
          sl.timestamp,
          sl.original_text,
          sl.media_kind AS media_kind,
          lt.base_form
        FROM lyric_tokens lt
        JOIN song_lyrics sl ON sl.id = lt.lyric_id
        WHERE lt.lang IN (${langPlaceholders})
          AND (lt.base_form IN (${placeholders}) OR lt.reading IN (${placeholders}))
          ${mediaKindFilter}
          ${remoteFilter}
        ORDER BY sl.song_id, sl.timestamp, lt.token_index
      `
    )
    .all(...params) as Array<{
    lyric_id: number;
    song_id: string;
    timestamp: number;
    original_text: string;
    media_kind: string | null;
    base_form: string;
  }>;

  const facts = new Map<number, MatchedLyricFact>();
  for (const row of matchedRows) {
    let fact = facts.get(row.lyric_id);
    if (!fact) {
      fact = {
        meta: {
          lyricId: row.lyric_id,
          songId: row.song_id,
          time: Number(row.timestamp),
          rawText: row.original_text,
          // 媒体类型从 song_lyrics.media_kind 带出（ADR-0027 §4.4）：卡片徽标不必再查库
          mediaKind: row.media_kind === 'video' ? 'video' : 'audio'
        },
        matchedTerms: new Set<string>(),
        matchedCount: 0
      };
      facts.set(row.lyric_id, fact);
    }
    fact.matchedCount += 1;
    fact.matchedTerms.add(row.base_form);
  }
  return facts;
}

/**
 * 排序强度只读 surface/base 两列并逐行消费，不建立全量 token 对象。
 * 与旧实现遍历 `hit.tokens` 的口径一致；任何差异必须先修这里，不能改 golden。
 */
function loadTokenStrengthFlags(
  db: Database.Database,
  lyricIds: readonly number[],
  primaryTerm: string,
  baseForms: ReadonlySet<string>
): Map<number, TokenStrengthFlags> {
  const flagsByLyricId = new Map<number, TokenStrengthFlags>();
  if (!primaryTerm || lyricIds.length === 0) {
    return flagsByLyricId;
  }

  for (const lyricId of lyricIds) {
    flagsByLyricId.set(lyricId, {
      exactSurface: false,
      dictionaryForm: false,
      otherInflection: false
    });
  }

  const placeholders = lyricIds.map(() => '?').join(', ');
  const rows = db
    .prepare(
      `
        SELECT lyric_id, surface, base_form
        FROM lyric_tokens
        WHERE lyric_id IN (${placeholders})
        ORDER BY lyric_id ASC, token_index ASC
      `
    )
    .iterate(...lyricIds) as IterableIterator<{
    lyric_id: number;
    surface: string;
    base_form: string;
  }>;

  for (const row of rows) {
    const flags = flagsByLyricId.get(row.lyric_id);
    if (!flags) {
      continue;
    }
    const surface = row.surface.normalize('NFC');
    const base = row.base_form.normalize('NFC');
    if (surface === primaryTerm) {
      flags.exactSurface = true;
    }
    if (surface === base && baseForms.has(base)) {
      flags.dictionaryForm = true;
    }
    if (baseForms.has(base)) {
      flags.otherInflection = true;
    }
  }

  return flagsByLyricId;
}

/**
 * 全量路径从已水合的 hits 计算强度：与旧实现逐字一致（一次 token 查询 + 对象复用），
 * 避免 CLI / 测试的全量搜索因为分页的轻量排序而多扫一遍 token。
 */
function strengthFlagsFromHits(
  metas: readonly MatchedLyricMeta[],
  hitsById: ReadonlyMap<number, SearchHit>,
  primaryTerm: string,
  primaryBaseForms?: string[]
): Map<number, TokenStrengthFlags> {
  const flagsByLyricId = new Map<number, TokenStrengthFlags>();
  if (!primaryTerm) {
    return flagsByLyricId;
  }

  const baseForms = new Set(
    (primaryBaseForms && primaryBaseForms.length > 0 ? primaryBaseForms : [primaryTerm])
      .map((form) => form.trim().normalize('NFC'))
      .filter((form) => form.length > 0)
  );
  for (const meta of metas) {
    const hit = hitsById.get(meta.lyricId);
    if (!hit) {
      continue;
    }
    flagsByLyricId.set(meta.lyricId, {
      exactSurface: hit.tokens.some((token) => token.surface.normalize('NFC') === primaryTerm),
      dictionaryForm: hit.tokens.some((token) => {
        const base = token.base.normalize('NFC');
        return token.surface.normalize('NFC') === base && baseForms.has(base);
      }),
      otherInflection: hit.tokens.some((token) => baseForms.has(token.base.normalize('NFC')))
    });
  }
  return flagsByLyricId;
}

/** 由统一强度标记构造排序结果；分页与全量共用同一比较器。 */
function rankFacts(
  facts: ReadonlyMap<number, MatchedLyricFact>,
  flagsByLyricId: ReadonlyMap<number, TokenStrengthFlags>,
  primaryTerm: string
): RankedLyric[] {
  const ranked: RankedLyric[] = [];
  for (const [lyricId, fact] of facts) {
    const flags = flagsByLyricId.get(lyricId);
    const exactText = primaryTerm.length > 0 && fact.meta.rawText.normalize('NFC').includes(primaryTerm);
    const strength = flags?.exactSurface
      ? 4
      : exactText
        ? 3
        : flags?.dictionaryForm
          ? 2
          : flags?.otherInflection
            ? 1
            : 0;
    ranked.push({
      ...fact.meta,
      strength,
      matchedTermCount: fact.matchedTerms.size,
      matchedCount: fact.matchedCount
    });
  }

  ranked.sort((left, right) => {
    if (left.strength !== right.strength) {
      return right.strength - left.strength;
    }
    if (left.matchedTermCount !== right.matchedTermCount) {
      return right.matchedTermCount - left.matchedTermCount;
    }
    if (left.matchedCount !== right.matchedCount) {
      return right.matchedCount - left.matchedCount;
    }
    if (left.songId !== right.songId) {
      return left.songId.localeCompare(right.songId);
    }
    return left.time - right.time;
  });

  return ranked;
}

/**
 * 全量排序（不建立全量 token 对象）。
 *
 * 强度口径与旧实现逐位一致：
 *   4 = 某个 token 的 surface 恰等于查询词（原文就是「壊す」）
 *   3 = 原文包含查询串但被拆词（如「壊れた」被切成 壊れ + た）
 *   2 = token 是词典形本身（surface === base），且 base 属于查询的词典形集合
 *   1 = 同一词典形的其它活用（如查「壊す」命中「壊した」）
 *   0 = 仅通过读音 / 变体候选命中
 * 同强度内按命中的去重查询词数、命中 token 数、songId/time 稳定排序。
 */
function rankMatchedLyrics(
  db: Database.Database,
  normalizedTerms: readonly string[],
  primaryTerm: string,
  primaryBaseForms?: string[],
  mediaKind?: MediaKind,
  excludeRemote?: boolean
): { ranked: RankedLyric[]; matchedSet: Set<string> } {
  const matchedSet = new Set(normalizedTerms);
  const facts = loadMatchedFacts(db, normalizedTerms, mediaKind, excludeRemote);
  if (facts.size === 0) {
    return { ranked: [], matchedSet };
  }

  const baseForms = new Set(
    (primaryBaseForms && primaryBaseForms.length > 0 ? primaryBaseForms : [primaryTerm])
      .map((form) => form.trim().normalize('NFC'))
      .filter((form) => form.length > 0)
  );
  const flagsByLyricId = loadTokenStrengthFlags(db, [...facts.keys()], primaryTerm, baseForms);

  return { ranked: rankFacts(facts, flagsByLyricId, primaryTerm), matchedSet };
}

function hydrateFacts(
  db: Database.Database,
  metas: readonly MatchedLyricMeta[],
  matchedSet: ReadonlySet<string>
): Map<number, SearchHit> {
  if (metas.length === 0) {
    return new Map();
  }

  const lyricIds = metas.map((item) => item.lyricId);
  const lyricPlaceholders = lyricIds.map(() => '?').join(', ');
  const tokenRows = db
    .prepare(
      `
        SELECT lyric_id, token_index, surface, base_form, reading, pos, lang
        FROM lyric_tokens
        WHERE lyric_id IN (${lyricPlaceholders})
        ORDER BY lyric_id ASC, token_index ASC
      `
    )
    .all(...lyricIds) as Array<{
    lyric_id: number;
    token_index: number;
    surface: string;
    base_form: string;
    reading: string | null;
    pos: string | null;
    lang: SearchTokenLang;
  }>;

  const hitsByLyricId = new Map<number, SearchHit>();
  for (const item of metas) {
    hitsByLyricId.set(item.lyricId, {
      songId: item.songId,
      time: item.time,
      rawText: item.rawText,
      mediaKind: item.mediaKind,
      tokens: []
    });
  }

  for (const row of tokenRows) {
    const hit = hitsByLyricId.get(row.lyric_id);
    if (!hit) {
      continue;
    }
    hit.tokens.push({
      surface: row.surface,
      base: row.base_form,
      reading: row.reading ?? undefined,
      pos: row.pos ?? undefined,
      lang: row.lang,
      matched: matchedSet.has(row.base_form) || (row.reading != null && matchedSet.has(row.reading))
    });
  }

  return hitsByLyricId;
}

function hydrateRankedHits(
  db: Database.Database,
  ranked: readonly MatchedLyricMeta[],
  matchedSet: ReadonlySet<string>
): SearchHit[] {
  if (ranked.length === 0) {
    return [];
  }

  const hitsByLyricId = hydrateFacts(db, ranked, matchedSet);
  return ranked.map((item) => hitsByLyricId.get(item.lyricId)).filter((hit): hit is SearchHit => hit !== undefined);
}

export function executeTokenSearch(
  db: Database.Database,
  normalizedTerms: readonly string[],
  options: SearchAnyOptions | undefined,
  limit?: number
): SearchHit[] {
  const primaryTerm = options?.primaryTerm?.trim().normalize('NFC') ?? '';
  const facts = loadMatchedFacts(db, normalizedTerms, options?.mediaKind, options?.excludeRemote);
  if (facts.size === 0) {
    return [];
  }

  const matchedSet = new Set(normalizedTerms);
  const metas = [...facts.values()].map((fact) => fact.meta);
  const hitsById = hydrateFacts(db, metas, matchedSet);
  const flagsByLyricId = strengthFlagsFromHits(metas, hitsById, primaryTerm, options?.primaryBaseForms);
  const ranked = rankFacts(facts, flagsByLyricId, primaryTerm);
  const limited = limit ? ranked.slice(0, limit) : ranked;
  return limited.map((item) => hitsById.get(item.lyricId)).filter((hit): hit is SearchHit => hit !== undefined);
}

export function executeTokenSearchPage(
  db: Database.Database,
  normalizedTerms: readonly string[],
  options: SearchPageOptions | undefined
): SearchPageResult {
  const primaryTerm = options?.primaryTerm?.trim().normalize('NFC') ?? '';
  const { ranked, matchedSet } = rankMatchedLyrics(
    db,
    normalizedTerms,
    primaryTerm,
    options?.primaryBaseForms,
    options?.mediaKind,
    options?.excludeRemote
  );
  const groups = groupBySong(ranked, (item) => item.songId);
  const startGroup = parseGroupCursor(options?.cursor, groups.length);
  const targetHits = resolveSearchPageTarget(options?.targetHits);
  const { endGroup, selectedSongIds } = takeGroupPage(groups, startGroup, targetHits);
  // 页面命中按全局排序过滤，保持页内顺序；组粒度保证 selected 组内命中齐全。
  const pageRanked = selectedSongIds.size === 0 ? [] : ranked.filter((item) => selectedSongIds.has(item.songId));

  return {
    hits: hydrateRankedHits(db, pageRanked, matchedSet),
    totalHits: ranked.length,
    totalGroups: groups.length,
    nextCursor: endGroup < groups.length ? String(endGroup) : null,
    hasMore: endGroup < groups.length
  };
}
