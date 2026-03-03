import { DatabaseSync } from "node:sqlite";

export interface SearchHit {
  songId: string;
  time: number;
  rawText?: string;
}

export interface SearchService {
  search(baseForm: string): Promise<SearchHit[]>;
  searchAny?(terms: string[]): Promise<SearchHit[]>;
}

export interface SqliteSearchServiceOptions {
  dbPath: string;
  limit?: number;
}

function toFtsExactTerm(term: string): string {
  return `"${term.replace(/"/g, '""')}"`;
}

function toFtsOrTerms(terms: string[]): string {
  return terms.map((term) => toFtsExactTerm(term)).join(" OR ");
}

export class SqliteSearchService implements SearchService {
  private readonly dbPath: string;
  private readonly limit?: number;

  constructor(options: SqliteSearchServiceOptions) {
    this.dbPath = options.dbPath;
    this.limit =
      typeof options.limit === 'number' && Number.isFinite(options.limit) && options.limit > 0
        ? Math.floor(options.limit)
        : undefined;
  }

  async search(baseForm: string): Promise<SearchHit[]> {
    return this.searchAny([baseForm]);
  }

  async searchAny(terms: string[]): Promise<SearchHit[]> {
    const normalizedTerms = terms
      .map((term) => term.trim())
      .filter((term) => term.length > 0)
      .slice(0, 16);

    if (normalizedTerms.length === 0) {
      return [];
    }

    let db: DatabaseSync | undefined;
    try {
      db = new DatabaseSync(this.dbPath);
      const statement = db.prepare(
        this.limit
          ? `
          SELECT song_id, time, raw_text, MIN(rank) AS best_rank
          FROM lyric_index
          WHERE lyric_index MATCH ?
          GROUP BY song_id, time, raw_text
          ORDER BY best_rank
          LIMIT ?
        `
          : `
          SELECT song_id, time, raw_text, MIN(rank) AS best_rank
          FROM lyric_index
          WHERE lyric_index MATCH ?
          GROUP BY song_id, time, raw_text
          ORDER BY best_rank
        `
      );

      const query = toFtsOrTerms(normalizedTerms);
      const rows = (this.limit ? statement.all(query, this.limit) : statement.all(query)) as Array<{
        song_id: string;
        time: number;
        raw_text: string;
      }>;

      return rows.map((row) => ({
        songId: row.song_id,
        time: Number(row.time),
        rawText: row.raw_text
      }));
    } catch {
      return [];
    } finally {
      db?.close();
    }
  }
}

export class StubSearchService implements SearchService {
  async search(_baseForm: string): Promise<SearchHit[]> {
    return [];
  }

  async searchAny(_terms: string[]): Promise<SearchHit[]> {
    return [];
  }
}
