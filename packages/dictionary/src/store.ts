import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import type {
  DictionaryEntry,
  DictionaryImportSummary,
  DictionaryInfo,
  DictionaryLookupResult,
  DictionaryTag,
  DictionaryTermMeta,
  GlossaryEntry,
  StructuredContentNode
} from './types.js';

export interface DictionaryImportInput {
  title: string;
  sourceFormat: string;
  revision: string | null;
  sourceLanguage: string | null;
  targetLanguage: string | null;
  stylesCss: string | null;
}

export interface DictionaryEntryInput {
  expression: string;
  reading: string;
  definitionTags: string[];
  termTags: string[];
  rules: string[];
  score: number;
  glossary: GlossaryEntry[];
  sequence: number | null;
}

export interface DictionaryTermMetaInput {
  expression: string;
  mode: string;
  data: unknown;
}

export interface DictionaryTagInput {
  name: string;
  category: string;
  sortOrder: number;
  notes: string;
  score: number;
}

/**
 * Yomitan 的屈折形条目可能是 redirect-only（例如 `deepest` 的 glossary 只有
 * `{ type: 'unknown', raw: ['deep', ['redirect']] }`）。unknown 节点没有可渲染的
 * 文本/结构，若继续返回会在词卡里变成一张空释义卡；这里把它视为“无内容”并在
 * lookup 阶段过滤。含可渲染内容的混合 glossary 仍然保留。
 */
function hasRenderableStructuredContent(node: StructuredContentNode | undefined): boolean {
  if (typeof node === 'string') {
    return node.trim().length > 0;
  }
  if (!node) {
    return false;
  }
  if (Array.isArray(node.content)) {
    return node.content.some(hasRenderableStructuredContent);
  }
  return node.content !== undefined && hasRenderableStructuredContent(node.content);
}

function hasRenderableGlossary(glossary: GlossaryEntry[]): boolean {
  return glossary.some((entry) => {
    switch (entry.type) {
      case 'text':
        return entry.text.trim().length > 0;
      case 'structured-content':
        return hasRenderableStructuredContent(entry.content);
      case 'image':
        return entry.path.trim().length > 0;
      case 'unknown':
      default:
        return false;
    }
  });
}

/**
 * In-progress import transaction handle. Every insert happens inside a
 * single SQLite transaction; call `commit()` once all banks are streamed in,
 * or `rollback()` (or simply let an exception propagate and call
 * `rollback()` in a catch block) to discard everything atomically.
 */
export interface DictionaryImportTransaction {
  readonly dictionaryId: string;
  addEntries(entries: DictionaryEntryInput[]): void;
  addTermMeta(items: DictionaryTermMetaInput[]): void;
  addTags(tags: DictionaryTagInput[]): void;
  commit(): DictionaryImportSummary;
  rollback(): void;
}

const SCHEMA_VERSION = 1;

/** 支持按语种隔离查词的规范语种标识。 */
export type DictionarySourceLanguage = 'ja' | 'en' | 'zh' | 'ko';

/**
 * 将 Yomitan `index.json` 或外部传入的语种标签归一化为四语之一；
 * 空值或未识别标签返回 `null`（视作通用词典，任何语种均可命中）。
 */
export function normalizeDictionaryLanguage(raw?: string | null): DictionarySourceLanguage | null {
  const cleaned = raw?.trim().toLowerCase();
  if (!cleaned) {
    return null;
  }
  const primary = cleaned.split(/[-_]/)[0] ?? '';
  switch (primary) {
    case 'ja':
    case 'jp':
    case 'jpn':
      return 'ja';
    case 'en':
    case 'eng':
      return 'en';
    case 'zh':
    case 'zho':
    case 'cmn':
    case 'yue':
    case 'cn':
      return 'zh';
    case 'ko':
    case 'kor':
    case 'kr':
      return 'ko';
    default:
      return null;
  }
}

/** CJK 表意文字（基本区 + 扩展A + 兼容区），用于判定查询候选是否为「含汉字」形态。 */
const KANJI_PATTERN = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/;

function containsKanji(text: string): boolean {
  return KANJI_PATTERN.test(text);
}

export class DictionaryStore {
  private readonly db: Database.Database;

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.applyPerformancePragmas();
    this.ensureSchema();
  }

  close(): void {
    this.db.close();
  }

  private applyPerformancePragmas(): void {
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA temp_store = MEMORY;');
    this.db.exec('PRAGMA mmap_size = 268435456;');
    this.db.exec('PRAGMA cache_size = -65536;');
    this.db.exec('PRAGMA wal_autocheckpoint = 1000;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    // WAL 模式下读写不互斥，但 schema DDL / checkpoint 边缘场景仍可能短暂
    // 拿不到锁；等待而非立即抛 SQLITE_BUSY（导入 worker 与主进程并存时）。
    this.db.exec('PRAGMA busy_timeout = 5000;');
  }

  private ensureSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS dictionary_schema_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS dictionaries (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        source_format TEXT NOT NULL,
        revision TEXT,
        source_language TEXT,
        target_language TEXT,
        priority INTEGER NOT NULL DEFAULT 0,
        enabled INTEGER NOT NULL DEFAULT 1,
        entry_count INTEGER NOT NULL DEFAULT 0,
        styles_css TEXT,
        imported_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS dictionary_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        dictionary_id TEXT NOT NULL REFERENCES dictionaries(id) ON DELETE CASCADE,
        expression TEXT NOT NULL,
        reading TEXT NOT NULL DEFAULT '',
        definition_tags TEXT NOT NULL DEFAULT '[]',
        term_tags TEXT NOT NULL DEFAULT '[]',
        rules TEXT NOT NULL DEFAULT '[]',
        score INTEGER NOT NULL DEFAULT 0,
        glossary TEXT NOT NULL DEFAULT '[]',
        sequence INTEGER
      );

      CREATE INDEX IF NOT EXISTS idx_dictionary_entries_expression
        ON dictionary_entries(dictionary_id, expression);
      CREATE INDEX IF NOT EXISTS idx_dictionary_entries_reading
        ON dictionary_entries(dictionary_id, reading);

      CREATE TABLE IF NOT EXISTS dictionary_term_meta (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        dictionary_id TEXT NOT NULL REFERENCES dictionaries(id) ON DELETE CASCADE,
        expression TEXT NOT NULL,
        mode TEXT NOT NULL,
        data TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_dictionary_term_meta_expression
        ON dictionary_term_meta(dictionary_id, expression);

      CREATE TABLE IF NOT EXISTS dictionary_tags (
        dictionary_id TEXT NOT NULL REFERENCES dictionaries(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT '',
        sort_order INTEGER NOT NULL DEFAULT 0,
        notes TEXT NOT NULL DEFAULT '',
        score INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (dictionary_id, name)
      );
    `);
    const row = this.db.prepare('SELECT value FROM dictionary_schema_meta WHERE key = ?').get('version') as
      { value: string } | undefined;
    if (!row) {
      this.db
        .prepare('INSERT INTO dictionary_schema_meta (key, value) VALUES (?, ?)')
        .run('version', String(SCHEMA_VERSION));
    }
  }

  /**
   * Begins a transactional import. Nothing is visible to `list()`/`lookup()`
   * callers with a *different* connection until `commit()` succeeds, and a
   * failure (thrown exception or explicit `rollback()`) leaves the store
   * exactly as it was before the import started.
   */
  beginImport(input: DictionaryImportInput): DictionaryImportTransaction {
    const dictionaryId = randomUUID();
    const db = this.db;
    let entryCount = 0;
    let termMetaCount = 0;
    let tagCount = 0;
    let finished = false;

    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(
        `INSERT INTO dictionaries
          (id, title, source_format, revision, source_language, target_language, priority, enabled, entry_count, styles_css, imported_at)
         VALUES (@id, @title, @sourceFormat, @revision, @sourceLanguage, @targetLanguage, @priority, 1, 0, @stylesCss, @importedAt)`
      ).run({
        id: dictionaryId,
        title: input.title,
        sourceFormat: input.sourceFormat,
        revision: input.revision,
        sourceLanguage: input.sourceLanguage,
        targetLanguage: input.targetLanguage,
        priority: this.nextPriority(),
        stylesCss: input.stylesCss,
        importedAt: new Date().toISOString()
      });
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }

    const insertEntryStmt = db.prepare(
      `INSERT INTO dictionary_entries
        (dictionary_id, expression, reading, definition_tags, term_tags, rules, score, glossary, sequence)
       VALUES (@dictionaryId, @expression, @reading, @definitionTags, @termTags, @rules, @score, @glossary, @sequence)`
    );
    const insertMetaStmt = db.prepare(
      `INSERT INTO dictionary_term_meta (dictionary_id, expression, mode, data)
       VALUES (@dictionaryId, @expression, @mode, @data)`
    );
    const insertTagStmt = db.prepare(
      `INSERT OR REPLACE INTO dictionary_tags (dictionary_id, name, category, sort_order, notes, score)
       VALUES (@dictionaryId, @name, @category, @sortOrder, @notes, @score)`
    );

    const ensureOpen = () => {
      if (finished) {
        throw new Error('Dictionary import transaction already finished (committed or rolled back).');
      }
    };

    return {
      dictionaryId,
      addEntries(entries) {
        ensureOpen();
        for (const entry of entries) {
          insertEntryStmt.run({
            dictionaryId,
            expression: entry.expression,
            reading: entry.reading,
            definitionTags: JSON.stringify(entry.definitionTags),
            termTags: JSON.stringify(entry.termTags),
            rules: JSON.stringify(entry.rules),
            score: entry.score,
            glossary: JSON.stringify(entry.glossary),
            sequence: entry.sequence
          });
        }
        entryCount += entries.length;
      },
      addTermMeta(items) {
        ensureOpen();
        for (const item of items) {
          insertMetaStmt.run({
            dictionaryId,
            expression: item.expression,
            mode: item.mode,
            data: JSON.stringify(item.data)
          });
        }
        termMetaCount += items.length;
      },
      addTags(tags) {
        ensureOpen();
        for (const tag of tags) {
          insertTagStmt.run({
            dictionaryId,
            name: tag.name,
            category: tag.category,
            sortOrder: tag.sortOrder,
            notes: tag.notes,
            score: tag.score
          });
        }
        tagCount += tags.length;
      },
      commit(): DictionaryImportSummary {
        ensureOpen();
        db.prepare('UPDATE dictionaries SET entry_count = ? WHERE id = ?').run(entryCount, dictionaryId);
        db.exec('COMMIT');
        finished = true;
        return {
          dictionaryId,
          title: input.title,
          entryCount,
          termMetaCount,
          tagCount,
          hasStyles: input.stylesCss != null
        };
      },
      rollback(): void {
        if (finished) return;
        db.exec('ROLLBACK');
        finished = true;
      }
    };
  }

  private nextPriority(): number {
    const row = this.db.prepare('SELECT MAX(priority) AS maxPriority FROM dictionaries').get() as {
      maxPriority: number | null;
    };
    return (row.maxPriority ?? -1) + 1;
  }

  list(): DictionaryInfo[] {
    const rows = this.db
      .prepare(
        `SELECT id, title, source_format, revision, source_language, target_language, priority, enabled, entry_count, styles_css, imported_at
         FROM dictionaries ORDER BY priority ASC`
      )
      .all() as Array<{
      id: string;
      title: string;
      source_format: string;
      revision: string | null;
      source_language: string | null;
      target_language: string | null;
      priority: number;
      enabled: number;
      entry_count: number;
      styles_css: string | null;
      imported_at: string;
    }>;
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      sourceFormat: row.source_format,
      revision: row.revision,
      sourceLanguage: row.source_language,
      targetLanguage: row.target_language,
      priority: row.priority,
      enabled: row.enabled === 1,
      entryCount: row.entry_count,
      hasStyles: row.styles_css != null,
      importedAt: row.imported_at
    }));
  }

  getStylesCss(dictionaryId: string): string | null {
    const row = this.db.prepare('SELECT styles_css FROM dictionaries WHERE id = ?').get(dictionaryId) as
      { styles_css: string | null } | undefined;
    return row?.styles_css ?? null;
  }

  remove(dictionaryId: string): boolean {
    const result = this.db.prepare('DELETE FROM dictionaries WHERE id = ?').run(dictionaryId);
    return result.changes > 0;
  }

  setEnabled(dictionaryId: string, enabled: boolean): boolean {
    const result = this.db
      .prepare('UPDATE dictionaries SET enabled = ? WHERE id = ?')
      .run(enabled ? 1 : 0, dictionaryId);
    return result.changes > 0;
  }

  /** 更新已导入词典的源语种（`null` 表示通用，不按语种隔离）。 */
  setSourceLanguage(dictionaryId: string, sourceLanguage: string | null): boolean {
    const normalized = sourceLanguage === null ? null : normalizeDictionaryLanguage(sourceLanguage);
    const result = this.db
      .prepare('UPDATE dictionaries SET source_language = ? WHERE id = ?')
      .run(normalized, dictionaryId);
    return result.changes > 0;
  }

  /** Reorders dictionaries; `orderedIds` gives the new priority order (index 0 = highest priority). */
  reorder(orderedIds: string[]): void {
    const update = this.db.prepare('UPDATE dictionaries SET priority = ? WHERE id = ?');
    const applyAll = this.db.transaction((ids: string[]) => {
      ids.forEach((id, index) => update.run(index, id));
    });
    applyAll(orderedIds);
  }

  /**
   * Looks up all enabled dictionaries for a set of candidate surface forms
   * (typically surface / base_form / reading of a clicked token), returning
   * results grouped by dictionary and ordered by dictionary priority.
   *
   * Candidates are expected in priority order (surface first). Within each
   * dictionary, entries are ranked so exact-expression matches to the
   * earliest candidates come first — e.g. clicking 純情 must not bury it
   * behind homophones like 殉情 that merely share the reading じゅんじょう.
   *
   * Kanji-exact preference: when a query candidate contains kanji and the
   * dictionary has entries whose expression matches it exactly (the surface
   * form or its base form), only those entries are returned — same-reading
   * homophones are dropped. When no exact expression match exists (or the
   * query is kana-only), all matches are returned as before.
   *
   * Redirect-only rows (Yomitan `non-lemma` rows whose glossary is only an
   * `unknown` redirect node) are dropped: they carry no renderable definition
   * and would otherwise surface as an empty card above the lemma entry.
   */
  lookup(candidates: string[], options?: { sourceLanguage?: string | null }): DictionaryLookupResult[] {
    const terms = [...new Set(candidates.map((c) => c.trim()).filter((c) => c.length > 0))];
    if (terms.length === 0) return [];

    const allEnabled = this.db
      .prepare('SELECT id, title, priority, source_language FROM dictionaries WHERE enabled = 1 ORDER BY priority ASC')
      .all() as Array<{ id: string; title: string; priority: number; source_language: string | null }>;
    const targetLang = normalizeDictionaryLanguage(options?.sourceLanguage);
    const dictionaries = targetLang
      ? allEnabled.filter((dict) => {
          const dictLang = normalizeDictionaryLanguage(dict.source_language);
          return dictLang === null || dictLang === targetLang;
        })
      : allEnabled;
    if (dictionaries.length === 0) return [];

    const candidateRank = new Map<string, number>(terms.map((term, index) => [term, index]));
    const rankOf = (value: string): number => {
      const rank = candidateRank.get(value);
      return rank === undefined ? Number.MAX_SAFE_INTEGER : rank;
    };

    // 注意：这里必须拆成 UNION ALL 两分支。`expression IN (...) OR reading IN (...)`
    // 的跨列 OR 会让 SQLite 放弃 multi-index OR、只走单索引的 dictionary_id 前缀，
    // 变成整词典全表扫描（含 glossary 大字段页，实测 57 万行 ~2.5s）；
    // 拆分后两分支分别命中 (dictionary_id, expression) / (dictionary_id, reading)
    // 复合索引（实测同数据 ~0.4ms）。UNION ALL 可能对同一行返回两次
    // （expression 与 reading 都命中），由下方 seenIds 按 id 去重。
    const placeholders = terms.map(() => '?').join(', ');
    const stmt = this.db.prepare(
      `SELECT id, dictionary_id, expression, reading, definition_tags, term_tags, rules, score, glossary, sequence
       FROM dictionary_entries
       WHERE dictionary_id = ? AND expression IN (${placeholders})
       UNION ALL
       SELECT id, dictionary_id, expression, reading, definition_tags, term_tags, rules, score, glossary, sequence
       FROM dictionary_entries
       WHERE dictionary_id = ? AND reading IN (${placeholders})
       ORDER BY score DESC, id ASC`
    );

    const results: DictionaryLookupResult[] = [];
    for (const dict of dictionaries) {
      const rows = stmt.all(dict.id, ...terms, dict.id, ...terms) as Array<{
        id: number;
        dictionary_id: string;
        expression: string;
        reading: string;
        definition_tags: string;
        term_tags: string;
        rules: string;
        score: number;
        glossary: string;
        sequence: number | null;
      }>;
      if (rows.length === 0) continue;
      // UNION ALL 双命中去重：同一行 expression 与 reading 都命中时只保留首个
      // （rows 已按 score DESC, id ASC 排序）。
      const seenIds = new Set<number>();
      // 同一义项可能存在多条录入行（如汉字词条 + 纯假名词条共享 sequence 且释义相同），
      // 去重以避免查询结果出现重复释义。不同 glossary 的同 sequence 行保留。
      const seenSenses = new Set<string>();
      let entries: DictionaryEntry[] = [];
      for (const row of rows) {
        if (seenIds.has(row.id)) {
          continue;
        }
        seenIds.add(row.id);
        if (row.sequence !== null) {
          const dedupKey = `${row.sequence}\u0000${row.glossary}`;
          if (seenSenses.has(dedupKey)) {
            continue;
          }
          seenSenses.add(dedupKey);
        }
        const glossary = JSON.parse(row.glossary) as GlossaryEntry[];
        if (!hasRenderableGlossary(glossary)) {
          // 屈折形 redirect-only 行：不要把它当成精确命中返回一张空卡。
          continue;
        }
        entries.push({
          id: row.id,
          dictionaryId: row.dictionary_id,
          expression: row.expression,
          reading: row.reading,
          definitionTags: JSON.parse(row.definition_tags),
          termTags: JSON.parse(row.term_tags),
          rules: JSON.parse(row.rules),
          score: row.score,
          glossary,
          sequence: row.sequence,
          matchRank: Math.min(rankOf(row.expression), row.reading ? rankOf(row.reading) : Number.MAX_SAFE_INTEGER)
        });
      }
      if (entries.length === 0) continue;
      // 含汉字查询优先精确词形：本词典存在 expression 与某个含汉字候选
      // （词形或原型）完全一致的词条时，仅保留这些词条，滤掉仅读音命中的
      // 同音词（如点击「純情」时不再罗列 殉情/準縄）。无精确命中（回退显示
      // 同音词）或查询为纯假名时保持原有行为。
      const kanjiCandidates = terms.filter(containsKanji);
      if (kanjiCandidates.length > 0) {
        const exactExpressions = new Set(kanjiCandidates);
        if (entries.some((entry) => exactExpressions.has(entry.expression))) {
          entries = entries.filter((entry) => exactExpressions.has(entry.expression));
        }
      }
      // 候选优先级排序：expression 命中早于 reading 命中（词形一致 > 同音），
      // 同级保持 score DESC / id ASC（SQL 原始顺序，stable sort）。
      const rank = (entry: DictionaryEntry): number => entry.matchRank ?? Number.MAX_SAFE_INTEGER;
      entries.sort((a, b) => rank(a) - rank(b) || b.score - a.score || a.id - b.id);
      results.push({ dictionaryId: dict.id, dictionaryTitle: dict.title, priority: dict.priority, entries });
    }
    return results;
  }

  getTermMeta(dictionaryId: string, expressions: string[]): DictionaryTermMeta[] {
    if (expressions.length === 0) return [];
    const placeholders = expressions.map(() => '?').join(', ');
    const rows = this.db
      .prepare(
        `SELECT id, dictionary_id, expression, mode, data FROM dictionary_term_meta
         WHERE dictionary_id = ? AND expression IN (${placeholders})`
      )
      .all(dictionaryId, ...expressions) as Array<{
      id: number;
      dictionary_id: string;
      expression: string;
      mode: string;
      data: string;
    }>;
    return rows.map((row) => ({
      id: row.id,
      dictionaryId: row.dictionary_id,
      expression: row.expression,
      mode: row.mode,
      data: JSON.parse(row.data)
    }));
  }

  getTags(dictionaryId: string): DictionaryTag[] {
    const rows = this.db
      .prepare(
        'SELECT dictionary_id, name, category, sort_order, notes, score FROM dictionary_tags WHERE dictionary_id = ?'
      )
      .all(dictionaryId) as Array<{
      dictionary_id: string;
      name: string;
      category: string;
      sort_order: number;
      notes: string;
      score: number;
    }>;
    return rows.map((row) => ({
      dictionaryId: row.dictionary_id,
      name: row.name,
      category: row.category,
      sortOrder: row.sort_order,
      notes: row.notes,
      score: row.score
    }));
  }
}
