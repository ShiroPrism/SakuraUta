import Database from "better-sqlite3";
import path from "node:path";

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

export interface SqliteSearchServiceOptions {
  dbPath: string;
  limit?: number;
  jmdictDbPath?: string;
}

export class SqliteSearchService implements SearchService {
  private readonly dbPath: string;
  private readonly limit?: number;
  private readonly jmdictDbPath: string;

  constructor(options: SqliteSearchServiceOptions) {
    this.dbPath = options.dbPath;
    this.limit =
      typeof options.limit === 'number' && Number.isFinite(options.limit) && options.limit > 0
        ? Math.floor(options.limit)
        : undefined;
    this.jmdictDbPath = options.jmdictDbPath ?? path.resolve(process.cwd(), "data", "jmdict-eng-3.6.2.db");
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
    const normalizedTerms = [...new Set(
      terms
      .map((term) => term.trim())
      .filter((term) => term.length > 0)
    )];

    if (normalizedTerms.length === 0) {
      return [];
    }

    // 整词命中判定用的主查询词（NFC 归一）
    const primaryTerm = options?.primaryTerm?.trim().normalize("NFC") ?? "";

    let db: Database.Database | undefined;
    try {
      db = new Database(this.dbPath);

      const placeholders = normalizedTerms.map(() => "?").join(", ");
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
      const lyricPlaceholders = lyricIds.map(() => "?").join(", ");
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
          const textContains = (meta.rawText ?? "").normalize("NFC").includes(primaryTerm);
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

      const columns = jmdictDb
        .prepare(`PRAGMA table_info(${tableName});`)
        .all() as Array<{ name: string }>;
      const hasJapanese = columns.some((column) => column.name === "japanese");
      const hasKanji = columns.some((column) => column.name === "kanji");
      const hasKana = columns.some((column) => column.name === "kana");
      const hasEnglish = columns.some((column) => column.name === "english");
      const hasGloss = columns.some((column) => column.name === "gloss");

      const termColumns = [
        hasJapanese ? "japanese" : null,
        hasKanji ? "kanji" : null,
        hasKana ? "kana" : null
      ].filter((column): column is string => Boolean(column));

      const glossColumn = hasGloss ? "gloss" : hasEnglish ? "english" : null;
      if (termColumns.length === 0 || !glossColumn) {
        return result;
      }

      const whereClause = termColumns.map((column) => `${column} = ?`).join(" OR ");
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
        const glosses = [...new Set(rows.map((row) => (row.gloss ?? "").trim()).filter((value) => value.length > 0))];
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
