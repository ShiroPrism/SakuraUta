/**
 * Format-neutral dictionary domain model.
 *
 * Yomitan is only one possible *source format* that gets imported into this
 * shape. Nothing in this file (or in the SQLite schema built on top of it)
 * may depend on Yomitan-specific concepts — those live under `src/yomitan/`.
 */

/** A single dictionary imported into the local store (metadata row). */
export interface DictionaryInfo {
  id: string;
  title: string;
  /** Free-form source format identifier, e.g. "yomitan". Used for provenance only. */
  sourceFormat: string;
  revision: string | null;
  sourceLanguage: string | null;
  targetLanguage: string | null;
  /** Higher priority sorts first when merging lookup results across dictionaries. */
  priority: number;
  enabled: boolean;
  entryCount: number;
  /** Raw CSS text bundled with the dictionary (if any), rendered only inside a sandbox. */
  hasStyles: boolean;
  importedAt: string;
}

/**
 * A single node of "structured content" glossary markup. This mirrors the
 * shape Yomitan uses (a restricted HTML-like tree: tag name + attributes +
 * children), but is treated here as a generic, format-neutral rich-content
 * tree so other dictionary formats could populate the same shape.
 */
export type StructuredContentNode =
  | string
  | {
      tag: string;
      attributes?: Record<string, string | number | boolean | undefined>;
      /** Semantic style class Yomitan derived from `data.class`, kept for renderer allowlisting. */
      styleClass?: string;
      content?: StructuredContentNode | StructuredContentNode[];
    };

/** One glossary entry: either plain text or a structured-content tree. */
export type GlossaryEntry =
  | { type: 'text'; text: string }
  | { type: 'structured-content'; content: StructuredContentNode }
  | { type: 'image'; path: string; description?: string }
  | { type: 'unknown'; raw: unknown };

/** One dictionary entry (a "term bank" row, in Yomitan parlance). */
export interface DictionaryEntry {
  id: number;
  dictionaryId: string;
  /** The headword / surface form, e.g. 食べる. */
  expression: string;
  /** Reading / pronunciation, e.g. たべる. May be empty for non-reading scripts. */
  reading: string;
  definitionTags: string[];
  termTags: string[];
  rules: string[];
  score: number;
  glossary: GlossaryEntry[];
  /** Original ordering/grouping key from the source dictionary, if any. */
  sequence: number | null;
  /**
   * Query-time match rank: the index of the earliest lookup candidate this
   * entry matched (expression match preferred over reading). Lower is a
   * better match. Populated by `lookup()`, never persisted.
   */
  matchRank?: number;
}

/** Frequency/pitch-accent/other per-term metadata ("term_meta_bank" rows). */
export interface DictionaryTermMeta {
  id: number;
  dictionaryId: string;
  expression: string;
  mode: string;
  data: unknown;
}

/** A tag definition ("tag_bank" rows) used to decorate entries/termTags. */
export interface DictionaryTag {
  dictionaryId: string;
  name: string;
  category: string;
  sortOrder: number;
  notes: string;
  score: number;
}

/** Result of looking up a token against all enabled dictionaries. */
export interface DictionaryLookupResult {
  dictionaryId: string;
  dictionaryTitle: string;
  priority: number;
  entries: DictionaryEntry[];
}

export interface DictionaryImportSummary {
  dictionaryId: string;
  title: string;
  entryCount: number;
  termMetaCount: number;
  tagCount: number;
  hasStyles: boolean;
}

/** Thrown when a zip/import fails validation; callers can rely on full rollback. */
export class DictionaryImportError extends Error {
  constructor(
    message: string,
    readonly cause?: unknown
  ) {
    super(message);
    this.name = 'DictionaryImportError';
  }
}
