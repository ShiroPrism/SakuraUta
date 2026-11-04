import Database from 'better-sqlite3';
import {
  CONTENT_POS_HEADS,
  OFFICIAL_NLP_LANGUAGE,
  classifyStoredLyricLines,
  isLyricToken,
  type MediaKind,
  type RawMatchRange
} from '@okashi/core';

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
    matched: boolean;
  }>;
  /** 原文命中的字面范围（JS UTF-16 code unit）；词汇命中不填。 */
  matches?: RawMatchRange[];
}

export interface SearchService {
  search(baseForm: string): Promise<SearchHit[]>;
  searchAny?(terms: string[], options?: SearchAnyOptions): Promise<SearchHit[]>;
  /** 原文搜索：只对 song_lyrics.original_text 做字面连续匹配，不依赖 NLP。 */
  searchRaw(query: string): Promise<SearchHit[]>;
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
}

/** 词频统计词性筛选（ADR-0013）：content 为默认实词口径（名/动/形容/副词）。 */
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
 * `code` 只分两类，够调用方决定怎么呈现即可，不做错误码体系：
 * - `db_unavailable`：打不开索引库（缺文件、损坏、权限）；
 * - `sql_failed`：库能打开但查询失败。
 */
export class SearchQueryError extends Error {
  readonly code: 'db_unavailable' | 'sql_failed';

  constructor(message: string, code: 'db_unavailable' | 'sql_failed') {
    super(message);
    this.name = 'SearchQueryError';
    this.code = code;
  }
}

export interface WordStatsOptions {
  posFilter?: WordStatsPosFilter; // 默认 'content'
  songIds?: string[]; // 提供时只统计这些歌（播放列表范围）
  limit?: number; // 默认 200，0/负数 = 不限
  offset?: number; // 分页起点（仅在 limit > 0 时生效）
  sort?: WordStatsSort; // 默认 'songCount'
}

export interface WordStatEntry {
  word: string; // base_form（词典形）
  reading: string; // 众数读音（平假名；缺失回退 surface）
  pos: string; // 众数词性（原始 IPADIC 串，如 名詞-一般）
  songCount: number; // 包含该词典形的不同 song_id 数
  tokenCount: number; // 该词典形的 token 出现次数
  /** @deprecated 兼容旧调用方；新代码只读 `tokenCount`。 */
  count: number;
}

export interface WordStatsResult {
  entries: WordStatEntry[];
  totalSongs: number; // 当前口径下去重后的 song_id 数（不受 limit 影响）
  totalCount: number; // 当前口径下全部计入 token 数（占比分母，不受 limit 影响）
  totalWords: number; // 去重词典形总数（同口径）
  hasMore: boolean; // 分页：当前页之后是否还有条目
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

  async search(baseForm: string): Promise<SearchHit[]> {
    return this.searchAny([baseForm]);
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
      // 跨形召回：base_form 精确匹配 + reading 列匹配（可愛い ↔ かわいい ↔ カワイイ，
      // 查询侧由 expandReadingCandidates 构造读音候选；同音噪声由相关性排序压底）。
      const placeholders = normalizedTerms.map(() => '?').join(', ');
      // `song_lyrics.media_kind` 是 0.29.0 的后加列（ADR-0027 §2），而 schema 迁移只在
      // 重建/增量索引里跑（「rebuild 即迁移」）：升级后、重建前的旧库没有这一列。
      // 此时退回常量 'audio'（旧库不可能有视频条目），否则整条查询抛错、被下面的
      // `catch` 吞成「零命中」——那是一种看不见的静默失败。
      const mediaKindColumn = hasSongLyricsMediaKind(db) ? 'sl.media_kind' : "'audio'";
      const matchedRows = db
        .prepare(
          `
            SELECT
              sl.id AS lyric_id,
              sl.song_id,
              sl.timestamp,
              sl.original_text,
              ${mediaKindColumn} AS media_kind,
              lt.base_form,
              lt.surface,
              lt.reading
            FROM lyric_tokens lt
            JOIN song_lyrics sl ON sl.id = lt.lyric_id
            WHERE lt.lang = ? AND (lt.base_form IN (${placeholders}) OR lt.reading IN (${placeholders}))
            ORDER BY sl.song_id, sl.timestamp, lt.token_index
          `
        )
        .all(OFFICIAL_NLP_LANGUAGE, ...normalizedTerms, ...normalizedTerms) as Array<{
        lyric_id: number;
        song_id: string;
        timestamp: number;
        original_text: string;
        media_kind: string | null;
        base_form: string;
        surface: string;
        reading: string | null;
      }>;

      if (matchedRows.length === 0) {
        return [];
      }

      const matchedSet = new Set(normalizedTerms);
      const matchedCountByLyricId = new Map<number, number>();
      const matchedTermsByLyricId = new Map<number, Set<string>>();
      const lyricMetaById = new Map<number, { songId: string; time: number; rawText: string; mediaKind: MediaKind }>();

      for (const row of matchedRows) {
        matchedCountByLyricId.set(row.lyric_id, (matchedCountByLyricId.get(row.lyric_id) ?? 0) + 1);
        let matchedTerms = matchedTermsByLyricId.get(row.lyric_id);
        if (!matchedTerms) {
          matchedTerms = new Set<string>();
          matchedTermsByLyricId.set(row.lyric_id, matchedTerms);
        }
        matchedTerms.add(row.base_form);
        lyricMetaById.set(row.lyric_id, {
          songId: row.song_id,
          time: Number(row.timestamp),
          rawText: row.original_text,
          // 媒体类型从 song_lyrics.media_kind 带出（ADR-0027 §4.4）：卡片徽标不必再查库
          mediaKind: row.media_kind === 'video' ? 'video' : 'audio'
        });
      }

      const lyricIds = [...lyricMetaById.keys()];
      const lyricPlaceholders = lyricIds.map(() => '?').join(', ');
      const tokenRows = db
        .prepare(
          `
            SELECT lyric_id, token_index, surface, base_form, reading, pos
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
      }>;

      const hitsByLyricId = new Map<number, SearchHit>();

      for (const lyricId of lyricIds) {
        const meta = lyricMetaById.get(lyricId);
        if (!meta) {
          continue;
        }
        hitsByLyricId.set(lyricId, {
          songId: meta.songId,
          time: meta.time,
          rawText: meta.rawText,
          mediaKind: meta.mediaKind,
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
          matched: matchedSet.has(row.base_form) || (row.reading != null && matchedSet.has(row.reading))
        });
      }

      // 相关性排序（0.62.0）：查询形优先于词典形，词典形优先于其它活用。
      //   4 = 某个 token 的 surface 恰等于查询词（原文就是「壊す」）
      //   3 = 原文包含查询串但被拆词（如「壊れた」被切成 壊れ + た）
      //   2 = token 是词典形本身（surface === base），且 base 属于查询的词典形集合
      //   1 = 同一词典形的其它活用（如查「壊す」命中「壊した」）
      //   0 = 仅通过读音 / 变体候选命中
      // 同强度内按命中的去重查询词数（匹配率）、命中 token 数、songId/time 稳定排序。
      const formStrengthByLyricId = new Map<number, number>();
      if (primaryTerm) {
        const baseForms = new Set(
          (options?.primaryBaseForms && options.primaryBaseForms.length > 0 ? options.primaryBaseForms : [primaryTerm])
            .map((form) => form.trim().normalize('NFC'))
            .filter((form) => form.length > 0)
        );
        for (const [lyricId, hit] of hitsByLyricId) {
          const text = (hit.rawText ?? '').normalize('NFC');
          const exactSurface = hit.tokens.some((token) => token.surface.normalize('NFC') === primaryTerm);
          const exactText = text.includes(primaryTerm);
          const dictionaryForm = hit.tokens.some((token) => {
            const base = token.base.normalize('NFC');
            return token.surface.normalize('NFC') === base && baseForms.has(base);
          });
          const otherInflection = hit.tokens.some((token) => baseForms.has(token.base.normalize('NFC')));
          const strength = exactSurface ? 4 : exactText ? 3 : dictionaryForm ? 2 : otherInflection ? 1 : 0;
          formStrengthByLyricId.set(lyricId, strength);
        }
      }

      const ranked = [...hitsByLyricId.entries()]
        .sort((left, right) => {
          const leftStrength = formStrengthByLyricId.get(left[0]) ?? 0;
          const rightStrength = formStrengthByLyricId.get(right[0]) ?? 0;
          if (leftStrength !== rightStrength) {
            return rightStrength - leftStrength;
          }

          const leftTerms = matchedTermsByLyricId.get(left[0])?.size ?? 0;
          const rightTerms = matchedTermsByLyricId.get(right[0])?.size ?? 0;
          if (leftTerms !== rightTerms) {
            return rightTerms - leftTerms;
          }

          const leftCount = matchedCountByLyricId.get(left[0]) ?? 0;
          const rightCount = matchedCountByLyricId.get(right[0]) ?? 0;
          if (leftCount !== rightCount) {
            return rightCount - leftCount;
          }

          if (left[1].songId !== right[1].songId) {
            return left[1].songId.localeCompare(right[1].songId);
          }

          return left[1].time - right[1].time;
        })
        .map((entry) => entry[1]);

      return this.limit ? ranked.slice(0, this.limit) : ranked;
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
   * 原文搜索（ADR-0054）：对 `song_lyrics.original_text` 做字面连续子串匹配。
   *
   * - `instr(lower(...), lower(?))`：ASCII 大小写不敏感；`%` / `_` 不是通配符；
   * - 只命中正文行：SQL 一次读取「命中时间戳组」的行，再复用 core 的
   *   `classifyStoredLyricLines()` 排除译文，不在 SQL 复制分类规则；
   * - `tokens` 恒为 `[]`；`matches` 在 JS 侧按 UTF-16 计算全部非重叠出现位置；
   * - 查询失败抛 `SearchQueryError`，不吞成零结果。
   */
  async searchRaw(query: string): Promise<SearchHit[]> {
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
      const mediaKindColumn = hasSongLyricsMediaKind(db) ? 'sl.media_kind' : "'audio'";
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
            )
            SELECT
              sl.id,
              sl.song_id AS songId,
              sl.timestamp AS time,
              sl.original_text AS rawText,
              ${mediaKindColumn} AS media_kind
            FROM song_lyrics sl
            JOIN matched_groups m
              ON m.song_id = sl.song_id
             AND sl.timestamp >= m.timestamp - 0.001
             AND sl.timestamp <= m.timestamp + 0.001
            ORDER BY sl.song_id, sl.timestamp, sl.id
          `
        )
        .all(needle) as Array<{
        id: number;
        songId: string;
        time: number;
        rawText: string;
        media_kind: string | null;
      }>;

      if (rows.length === 0) {
        return [];
      }

      const textRows = classifyStoredLyricLines(rows).text;
      const needleLower = asciiLower(needle);
      const hits: SearchHit[] = textRows
        .filter((row) => asciiLower(row.rawText).includes(needleLower))
        .map((row) => ({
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
   * posFilter → lyric_tokens.pos 前缀条件（design.md §1 映射表）。
   *
   * 前缀集合来自 `@okashi/core` 的单一口径，**不在此写字面量**：换分词词典时
   * 词性体系会变（UniDic/SudachiDict 用 `形状詞` 而非 IPADIC 的 `名詞-形容動詞語幹`），
   * 口径若在前后端各写一份，就会出现「统计漏词但界面还能显示」这类静默不一致。
   */
  private static readonly WORD_STATS_POS_CONDITIONS: Record<Exclude<WordStatsPosFilter, 'all'>, string> = (() => {
    const like = (heads: readonly string[]): string =>
      `(${heads.map((head) => `lt.pos LIKE '${head}%'`).join(' OR ')})`;
    const headsFor = (filter: string): readonly string[] => {
      switch (filter) {
        case 'noun':
          return ['名詞'];
        case 'verb':
          return ['動詞'];
        case 'adjective':
          return ['形容詞'];
        case 'adverb':
          return ['副詞'];
        default:
          return CONTENT_POS_HEADS;
      }
    };
    const filters = ['content', 'noun', 'verb', 'adjective', 'adverb'] as const;
    return Object.fromEntries(filters.map((filter) => [filter, like(headsFor(filter))])) as Record<
      Exclude<WordStatsPosFilter, 'all'>,
      string
    >;
  })();

  /**
   * 歌词词频统计（ADR-0013）：按词典形聚合 lyric_tokens 的出现次数。
   *
   * 口径：仅计 lang='ja'、pos != 'unknown'（兜底 token）、非空 base_form，
   * 且通过歌词文字判定（ADR-0017）的 token——标点/符号/空格在任何口径下都不计入，
   * 「全部」口径只放开虚词。
   * posFilter 默认 'content'（名/動/形容/副詞）。SQL 按 (base_form, pos, reading)
   * 组合分组，JS 内归并出每个词典形的总次数与众数 pos/reading（平票取先出现者，稳定）。
   * 查询失败抛 `SearchQueryError`（C6）：不再静默降级为空结果。
   */
  async wordStats(options?: WordStatsOptions): Promise<WordStatsResult> {
    const posFilter: WordStatsPosFilter = options?.posFilter ?? 'content';
    const sort: WordStatsSort = options?.sort === 'tokenCount' ? 'tokenCount' : 'songCount';
    const songIds = [...new Set((options?.songIds ?? []).map((id) => id.trim()).filter((id) => id.length > 0))];

    // limit：未提供默认 200；0/负数 = 不限
    let effectiveLimit = 200;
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
      const whereClauses = ["lt.lang = 'ja'", "lt.pos != 'unknown'", "lt.base_form != ''"];
      if (posFilter !== 'all') {
        whereClauses.push(SqliteSearchService.WORD_STATS_POS_CONDITIONS[posFilter]);
      }
      if (songIds.length > 0) {
        whereClauses.push(`sl.song_id IN (${songIds.map(() => '?').join(', ')})`);
      }

      const rows = db
        .prepare(
          `
            SELECT
              lt.base_form,
              lt.pos,
              COALESCE(NULLIF(lt.reading, '*'), lt.surface) AS reading,
              sl.song_id,
              COUNT(*) AS c
            FROM lyric_tokens lt
            JOIN song_lyrics sl ON sl.id = lt.lyric_id
            WHERE ${whereClauses.join(' AND ')}
            GROUP BY lt.base_form, lt.pos, reading, sl.song_id
          `
        )
        .all(...songIds) as Array<{
        base_form: string;
        pos: string | null;
        reading: string | null;
        song_id: string;
        c: number | bigint;
      }>;

      interface WordAgg {
        word: string;
        songIds: Set<string>;
        tokenCount: number;
        posCounts: Map<string, number>;
        readingCounts: Map<string, number>;
      }

      const byWord = new Map<string, WordAgg>();
      const totalSongIds = new Set<string>();
      let totalCount = 0;

      for (const row of rows) {
        const count = Number(row.c);
        if (!Number.isFinite(count) || count <= 0) {
          continue;
        }
        // ADR-0017：歌词文字判定兜底过滤。存量库（未重建）里仍存有标点 token，
        // 其中 ASCII 符号带 IPADIC unk.def 兜底词性 名詞-サ変接続（实测「(」曾居实词榜第 2），
        // 会被实词白名单放过，故在归并前用与入库同一判定挡下。
        if (!isLyricToken({ base: row.base_form, pos: row.pos })) {
          continue;
        }
        totalCount += count;
        totalSongIds.add(row.song_id);

        let agg = byWord.get(row.base_form);
        if (!agg) {
          agg = {
            word: row.base_form,
            songIds: new Set(),
            tokenCount: 0,
            posCounts: new Map(),
            readingCounts: new Map()
          };
          byWord.set(row.base_form, agg);
        }
        agg.songIds.add(row.song_id);
        agg.tokenCount += count;

        const pos = row.pos ?? '';
        agg.posCounts.set(pos, (agg.posCounts.get(pos) ?? 0) + count);
        const reading = row.reading ?? '';
        agg.readingCounts.set(reading, (agg.readingCounts.get(reading) ?? 0) + count);
      }

      // 众数：取累计次数最大者；平票时保留先出现项（稳定）。
      const pickModal = (counts: Map<string, number>): string => {
        let modal = '';
        let modalCount = -1;
        for (const [value, valueCount] of counts) {
          if (valueCount > modalCount) {
            modal = value;
            modalCount = valueCount;
          }
        }
        return modal;
      };

      const merged = [...byWord.values()].map((agg): WordStatEntry => ({
        word: agg.word,
        reading: pickModal(agg.readingCounts),
        pos: pickModal(agg.posCounts),
        songCount: agg.songIds.size,
        tokenCount: agg.tokenCount,
        count: agg.tokenCount
      }));

      merged.sort((a, b) => {
        const primary = sort === 'tokenCount' ? 'tokenCount' : 'songCount';
        const secondary = primary === 'songCount' ? 'tokenCount' : 'songCount';
        if (a[primary] !== b[primary]) {
          return b[primary] - a[primary];
        }
        if (a[secondary] !== b[secondary]) {
          return b[secondary] - a[secondary];
        }
        return a.word < b.word ? -1 : a.word > b.word ? 1 : 0;
      });

      return {
        entries: effectiveLimit > 0 ? merged.slice(offset, offset + effectiveLimit) : merged,
        totalSongs: totalSongIds.size,
        totalCount,
        totalWords: byWord.size,
        hasMore: effectiveLimit > 0 ? offset + effectiveLimit < merged.length : false
      };
    } catch (error) {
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
}

export class StubSearchService implements SearchService {
  async search(_baseForm: string): Promise<SearchHit[]> {
    return [];
  }

  async searchAny(_terms: string[], _options?: SearchAnyOptions): Promise<SearchHit[]> {
    return [];
  }

  async searchRaw(_query: string): Promise<SearchHit[]> {
    return [];
  }
}
