import Database from 'better-sqlite3';
import { emptySearchPage } from './pagination.js';
import { executeRawSearch, executeRawSearchPage } from './rawSearch.js';
import { executeTokenSearch, executeTokenSearchPage } from './tokenSearch.js';
import {
  SearchQueryError,
  type SearchAnyOptions,
  type SearchHit,
  type SearchPageOptions,
  type SearchPageResult,
  type SearchRawOptions,
  type SearchService,
  type SqliteSearchServiceOptions,
  type WordStatsOptions,
  type WordStatsResult
} from './types.js';
import { executeWordStats } from './wordStats.js';

export * from './types.js';

/**
 * `SqliteSearchService` 默认打开只读连接；仅依赖当前完整 `song_lyrics` schema。
 */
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

  private withReadDb<T>(run: (db: Database.Database) => T): T {
    let db: Database.Database;
    const ownsDb = !this.providedDb;
    try {
      db = this.providedDb ?? new Database(this.dbPath, { readonly: true });
    } catch {
      // 打开失败 = 库不可用（C6）：显式抛错，不再吞成零命中。
      throw new SearchQueryError(`无法打开索引库：${this.dbPath}`, 'db_unavailable');
    }

    try {
      return run(db);
    } catch (error) {
      if (error instanceof SearchQueryError) {
        throw error;
      }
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

  async search(baseForm: string, options?: SearchAnyOptions): Promise<SearchHit[]> {
    return this.searchAny([baseForm], options);
  }

  async searchAny(terms: string[], options?: SearchAnyOptions): Promise<SearchHit[]> {
    const normalizedTerms = [...new Set(terms.map((term) => term.trim()).filter((term) => term.length > 0))];
    if (normalizedTerms.length === 0) {
      return [];
    }

    return this.withReadDb((db) => executeTokenSearch(db, normalizedTerms, options, this.limit));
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

    return this.withReadDb((db) => executeTokenSearchPage(db, normalizedTerms, options));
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

    return this.withReadDb((db) => executeRawSearch(db, needle, options, this.limit));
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

    return this.withReadDb((db) => executeRawSearchPage(db, needle, options));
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
    return this.withReadDb((db) => executeWordStats(db, options));
  }
}
