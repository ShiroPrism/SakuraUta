import Database from 'better-sqlite3';
import {
  INDEXED_NLP_LANGUAGES,
  WORD_STATS_SCHEMA_VERSION,
  classifyStoredLyricLines,
  normalizeWordStatsInitial,
  posMatchesWordStatsFilter,
  type MediaKind,
  type RawMatchRange,
  type WordStatsLanguage
} from '@okashi/core';

export type { WordStatsLanguage } from '@okashi/core';

export type SearchTokenLang = 'ja' | 'ko' | 'zh' | 'en';

export interface SearchHit {
  songId: string;
  time: number;
  rawText?: string;
  /** 媒体类型（ADR-0027）：命中行来自音频条目还是视频条目。 */
  mediaKind: MediaKind;
  tokens: Array<{
    surface: string;
    base: string;
    reading?: string;
    pos?: string;
    /** token 的引擎语种（ja / ko / zh / en）；完整学习面读 ja / en，ko / zh 只服务搜索。 */
    lang: SearchTokenLang;
    matched: boolean;
  }>;
  /** 原文命中的字面范围（JS UTF-16 code unit）；词汇命中不填。 */
  matches?: RawMatchRange[];
}

export interface SearchService {
  search(baseForm: string, options?: SearchAnyOptions): Promise<SearchHit[]>;
  searchAny?(terms: string[], options?: SearchAnyOptions): Promise<SearchHit[]>;
  /** 词汇搜索分页：按歌组切页，只为当前页水合 tokens。 */
  searchPage?(terms: string[], options?: SearchPageOptions): Promise<SearchPageResult>;
  /** 原文搜索：只对 song_lyrics.original_text 做字面连续匹配，不依赖 NLP。 */
  searchRaw(query: string, options?: SearchRawOptions): Promise<SearchHit[]>;
  /** 原文搜索分页：按歌组切页，只为当前页计算 matches。 */
  searchRawPage?(query: string, options?: SearchPageOptions): Promise<SearchPageResult>;
}

/**
 * searchAny 选项（ADR：搜索相关性排序）。
 * primaryTerm 为用户输入的原始查询词，用于判定"整词命中"——
 * 歌词原文包含该词（或某个 token 的 base_form 等于该词）时置顶。
 */
export interface SearchAnyOptions {
  primaryTerm?: string;
  /**
   * 查询词元的词典形（由调用方从 analyzer 的 content tokens 提取）。
   * 用于「精确表面形 > 词典形 > 其它活用形」排序；缺省时退回 primaryTerm。
   */
  primaryBaseForms?: string[];
  /** 只返回指定媒体类型的命中；缺省 = 音频与视频都返回。 */
  mediaKind?: MediaKind;
}

/**
 * 分页选项。
 *
 * `cursor` 是后端返回的组游标，调用方必须原样回传，不得解析成 offset。
 * `targetHits` 是目标命中数：页尾整组带入，所以单页可能略多。
 */
export interface SearchPageOptions {
  cursor?: string | null;
  targetHits?: number;
  primaryTerm?: string;
  primaryBaseForms?: string[];
  /** 只返回指定媒体类型的命中；缺省 = 音频与视频都返回。 */
  mediaKind?: MediaKind;
}

/** 原文搜索全量选项。 */
export interface SearchRawOptions {
  /** 只返回指定媒体类型的命中；缺省 = 音频与视频都返回。 */
  mediaKind?: MediaKind;
}

export interface SearchPageResult {
  hits: SearchHit[];
  totalHits: number;
  totalGroups: number;
  nextCursor: string | null;
  hasMore: boolean;
}

/**
 * 词频统计词性筛选（ADR-0013 / ADR-0064）：content 为默认实词口径。
 * 日语 = 名/动/形容/副詞；英语 = NOUN/PROPN/VERB/ADJ/ADV（不含 PRON/NUM）。
 */
export type WordStatsPosFilter = 'content' | 'noun' | 'verb' | 'adjective' | 'adverb' | 'all';

/** 词频统计排序：曲库/播放队列默认按歌曲数，当前歌曲默认按 token 次数。 */
export type WordStatsSort = 'songCount' | 'tokenCount';

/**
 * 查询失败（ADR-0038 决策 6 之后的 C6 / 审计 A-08）。
 *
 * 此前 `searchAny` / `wordStats` 把任何异常都吞成「零命中 / 空结果」——调用方与用户
 * 无法区分「没有匹配」与「查询坏了」，而本仓已因这类静默降级踩过坑（见
 * `docs/glossary.md` 的「静默降级」与视频命名审计的「静默零命中」）。
 *
 * `code` 只分三类，够调用方决定怎么呈现即可，不做错误码体系：
 * - `db_unavailable`：打不开索引库（缺文件、损坏、权限）；
 * - `not_ready`：派生统计表缺失或 schema 版本不符（ADR-0071，需要重建索引）；
 * - `sql_failed`：库能打开但查询失败。
 */
export class SearchQueryError extends Error {
  readonly code: 'db_unavailable' | 'not_ready' | 'sql_failed';

  constructor(message: string, code: 'db_unavailable' | 'not_ready' | 'sql_failed') {
    super(message);
    this.name = 'SearchQueryError';
    this.code = code;
  }
}

export interface WordStatsOptions {
  /** 统计语言；缺省 `ja`（旧调用兼容）。 */
  lang?: WordStatsLanguage;
  posFilter?: WordStatsPosFilter; // 默认 'content'
  songIds?: string[]; // 提供时只统计这些歌（播放列表范围）
  /** 首字筛选；缺省/空串 = 全部。合法值由调用方校验，service 只按值过滤。 */
  initial?: string;
  /** 只显示出现 1 次的词；不改变 totalSongs / totalCount / totalWords。 */
  singleOnly?: boolean;
  limit?: number; // 默认 500，0/负数 = 不限
  offset?: number; // 分页起点（仅在 limit > 0 时生效）
  sort?: WordStatsSort; // 默认 'songCount'
}

export interface WordStatEntry {
  lang: WordStatsLanguage; // 统计语言
  word: string; // base_form（词典形）
  reading: string; // 众数读音（日语平假名；英语为空）
  pos: string; // 众数词性（日语原始 IPADIC 串 / 英语 UPOS）
  songCount: number; // 包含该词典形的不同 song_id 数
  tokenCount: number; // 该词典形的 token 出现次数
}

export interface WordStatsResult {
  entries: WordStatEntry[];
  totalSongs: number; // 当前口径下去重后的 song_id 数（不受 limit 影响）
  totalCount: number; // 当前口径下全部计入 token 数（占比分母，不受 limit 影响）
  totalWords: number; // 去重词典形总数（同口径，忽略 singleOnly）
  matchedWords: number; // 应用 initial + singleOnly 后的词数
  hasMore: boolean; // 分页：当前页之后是否还有条目
}

interface WordStatsLibraryRow {
  base_form: string;
  pos: string;
  reading: string;
  song_count: number | bigint;
  token_count: number | bigint;
}

interface WordStatsBySongRow {
  song_id: string;
  base_form: string;
  pos: string;
  reading: string;
  token_count: number | bigint;
}

interface WordStatsTotalsRow {
  total_songs: number | bigint;
  total_count: number | bigint;
  total_words: number | bigint;
}

function toCount(value: number | bigint | null | undefined): number {
  const count = Number(value ?? 0);
  return Number.isFinite(count) && count > 0 ? count : 0;
}

function readWordStatsSchemaVersion(db: Database.Database): number | null {
  const table = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'word_stats_meta'").get() as
    { name?: string } | undefined;
  if (!table) {
    return null;
  }
  const row = db.prepare('SELECT schema_version FROM word_stats_meta WHERE id = 1').get() as
    { schema_version: number | bigint } | undefined;
  if (!row) {
    return null;
  }
  const version = Number(row.schema_version);
  return Number.isInteger(version) ? version : null;
}

function pickModal(counts: Map<string, number>): string {
  let modal = '';
  let modalCount = -1;
  for (const [value, valueCount] of counts) {
    if (valueCount > modalCount) {
      modal = value;
      modalCount = valueCount;
    }
  }
  return modal;
}

function compareWordStatsEntries(left: WordStatEntry, right: WordStatEntry, sort: WordStatsSort): number {
  const primary = sort === 'tokenCount' ? 'tokenCount' : 'songCount';
  const secondary = primary === 'songCount' ? 'tokenCount' : 'songCount';
  if (left[primary] !== right[primary]) {
    return right[primary] - left[primary];
  }
  if (left[secondary] !== right[secondary]) {
    return right[secondary] - left[secondary];
  }
  return left.word < right.word ? -1 : left.word > right.word ? 1 : 0;
}

export interface SqliteSearchServiceOptions {
  dbPath: string;
  limit?: number;
  /** 由调用方提供的连接（如桌面端 `indexDb` 的唯一入口）；提供时 service 不负责关闭。 */
  database?: Database.Database;
}

/**
 * `song_lyrics.media_kind` 是否已存在（ADR-0027 §2 的迁移只在重建/增量索引里跑）。
 * 每次查询都读 PRAGMA 而不缓存：`searchAny` 本来就每次新开一条连接，
 * PRAGMA 的代价可以忽略；缓存反而会在「重建刚补上列」的同一会话里读到过期结果，
 * 让视频条目的徽标一直显示成音频。
 */
function hasSongLyricsMediaKind(db: Database.Database): boolean {
  const columns = db.prepare('PRAGMA table_info(song_lyrics);').all() as Array<{ name: string }>;
  return columns.some((column) => column.name === 'media_kind');
}

/**
 * SQLite `lower()` 只折叠 ASCII；用同一形状在 JS 侧算范围，保证偏移与 SQL 命中一致，
 * 且不改变字符串长度（`İ` 等 Unicode 大小写转换可能改变长度，不能直接用 toLowerCase）。
 */
function asciiLower(value: string): string {
  return value.replace(/[A-Z]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 32));
}

/** 返回全部非重叠出现位置；偏移是 JS UTF-16 code unit，可直接用于 renderer slice。 */
function buildRawMatches(text: string, query: string): RawMatchRange[] {
  const haystack = asciiLower(text);
  const needle = asciiLower(query);
  if (!needle) {
    return [];
  }

  const matches: RawMatchRange[] = [];
  let from = 0;
  while (from <= haystack.length - needle.length) {
    const start = haystack.indexOf(needle, from);
    if (start < 0) {
      break;
    }
    matches.push({ start, end: start + needle.length });
    from = start + Math.max(1, needle.length);
  }
  return matches;
}

const DEFAULT_SEARCH_PAGE_HITS = 200;
const MAX_SEARCH_PAGE_HITS = 2000;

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

interface SongGroup<T> {
  songId: string;
  items: T[];
}

interface RawTextRow {
  id: number;
  songId: string;
  time: number;
  rawText: string;
  media_kind: string | null;
}

interface TokenStrengthFlags {
  exactSurface: boolean;
  dictionaryForm: boolean;
  otherInflection: boolean;
}

function resolveSearchPageTarget(value?: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_SEARCH_PAGE_HITS;
  }
  return Math.min(MAX_SEARCH_PAGE_HITS, Math.max(1, Math.floor(value)));
}

function parseGroupCursor(cursor: string | null | undefined, groupCount: number): number {
  if (cursor === null || cursor === undefined || cursor === '') {
    return 0;
  }
  const parsed = Number.parseInt(cursor, 10);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return 0;
  }
  return Math.min(Math.floor(parsed), groupCount);
}

function groupBySong<T>(items: readonly T[], getSongId: (item: T) => string): SongGroup<T>[] {
  const groups: SongGroup<T>[] = [];
  const bySong = new Map<string, SongGroup<T>>();
  for (const item of items) {
    const songId = getSongId(item);
    let group = bySong.get(songId);
    if (!group) {
      group = { songId, items: [] };
      bySong.set(songId, group);
      groups.push(group);
    }
    group.items.push(item);
  }
  return groups;
}

function takeGroupPage<T>(
  groups: readonly SongGroup<T>[],
  startGroup: number,
  targetHits: number
): { endGroup: number; selectedSongIds: Set<string> } {
  let endGroup = Math.min(Math.max(0, Math.floor(startGroup)), groups.length);
  if (endGroup >= groups.length) {
    return { endGroup: groups.length, selectedSongIds: new Set() };
  }

  let hitCount = 0;
  const selectedSongIds = new Set<string>();
  do {
    const group = groups[endGroup];
    selectedSongIds.add(group.songId);
    hitCount += group.items.length;
    endGroup += 1;
  } while (endGroup < groups.length && hitCount < targetHits);

  return { endGroup, selectedSongIds };
}

function emptySearchPage(): SearchPageResult {
  return { hits: [], totalHits: 0, totalGroups: 0, nextCursor: null, hasMore: false };
}

export class SqliteSearchService implements SearchService {
  private readonly dbPath: string;
  private readonly limit?: number;
  private readonly providedDb?: Database.Database;

  constructor(options: SqliteSearchServiceOptions) {
    this.dbPath = options.dbPath;
    this.limit =
      typeof options.limit === 'number' && Number.isFinite(options.limit) && options.limit > 0
        ? Math.floor(options.limit)
        : undefined;
    this.providedDb = options.database;
  }

  async search(baseForm: string, options?: SearchAnyOptions): Promise<SearchHit[]> {
    return this.searchAny([baseForm], options);
  }

  async searchAny(terms: string[], options?: SearchAnyOptions): Promise<SearchHit[]> {
    const normalizedTerms = [...new Set(terms.map((term) => term.trim()).filter((term) => term.length > 0))];

    if (normalizedTerms.length === 0) {
      return [];
    }

    // 整词命中判定用的主查询词（NFC 归一）
    const primaryTerm = options?.primaryTerm?.trim().normalize('NFC') ?? '';

    let db: Database.Database;
    const ownsDb = !this.providedDb;
    try {
      db = this.providedDb ?? new Database(this.dbPath);
    } catch {
      // 打开失败 = 库不可用（C6）：显式抛错，不再吞成零命中。
      throw new SearchQueryError(`无法打开索引库：${this.dbPath}`, 'db_unavailable');
    }

    try {
      const facts = this.loadMatchedFacts(db, normalizedTerms, options?.mediaKind);
      if (facts.size === 0) {
        return [];
      }

      const matchedSet = new Set(normalizedTerms);
      const metas = [...facts.values()].map((fact) => fact.meta);
      const hitsById = this.hydrateFacts(db, metas, matchedSet);
      const flagsByLyricId = this.strengthFlagsFromHits(metas, hitsById, primaryTerm, options?.primaryBaseForms);
      const ranked = this.rankFacts(facts, flagsByLyricId, primaryTerm);
      const limited = this.limit ? ranked.slice(0, this.limit) : ranked;
      return limited.map((item) => hitsById.get(item.lyricId)).filter((hit): hit is SearchHit => hit !== undefined);
    } catch (error) {
      // 查询失败 = 库能打开但 SQL 坏了（C6）：显式抛错，让界面区分「没有结果」与「查询失败」。
      throw new SearchQueryError(
        `索引库查询失败：${error instanceof Error ? error.message : String(error)}`,
        'sql_failed'
      );
    } finally {
      if (ownsDb) {
        db.close();
      }
    }
  }

  /**
   * 词汇搜索分页：排序/分组只处理轻量行，tokens 只为当前页水合。
   *
   * 组粒度：同一首歌的全部命中落在同一页；页尾整组带入，所以页可能略多于 targetHits。
   * cursor 是组游标，调用方不得解析成 offset。
   */
  async searchPage(terms: string[], options?: SearchPageOptions): Promise<SearchPageResult> {
    const normalizedTerms = [...new Set(terms.map((term) => term.trim()).filter((term) => term.length > 0))];
    if (normalizedTerms.length === 0) {
      return emptySearchPage();
    }

    const primaryTerm = options?.primaryTerm?.trim().normalize('NFC') ?? '';

    let db: Database.Database;
    const ownsDb = !this.providedDb;
    try {
      db = this.providedDb ?? new Database(this.dbPath);
    } catch {
      throw new SearchQueryError(`无法打开索引库：${this.dbPath}`, 'db_unavailable');
    }

    try {
      const { ranked, matchedSet } = this.rankMatchedLyrics(
        db,
        normalizedTerms,
        primaryTerm,
        options?.primaryBaseForms,
        options?.mediaKind
      );
      const groups = groupBySong(ranked, (item) => item.songId);
      const startGroup = parseGroupCursor(options?.cursor, groups.length);
      const targetHits = resolveSearchPageTarget(options?.targetHits);
      const { endGroup, selectedSongIds } = takeGroupPage(groups, startGroup, targetHits);
      // 页面命中按全局排序过滤，保持页内顺序；组粒度保证 selected 组内命中齐全。
      const pageRanked = selectedSongIds.size === 0 ? [] : ranked.filter((item) => selectedSongIds.has(item.songId));

      return {
        hits: this.hydrateRankedHits(db, pageRanked, matchedSet),
        totalHits: ranked.length,
        totalGroups: groups.length,
        nextCursor: endGroup < groups.length ? String(endGroup) : null,
        hasMore: endGroup < groups.length
      };
    } catch (error) {
      if (error instanceof SearchQueryError) {
        throw error;
      }
      throw new SearchQueryError(
        `索引库查询失败：${error instanceof Error ? error.message : String(error)}`,
        'sql_failed'
      );
    } finally {
      if (ownsDb) {
        db.close();
      }
    }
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
  private rankMatchedLyrics(
    db: Database.Database,
    normalizedTerms: readonly string[],
    primaryTerm: string,
    primaryBaseForms?: string[],
    mediaKind?: MediaKind
  ): { ranked: RankedLyric[]; matchedSet: Set<string> } {
    const matchedSet = new Set(normalizedTerms);
    const facts = this.loadMatchedFacts(db, normalizedTerms, mediaKind);
    if (facts.size === 0) {
      return { ranked: [], matchedSet };
    }

    const baseForms = new Set(
      (primaryBaseForms && primaryBaseForms.length > 0 ? primaryBaseForms : [primaryTerm])
        .map((form) => form.trim().normalize('NFC'))
        .filter((form) => form.length > 0)
    );
    const flagsByLyricId = this.loadTokenStrengthFlags(db, [...facts.keys()], primaryTerm, baseForms);

    return { ranked: this.rankFacts(facts, flagsByLyricId, primaryTerm), matchedSet };
  }

  /** 由统一强度标记构造排序结果；分页与全量共用同一比较器。 */
  private rankFacts(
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
   * 全量路径从已水合的 hits 计算强度：与旧实现逐字一致（一次 token 查询 + 对象复用），
   * 避免 CLI / 测试的全量搜索因为分页的轻量排序而多扫一遍 token。
   */
  private strengthFlagsFromHits(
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

  private loadMatchedFacts(
    db: Database.Database,
    normalizedTerms: readonly string[],
    mediaKind?: MediaKind
  ): Map<number, MatchedLyricFact> {
    const placeholders = normalizedTerms.map(() => '?').join(', ');
    const langPlaceholders = INDEXED_NLP_LANGUAGES.map(() => '?').join(', ');
    // `song_lyrics.media_kind` 是 0.29.0 的后加列（ADR-0027 §2），而 schema 迁移只在
    // 重建/增量索引里跑（「rebuild 即迁移」）：升级后、重建前的旧库没有这一列。
    // 此时退回常量 'audio'（旧库不可能有视频条目），否则整条查询抛错、被下面的
    // `catch` 吞成「零命中」——那是一种看不见的静默失败。
    const mediaKindColumn = hasSongLyricsMediaKind(db) ? 'sl.media_kind' : "'audio'";
    const mediaKindFilter = mediaKind ? `AND ${mediaKindColumn} = ?` : '';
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
            ${mediaKindColumn} AS media_kind,
            lt.base_form
          FROM lyric_tokens lt
          JOIN song_lyrics sl ON sl.id = lt.lyric_id
          WHERE lt.lang IN (${langPlaceholders})
            AND (lt.base_form IN (${placeholders}) OR lt.reading IN (${placeholders}))
            ${mediaKindFilter}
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
  private loadTokenStrengthFlags(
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

  private hydrateFacts(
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

  private hydrateRankedHits(
    db: Database.Database,
    ranked: readonly MatchedLyricMeta[],
    matchedSet: ReadonlySet<string>
  ): SearchHit[] {
    if (ranked.length === 0) {
      return [];
    }

    const hitsByLyricId = this.hydrateFacts(db, ranked, matchedSet);
    return ranked.map((item) => hitsByLyricId.get(item.lyricId)).filter((hit): hit is SearchHit => hit !== undefined);
  }

  /**
   * 原文搜索（ADR-0054）：对 `song_lyrics.original_text` 做字面连续子串匹配。
   *
   * - `instr(lower(...), lower(?))`：ASCII 大小写不敏感；`%` / `_` 不是通配符；
   * - 只命中正文行：SQL 一次读取「命中时间戳组」的行，再复用 core 的
   *   `classifyStoredLyricLines()` 排除译文，不在 SQL 复制分类规则；
   * - `tokens` 恒为 `[]`；`matches` 在 JS 侧按 UTF-16 计算全部非重叠出现位置；
   * - 查询失败抛 `SearchQueryError`，不吞成零结果。
   */
  async searchRaw(query: string, options?: SearchRawOptions): Promise<SearchHit[]> {
    const needle = query.trim();
    if (!needle) {
      return [];
    }

    let db: Database.Database;
    const ownsDb = !this.providedDb;
    try {
      db = this.providedDb ?? new Database(this.dbPath);
    } catch {
      throw new SearchQueryError(`无法打开索引库：${this.dbPath}`, 'db_unavailable');
    }

    try {
      const textRows = this.loadRawTextRows(db, needle, options?.mediaKind);
      const hits: SearchHit[] = textRows.map((row) => ({
        songId: row.songId,
        time: Number(row.time),
        rawText: row.rawText,
        mediaKind: row.media_kind === 'video' ? 'video' : 'audio',
        tokens: [],
        matches: buildRawMatches(row.rawText, needle)
      }));

      return this.limit ? hits.slice(0, this.limit) : hits;
    } catch (error) {
      if (error instanceof SearchQueryError) {
        throw error;
      }
      throw new SearchQueryError(
        `索引库查询失败：${error instanceof Error ? error.message : String(error)}`,
        'sql_failed'
      );
    } finally {
      if (ownsDb) {
        db.close();
      }
    }
  }

  /**
   * 原文搜索分页：只对命中行计算 matches，按歌组切页。
   * 原文命中的 tokens 恒为 `[]`（ADR-0054）；组粒度保证一首歌不跨页。
   */
  async searchRawPage(query: string, options?: SearchPageOptions): Promise<SearchPageResult> {
    const needle = query.trim();
    if (!needle) {
      return emptySearchPage();
    }

    let db: Database.Database;
    const ownsDb = !this.providedDb;
    try {
      db = this.providedDb ?? new Database(this.dbPath);
    } catch {
      throw new SearchQueryError(`无法打开索引库：${this.dbPath}`, 'db_unavailable');
    }

    try {
      const textRows = this.loadRawTextRows(db, needle, options?.mediaKind);
      const groups = groupBySong(textRows, (row) => row.songId);
      const startGroup = parseGroupCursor(options?.cursor, groups.length);
      const targetHits = resolveSearchPageTarget(options?.targetHits);
      const { endGroup, selectedSongIds } = takeGroupPage(groups, startGroup, targetHits);
      const pageRows = selectedSongIds.size === 0 ? [] : textRows.filter((row) => selectedSongIds.has(row.songId));
      const hits: SearchHit[] = pageRows.map((row) => ({
        songId: row.songId,
        time: Number(row.time),
        rawText: row.rawText,
        mediaKind: row.media_kind === 'video' ? 'video' : 'audio',
        tokens: [],
        matches: buildRawMatches(row.rawText, needle)
      }));

      return {
        hits,
        totalHits: textRows.length,
        totalGroups: groups.length,
        nextCursor: endGroup < groups.length ? String(endGroup) : null,
        hasMore: endGroup < groups.length
      };
    } catch (error) {
      if (error instanceof SearchQueryError) {
        throw error;
      }
      throw new SearchQueryError(
        `索引库查询失败：${error instanceof Error ? error.message : String(error)}`,
        'sql_failed'
      );
    } finally {
      if (ownsDb) {
        db.close();
      }
    }
  }

  private loadRawTextRows(db: Database.Database, needle: string, mediaKind?: MediaKind): RawTextRow[] {
    const hasMediaKind = hasSongLyricsMediaKind(db);
    const mediaKindCte = hasMediaKind ? 'media_kind' : "'audio'";
    const mediaKindOuter = hasMediaKind ? 'sl.media_kind' : "'audio'";
    const mediaKindCteFilter = mediaKind ? `AND ${mediaKindCte} = ?` : '';
    const mediaKindOuterFilter = mediaKind ? `AND ${mediaKindOuter} = ?` : '';
    const params: string[] = [needle];
    if (mediaKind) {
      params.push(mediaKind, mediaKind);
    }
    // 一次查询完成「命中行 + 同时间戳组兄弟行」：
    // - matched_groups 只保留命中时间戳，避免按整首歌读取；
    // - ±0.001s 让 (song_id, timestamp) 索引可用，并覆盖毫秒四舍五入的边界；
    // - 最终正文 / 译文仍由 core 的 classifyStoredLyricLines() 判定，不在 SQL 复制规则。
    const rows = db
      .prepare(
        `
          WITH matched_groups AS (
            SELECT DISTINCT song_id, timestamp
            FROM song_lyrics
            WHERE instr(lower(original_text), lower(?)) > 0
              ${mediaKindCteFilter}
          )
          SELECT
            sl.id,
            sl.song_id AS songId,
            sl.timestamp AS time,
            sl.original_text AS rawText,
            ${mediaKindOuter} AS media_kind
          FROM song_lyrics sl
          JOIN matched_groups m
            ON m.song_id = sl.song_id
           AND sl.timestamp >= m.timestamp - 0.001
           AND sl.timestamp <= m.timestamp + 0.001
          WHERE 1 = 1
            ${mediaKindOuterFilter}
          ORDER BY sl.song_id, sl.timestamp, sl.id
        `
      )
      .all(...params) as RawTextRow[];

    if (rows.length === 0) {
      return [];
    }

    const textRows = classifyStoredLyricLines(rows).text;
    const needleLower = asciiLower(needle);
    return textRows.filter((row) => asciiLower(row.rawText).includes(needleLower));
  }

  /**
   * 歌词词频统计（ADR-0013 / ADR-0071）：只读索引器构建的派生表。
   *
   * - 曲库范围：`word_stats_totals` + `word_stats_library`；
   * - 播放队列/当前歌曲：`word_stats_by_song` 在 JS 内按词聚合（词性前缀走 core 的
   *   `posMatchesWordStatsFilter`，不复制 LIKE 口径）。
   *
   * `initial` 与 `singleOnly` 只影响列表与 `matchedWords`；`totalSongs` / `totalCount` /
   * `totalWords` 始终是当前 lang + pos + initial 的汇总，忽略 `singleOnly`。
   * 派生表缺失或版本不符抛 `SearchQueryError('not_ready')`，不回退到 `lyric_tokens`。
   */
  async wordStats(options?: WordStatsOptions): Promise<WordStatsResult> {
    const lang: WordStatsLanguage = options?.lang === 'en' ? 'en' : 'ja';
    const posFilter: WordStatsPosFilter = options?.posFilter ?? 'content';
    const sort: WordStatsSort = options?.sort === 'tokenCount' ? 'tokenCount' : 'songCount';
    const initial = typeof options?.initial === 'string' ? options.initial.trim() : '';
    const singleOnly = options?.singleOnly === true;
    const songIds = [...new Set((options?.songIds ?? []).map((id) => id.trim()).filter((id) => id.length > 0))];

    let effectiveLimit = 500;
    if (typeof options?.limit === 'number' && Number.isFinite(options.limit)) {
      effectiveLimit = options.limit > 0 ? Math.floor(options.limit) : 0;
    }
    const offset =
      typeof options?.offset === 'number' && Number.isFinite(options.offset) && options.offset > 0
        ? Math.floor(options.offset)
        : 0;

    let db: Database.Database;
    const ownsDb = !this.providedDb;
    try {
      db = this.providedDb ?? new Database(this.dbPath, { readonly: true });
    } catch {
      throw new SearchQueryError(`无法打开索引库：${this.dbPath}`, 'db_unavailable');
    }

    try {
      if (readWordStatsSchemaVersion(db) !== WORD_STATS_SCHEMA_VERSION) {
        throw new SearchQueryError('词频统计尚未准备好，请先重建索引', 'not_ready');
      }

      const query = {
        lang,
        posFilter,
        sort,
        initial,
        singleOnly,
        songIds,
        limit: effectiveLimit,
        offset
      };
      return songIds.length > 0 ? this.queryScopedWordStats(db, query) : this.queryLibraryWordStats(db, query);
    } catch (error) {
      if (error instanceof SearchQueryError) {
        throw error;
      }
      throw new SearchQueryError(
        `索引库查询失败：${error instanceof Error ? error.message : String(error)}`,
        'sql_failed'
      );
    } finally {
      if (ownsDb) {
        db.close();
      }
    }
  }

  private queryLibraryWordStats(
    db: Database.Database,
    query: {
      lang: WordStatsLanguage;
      posFilter: WordStatsPosFilter;
      sort: WordStatsSort;
      initial: string;
      singleOnly: boolean;
      limit: number;
      offset: number;
    }
  ): WordStatsResult {
    const totals = db
      .prepare(
        `SELECT total_songs, total_count, total_words
         FROM word_stats_totals
         WHERE lang = ? AND pos_filter = ? AND initial = ?`
      )
      .get(query.lang, query.posFilter, query.initial) as WordStatsTotalsRow | undefined;
    const totalSongs = toCount(totals?.total_songs);
    const totalCount = toCount(totals?.total_count);
    const totalWords = toCount(totals?.total_words);

    const where = ['lang = ?', 'pos_filter = ?'];
    const params: Array<string | number> = [query.lang, query.posFilter];
    if (query.initial) {
      where.push('initial = ?');
      params.push(query.initial);
    }
    if (query.singleOnly) {
      where.push('token_count = 1');
    }
    const filterSql = where.join(' AND ');

    let matchedWords = totalWords;
    if (query.singleOnly) {
      const row = db.prepare(`SELECT COUNT(*) AS n FROM word_stats_library WHERE ${filterSql}`).get(...params) as {
        n: number | bigint;
      };
      matchedWords = toCount(row.n);
    }

    const orderSql =
      query.sort === 'tokenCount'
        ? 'token_count DESC, song_count DESC, base_form ASC'
        : 'song_count DESC, token_count DESC, base_form ASC';
    const paginationSql = query.limit > 0 ? ' LIMIT ? OFFSET ?' : '';
    const pageParams = query.limit > 0 ? [...params, query.limit, query.offset] : params;
    const rows = db
      .prepare(
        `SELECT base_form, pos, reading, song_count, token_count
         FROM word_stats_library
         WHERE ${filterSql}
         ORDER BY ${orderSql}${paginationSql}`
      )
      .all(...pageParams) as WordStatsLibraryRow[];

    const entries = rows.map((row): WordStatEntry => ({
      lang: query.lang,
      word: row.base_form,
      reading: row.reading,
      pos: row.pos,
      songCount: toCount(row.song_count),
      tokenCount: toCount(row.token_count)
    }));

    return {
      entries,
      totalSongs,
      totalCount,
      totalWords,
      matchedWords,
      hasMore: query.limit > 0 ? query.offset + entries.length < matchedWords : false
    };
  }

  private queryScopedWordStats(
    db: Database.Database,
    query: {
      lang: WordStatsLanguage;
      posFilter: WordStatsPosFilter;
      sort: WordStatsSort;
      initial: string;
      singleOnly: boolean;
      songIds: string[];
      limit: number;
      offset: number;
    }
  ): WordStatsResult {
    interface ScopedWordAggregate {
      word: string;
      songIds: Set<string>;
      tokenCount: number;
      posCounts: Map<string, number>;
      readingCounts: Map<string, number>;
    }

    const byWord = new Map<string, ScopedWordAggregate>();
    const chunkSize = 900;
    for (let index = 0; index < query.songIds.length; index += chunkSize) {
      const chunk = query.songIds.slice(index, index + chunkSize);
      const rows = db
        .prepare(
          `SELECT song_id, base_form, pos, reading, token_count
           FROM word_stats_by_song
           WHERE lang = ? AND song_id IN (${chunk.map(() => '?').join(', ')})
           ORDER BY song_id, base_form, pos, reading`
        )
        .all(query.lang, ...chunk) as WordStatsBySongRow[];

      for (const row of rows) {
        if (!posMatchesWordStatsFilter(query.lang, row.pos, query.posFilter)) {
          continue;
        }
        const tokenCount = toCount(row.token_count);
        if (tokenCount <= 0) {
          continue;
        }
        const reading = query.lang === 'en' ? '' : row.reading;
        let aggregate = byWord.get(row.base_form);
        if (!aggregate) {
          aggregate = {
            word: row.base_form,
            songIds: new Set(),
            tokenCount: 0,
            posCounts: new Map(),
            readingCounts: new Map()
          };
          byWord.set(row.base_form, aggregate);
        }
        aggregate.songIds.add(row.song_id);
        aggregate.tokenCount += tokenCount;
        aggregate.posCounts.set(row.pos, (aggregate.posCounts.get(row.pos) ?? 0) + tokenCount);
        aggregate.readingCounts.set(reading, (aggregate.readingCounts.get(reading) ?? 0) + tokenCount);
      }
    }

    const merged = [...byWord.values()]
      .map((aggregate) => {
        const reading = query.lang === 'en' ? '' : pickModal(aggregate.readingCounts);
        return {
          entry: {
            lang: query.lang,
            word: aggregate.word,
            reading,
            pos: pickModal(aggregate.posCounts),
            songCount: aggregate.songIds.size,
            tokenCount: aggregate.tokenCount
          } satisfies WordStatEntry,
          initial: normalizeWordStatsInitial(query.lang, aggregate.word, reading)
        };
      })
      .filter((item) => !query.initial || item.initial === query.initial);

    const totalSongIds = new Set<string>();
    let totalCount = 0;
    for (const item of merged) {
      for (const songId of byWord.get(item.entry.word)?.songIds ?? []) {
        totalSongIds.add(songId);
      }
      totalCount += item.entry.tokenCount;
    }
    const totalWords = merged.length;
    const matchedWords = query.singleOnly ? merged.filter((item) => item.entry.tokenCount === 1).length : totalWords;
    const entries = merged
      .map((item) => item.entry)
      .filter((entry) => !query.singleOnly || entry.tokenCount === 1)
      .sort((left, right) => compareWordStatsEntries(left, right, query.sort));

    return {
      entries: query.limit > 0 ? entries.slice(query.offset, query.offset + query.limit) : entries,
      totalSongs: totalSongIds.size,
      totalCount,
      totalWords,
      matchedWords,
      hasMore: query.limit > 0 ? query.offset + Math.min(entries.length, query.limit) < matchedWords : false
    };
  }
}

export class StubSearchService implements SearchService {
  async search(_baseForm: string, _options?: SearchAnyOptions): Promise<SearchHit[]> {
    return [];
  }

  async searchAny(_terms: string[], _options?: SearchAnyOptions): Promise<SearchHit[]> {
    return [];
  }

  async searchPage(_terms: string[], _options?: SearchPageOptions): Promise<SearchPageResult> {
    return emptySearchPage();
  }

  async searchRaw(_query: string, _options?: SearchRawOptions): Promise<SearchHit[]> {
    return [];
  }

  async searchRawPage(_query: string, _options?: SearchPageOptions): Promise<SearchPageResult> {
    return emptySearchPage();
  }
}
