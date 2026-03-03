import { DatabaseSync } from "node:sqlite";
function toFtsExactTerm(term) {
    return `"${term.replace(/"/g, '""')}"`;
}
function toFtsOrTerms(terms) {
    return terms.map((term) => toFtsExactTerm(term)).join(" OR ");
}
export class SqliteSearchService {
    dbPath;
    limit;
    constructor(options) {
        this.dbPath = options.dbPath;
        this.limit = options.limit ?? 20;
    }
    async search(baseForm) {
        return this.searchAny([baseForm]);
    }
    async searchAny(terms) {
        const normalizedTerms = terms
            .map((term) => term.trim())
            .filter((term) => term.length > 0)
            .slice(0, 16);
        if (normalizedTerms.length === 0) {
            return [];
        }
        let db;
        try {
            db = new DatabaseSync(this.dbPath);
            const statement = db.prepare(`
          SELECT song_id, time, raw_text, MIN(rank) AS best_rank
          FROM lyric_index
          WHERE lyric_index MATCH ?
          GROUP BY song_id, time, raw_text
          ORDER BY best_rank
          LIMIT ?
        `);
            const query = toFtsOrTerms(normalizedTerms);
            const rows = statement.all(query, this.limit);
            return rows.map((row) => ({
                songId: row.song_id,
                time: Number(row.time),
                rawText: row.raw_text
            }));
        }
        catch {
            return [];
        }
        finally {
            db?.close();
        }
    }
}
export class StubSearchService {
    async search(_baseForm) {
        return [];
    }
    async searchAny(_terms) {
        return [];
    }
}
//# sourceMappingURL=index.js.map