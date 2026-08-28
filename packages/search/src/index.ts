import Database from 'better-sqlite3';
import path from 'node:path';

export interface SearchHit {
  songId: string;
  time: number;
  rawText?: string;
  tokens: Array<{
    surface: string;
    base: string;
    reading?: string;
    pos?: string;
    matched: boolean;
    glosses?: string[];
  }>;
}

export interface SearchService {
  search(baseForm: string): Promise<SearchHit[]>;
  searchAny?(terms: string[], options?: SearchAnyOptions): Promise<SearchHit[]>;
}

/**
 * searchAny 选项（ADR：搜索相关性排序）。
 * primaryTerm 为用户输入的原始查询词，用于判定"整词命中"——
 * 歌词原文包含该词（或某个 token 的 base_form 等于该词）时置顶。
 */
export interface SearchAnyOptions {
  primaryTerm?: string;
}

/** 词频统计词性筛选（ADR-0013）：content 为默认实词口径（名/动/形容/副词）。 */
export type WordStatsPosFilter = 'content' | 'noun' | 'verb' | 'adjective' | 'adverb' | 'all';

export interface WordStatsOptions {
  posFilter?: WordStatsPosFilter; // 默认 'content'
  songIds?: string[]; // 提供时只统计这些歌（播放列表范围）
  limit?: number; // 默认 200，0/负数 = 不限
}

export interface WordStatEntry {
  word: string; // base_form（词典形）
  reading: string; // 众数读音（平假名；缺失回退 surface）
  pos: string; // 众数词性（原始 IPADIC 串，如 名詞-一般）
  count: number;
}

export interface WordStatsResult {
  entries: WordStatEntry[];
  totalCount: number; // 当前口径下全部计入 token 数（占比分母，不受 limit 影响）
  totalWords: number; // 去重词典形总数（同口径）
}

export interface SqliteSearchServiceOptions {
  dbPath: string;
  limit?: number;
  jmdictDbPath?: string;
}

export class SqliteSearchService implements SearchService {
  private readonly dbPath: string;
  private readonly limit?: number;
  private readonly jmdictDbPath: string;

  /**
   * JMdict 读音索引（懒加载，进程生命周期内复用）：
   * undefined = 未构建；null = 构建失败/词典缺失（失败开放，读音保持众数）；
   * Map = 就绪。key 为 kanji/kana 单元格按 ' | ' 拆分后的单个词形，
   * value 为候选读音（命中行 kana 拆分去重后 ' | ' 拼接）。
   */
  private readingsIndex: Map<string, string> | null | undefined = undefined;

  constructor(options: SqliteSearchServiceOptions) {
    this.dbPath = options.dbPath;
    this.limit =
      typeof options.limit === 'number' && Number.isFinite(options.limit) && options.limit > 0
        ? Math.floor(options.limit)
        : undefined;
    this.jmdictDbPath = options.jmdictDbPath ?? path.resolve(process.cwd(), 'data', 'jmdict-eng-3.6.2.db');
  }

  private splitDictionaryCell(value: string): string[] {
    return value
      .split(/\s*\|\s*|\s*；\s*|\s*;\s*|\s*、\s*|\s*／\s*|\s*\/\s*/g)
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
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

    let db: Database.Database | undefined;
    try {
      db = new Database(this.dbPath);

      const placeholders = normalizedTerms.map(() => '?').join(', ');
      const matchedRows = db
        .prepare(
          `
            SELECT
              sl.id AS lyric_id,
              sl.song_id,
              sl.timestamp,
              sl.original_text,
              lt.base_form,
              lt.surface,
              lt.reading
            FROM lyric_tokens lt
            JOIN song_lyrics sl ON sl.id = lt.lyric_id
            WHERE lt.base_form IN (${placeholders})
            ORDER BY sl.song_id, sl.timestamp, lt.token_index
          `
        )
        .all(...normalizedTerms) as Array<{
        lyric_id: number;
        song_id: string;
        timestamp: number;
        original_text: string;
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
      const lyricMetaById = new Map<number, { songId: string; time: number; rawText: string }>();
      const matchedBaseForms = new Set<string>();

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
          rawText: row.original_text
        });

        if (row.base_form && matchedSet.has(row.base_form)) {
          matchedBaseForms.add(row.base_form);
        }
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

      const glossMap = this.lookupGlosses([...matchedBaseForms]);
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
          tokens: []
        });
      }

      for (const row of tokenRows) {
        const hit = hitsByLyricId.get(row.lyric_id);
        if (!hit) {
          continue;
        }

        const matched = matchedSet.has(row.base_form);
        const glosses = matched ? glossMap.get(row.base_form) : undefined;

        hit.tokens.push({
          surface: row.surface,
          base: row.base_form,
          reading: row.reading ?? undefined,
          pos: row.pos ?? undefined,
          matched,
          glosses: glosses && glosses.length > 0 ? glosses : undefined
        });
      }

      // 相关性排序（0.9.1）：
      //   1. 整词命中强度降序：
      //        2 = 某 token 的 base_form 恰等于 primaryTerm（干净整词命中）
      //        1 = 原文包含 primaryTerm，但无单 token 等于它（如被 zh 路由拆成 金/輪/際 的行）
      //        0 = 非整词命中（仅子词/变体命中）
      //      修复"金輪際"干净整词命中被拆散子词匹配压在下面、又与纯子词结果混排的问题。
      //   2. 同强度内按命中的去重查询词数（匹配率）降序。
      //   3. 再按命中 token 行数降序，最后 songId/time 稳定排序。
      const wholeStrengthByLyricId = new Map<number, number>();
      for (const [lyricId, meta] of lyricMetaById) {
        let strength = 0;
        if (primaryTerm) {
          const tokenIsWhole = matchedTermsByLyricId.get(lyricId)?.has(primaryTerm) ?? false;
          const textContains = (meta.rawText ?? '').normalize('NFC').includes(primaryTerm);
          strength = tokenIsWhole ? 2 : textContains ? 1 : 0;
        }
        wholeStrengthByLyricId.set(lyricId, strength);
      }

      const ranked = [...hitsByLyricId.entries()]
        .sort((left, right) => {
          const leftStrength = wholeStrengthByLyricId.get(left[0]) ?? 0;
          const rightStrength = wholeStrengthByLyricId.get(right[0]) ?? 0;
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
    } catch {
      return [];
    } finally {
      db?.close();
    }
  }

  /** posFilter → lyric_tokens.pos 前缀条件（design.md §1 映射表）。 */
  private static readonly WORD_STATS_POS_CONDITIONS: Record<Exclude<WordStatsPosFilter, 'all'>, string> = {
    content: "(lt.pos LIKE '名詞%' OR lt.pos LIKE '動詞%' OR lt.pos LIKE '形容詞%' OR lt.pos LIKE '副詞%')",
    noun: "lt.pos LIKE '名詞%'",
    verb: "lt.pos LIKE '動詞%'",
    adjective: "lt.pos LIKE '形容詞%'",
    adverb: "lt.pos LIKE '副詞%'"
  };

  /**
   * 歌词词频统计（ADR-0013）：按词典形聚合 lyric_tokens 的出现次数。
   *
   * 口径：仅计 lang='ja'、pos != 'unknown'（兜底 token）、非空 base_form 的 token；
   * posFilter 默认 'content'（名/動/形容/副詞）。SQL 按 (base_form, pos, reading)
   * 组合分组，JS 内归并出每个词典形的总次数与众数 pos/reading（平票取先出现者，稳定）。
   * 出错时静默降级为空结果（与 searchAny 一致），由调用方呈现错误态。
   */
  async wordStats(options?: WordStatsOptions): Promise<WordStatsResult> {
    const emptyResult: WordStatsResult = { entries: [], totalCount: 0, totalWords: 0 };

    const posFilter: WordStatsPosFilter = options?.posFilter ?? 'content';
    const songIds = [...new Set((options?.songIds ?? []).map((id) => id.trim()).filter((id) => id.length > 0))];

    // limit：未提供默认 200；0/负数 = 不限
    let effectiveLimit = 200;
    if (typeof options?.limit === 'number' && Number.isFinite(options.limit)) {
      effectiveLimit = options.limit > 0 ? Math.floor(options.limit) : 0;
    }

    let db: Database.Database | undefined;
    try {
      db = new Database(this.dbPath, { readonly: true });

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
            SELECT lt.base_form, lt.pos, COALESCE(NULLIF(lt.reading, '*'), lt.surface) AS reading, COUNT(*) AS c
            FROM lyric_tokens lt
            JOIN song_lyrics sl ON sl.id = lt.lyric_id
            WHERE ${whereClauses.join(' AND ')}
            GROUP BY lt.base_form, lt.pos, reading
          `
        )
        .all(...songIds) as Array<{
        base_form: string;
        pos: string | null;
        reading: string | null;
        c: number | bigint;
      }>;

      interface WordAgg {
        word: string;
        count: number;
        posCounts: Map<string, number>;
        readingCounts: Map<string, number>;
      }

      const byWord = new Map<string, WordAgg>();
      let totalCount = 0;

      for (const row of rows) {
        const count = Number(row.c);
        if (!Number.isFinite(count) || count <= 0) {
          continue;
        }
        totalCount += count;

        let agg = byWord.get(row.base_form);
        if (!agg) {
          agg = { word: row.base_form, count: 0, posCounts: new Map(), readingCounts: new Map() };
          byWord.set(row.base_form, agg);
        }
        agg.count += count;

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
        count: agg.count
      }));

      // JMdict 原型读音修正：众数读音常来自活用形表层（知る 家族 知ら 335 > 知る 63
      // → 众数 しら），以词典中原型读音为准。规则：
      //   1. 索引未就绪（缺失/构建失败）或该词无候选 → 保留众数；
      //   2. 众数读音在候选中 → 保留众数（保护 君 くん/きみ 类多读音词的语境众数）；
      //   3. 否则取首个候选（JMdict 行序）。
      if (this.readingsIndex === undefined) {
        this.readingsIndex = this.buildReadingsIndex();
      }
      const readingsIndex = this.readingsIndex;
      if (readingsIndex) {
        for (const entry of merged) {
          const candidatesCell = readingsIndex.get(entry.word);
          if (!candidatesCell) {
            continue;
          }
          const candidates = this.splitDictionaryCell(candidatesCell);
          if (candidates.length === 0 || candidates.includes(entry.reading)) {
            continue;
          }
          entry.reading = candidates[0];
        }
      }

      merged.sort((a, b) => {
        if (b.count !== a.count) {
          return b.count - a.count;
        }
        return a.word < b.word ? -1 : a.word > b.word ? 1 : 0;
      });

      return {
        entries: effectiveLimit > 0 ? merged.slice(0, effectiveLimit) : merged,
        totalCount,
        totalWords: byWord.size
      };
    } catch {
      return emptyResult;
    } finally {
      db?.close();
    }
  }

  /**
   * 构建 JMdict 读音索引（词表静态，构建一次后进程内复用）。
   *
   * 全表流式遍历（等价查询 `kanji=? OR kana=?` 不走索引且漏配多值单元格，实测更慢）：
   * kanji/kana 单元格按 ' | ' 等多值分隔符拆分，每个词形 key 登记该行全部
   * kana 拆分值为候选（去重，' | ' 拼接存回）。词典缺失/损坏等任何异常 →
   * 返回 null（失败开放：读音保持众数，功能降级不报错）。
   */
  private buildReadingsIndex(): Map<string, string> | null {
    let jmdictDb: Database.Database | undefined;
    try {
      jmdictDb = new Database(this.jmdictDbPath, { readonly: true });
      const tableRow = jmdictDb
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
        return null;
      }

      const columns = jmdictDb.prepare(`PRAGMA table_info(${tableName});`).all() as Array<{ name: string }>;
      const hasKanji = columns.some((column) => column.name === 'kanji');
      const hasKana = columns.some((column) => column.name === 'kana');
      if (!hasKanji || !hasKana) {
        return null;
      }

      // 直接构建最终索引：45 万词形量级下，中间态 Map<key, Set> 会造成数百 MB
      // 瞬时堆峰值；这里对读音串做内部化（intern）去重，值串在追加时判重。
      const internedReadings = new Map<string, string>();
      const internReading = (reading: string): string => {
        const existing = internedReadings.get(reading);
        if (existing) {
          return existing;
        }
        internedReadings.set(reading, reading);
        return reading;
      };

      const index = new Map<string, string>();
      const register = (form: string, readings: string[]): void => {
        const key = internReading(form);
        let candidates = index.get(key);
        for (const reading of readings) {
          const value = internReading(reading);
          if (candidates === undefined) {
            candidates = value;
          } else if (candidates === value) {
            continue;
          } else if (` ${candidates} `.includes(` ${value} `)) {
            continue;
          } else {
            candidates = `${candidates} | ${value}`;
          }
        }
        index.set(key, candidates ?? '');
      };

      const statement = jmdictDb.prepare(`SELECT kanji, kana FROM ${tableName}`);
      for (const row of statement.iterate() as IterableIterator<{ kanji: string | null; kana: string | null }>) {
        const readings = this.splitDictionaryCell(row.kana ?? '').map(internReading);
        if (readings.length === 0) {
          continue;
        }
        for (const form of this.splitDictionaryCell(row.kanji ?? '')) {
          register(form, readings);
        }
        // kana 单元格本身也是词形（kana 专条 kanji 为空，如 する）
        for (const form of readings) {
          register(form, readings);
        }
      }
      return index;
    } catch {
      return null;
    } finally {
      jmdictDb?.close();
    }
  }

  private lookupGlosses(terms: string[]): Map<string, string[]> {
    const normalizedTerms = [...new Set(terms.map((term) => term.trim()).filter((term) => term.length > 0))];
    const result = new Map<string, string[]>();
    if (normalizedTerms.length === 0) {
      return result;
    }

    let jmdictDb: Database.Database | undefined;
    try {
      jmdictDb = new Database(this.jmdictDbPath, { readonly: true });
      const tableRow = jmdictDb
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
        return result;
      }

      const columns = jmdictDb.prepare(`PRAGMA table_info(${tableName});`).all() as Array<{ name: string }>;
      const hasJapanese = columns.some((column) => column.name === 'japanese');
      const hasKanji = columns.some((column) => column.name === 'kanji');
      const hasKana = columns.some((column) => column.name === 'kana');
      const hasEnglish = columns.some((column) => column.name === 'english');
      const hasGloss = columns.some((column) => column.name === 'gloss');

      const termColumns = [hasJapanese ? 'japanese' : null, hasKanji ? 'kanji' : null, hasKana ? 'kana' : null].filter(
        (column): column is string => Boolean(column)
      );

      const glossColumn = hasGloss ? 'gloss' : hasEnglish ? 'english' : null;
      if (termColumns.length === 0 || !glossColumn) {
        return result;
      }

      const whereClause = termColumns.map((column) => `${column} = ?`).join(' OR ');
      const statement = jmdictDb.prepare(
        `
          SELECT ${glossColumn} AS gloss
          FROM ${tableName}
          WHERE ${whereClause}
          LIMIT 5
        `
      );

      for (const term of normalizedTerms) {
        const params = termColumns.map(() => term);
        const rows = statement.all(...params) as Array<{ gloss?: string | null }>;
        const glosses = [...new Set(rows.map((row) => (row.gloss ?? '').trim()).filter((value) => value.length > 0))];
        if (glosses.length > 0) {
          result.set(term, glosses);
        }
      }
    } catch {
      return result;
    } finally {
      jmdictDb?.close();
    }

    return result;
  }
}

export class StubSearchService implements SearchService {
  async search(_baseForm: string): Promise<SearchHit[]> {
    return [];
  }

  async searchAny(_terms: string[], _options?: SearchAnyOptions): Promise<SearchHit[]> {
    return [];
  }
}
