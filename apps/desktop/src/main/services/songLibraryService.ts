import Database from 'better-sqlite3';

import {
  buildFuriganaHtml,
  toRomajiFromKana,
  formatKanaAsSpacedRomaji,
  restoreLatinSpacingFromRawText,
  toHiragana,
  type DisplayToken
} from '@okashi/jp-nlp';

import { readLyricsMetadataFile, resolveAudioPath } from './fileResolver.js';
import { getAnalyzer, getCurrentDbPath, getCurrentJmdictDbPath } from './searchRuntime.js';

export async function buildFuriganaHtmlWithFallback(rawText: string, tokens: DisplayToken[]): Promise<string> {
  // DB tokens are authoritative. Lines lacking readings (rare: punctuation/symbols)
  // simply show no furigana — see ADR-003.
  return buildFuriganaHtml(rawText, tokens);
}

export async function buildRomajiTextWithFallback(
  rawText: string,
  tokens: DisplayToken[]
): Promise<string | undefined> {
  const normalized = rawText.trim();
  if (!normalized) {
    return undefined;
  }

  // Build romaji from token readings. If tokens lack readings, fall back to
  // wanakana's whole-string conversion (no analyzer re-tokenize — see ADR-003).
  const readings = tokens
    .map((t) => (t.reading ? toHiragana(t.reading) : ''))
    .join('')
    .trim();
  if (readings) {
    const romaji = formatKanaAsSpacedRomaji(readings);
    if (romaji) {
      return restoreLatinSpacingFromRawText(romaji, rawText);
    }
  }

  // Last resort: wanakana on the raw text (covers pure-kana lines).
  const romaji = toRomajiFromKana(normalized);
  if (romaji) {
    return restoreLatinSpacingFromRawText(romaji, rawText);
  }

  return undefined;
}

export async function handleSongLines(
  songId: string
): Promise<Array<{ time: number; rawText: string; rubyText?: string; romajiText?: string }>> {
  const currentDbPath = getCurrentDbPath();
  const analyzer = getAnalyzer();
  if (!currentDbPath || !songId.trim()) {
    return [];
  }

  let db: Database.Database | undefined;
  try {
    db = new Database(currentDbPath, { readonly: true });
    const rows = db
      .prepare(
        `
          SELECT id, timestamp AS time, original_text AS raw_text
          FROM song_lyrics
          WHERE song_id = ?
          ORDER BY timestamp ASC
        `
      )
      .all(songId) as Array<{ id: number; time: number; raw_text: string }>;

    if (rows.length === 0) {
      return [];
    }

    // Bulk-fetch all tokens for these lyric lines in one query, then group by lyric_id.
    // This is ~100ms regardless of song length vs seconds with per-line analyzer calls.
    const lyricIds = rows.map((r) => r.id);
    const placeholders = lyricIds.map(() => '?').join(', ');
    const allTokenRows = db
      .prepare(
        `
          SELECT lyric_id, token_index, surface, base_form, reading, pos
          FROM lyric_tokens
          WHERE lyric_id IN (${placeholders})
            AND (pos IS NULL OR pos != 'unknown')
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

    const tokensByLyricId = new Map<number, DisplayToken[]>();
    for (const t of allTokenRows) {
      const list = tokensByLyricId.get(t.lyric_id) ?? [];
      list.push({
        surface: t.surface,
        reading: t.reading ?? undefined
      });
      tokensByLyricId.set(t.lyric_id, list);
    }

    // Build lines in parallel. If DB has no tokens for a line, fall back to the analyzer for that line only.
    const lines = await Promise.all(
      rows.map(async (row) => {
        let lineTokens = tokensByLyricId.get(row.id) ?? [];
        if (lineTokens.length === 0 && analyzer) {
          // DB has no tokens for this line — run the analyzer as one-off fallback
          try {
            const analyzedTokens = await analyzer.analyze(row.raw_text);
            lineTokens = analyzedTokens.map((t) => ({
              surface: t.surface,
              reading: t.reading
            }));
          } catch {
            // keep empty
          }
        }
        const [rubyText, romajiText] = await Promise.all([
          buildFuriganaHtmlWithFallback(row.raw_text, lineTokens),
          buildRomajiTextWithFallback(row.raw_text, lineTokens)
        ]);
        return {
          time: Number(row.time),
          rawText: row.raw_text,
          rubyText,
          romajiText
        };
      })
    );

    return lines;
  } finally {
    db?.close();
  }
}

interface SongListItem {
  songId: string;
  audioPath: string;
  fileSize: number;
  modifiedAt: number;
  duration: number;
  title: string;
  artist: string;
  album: string;
  hasCover: boolean;
}

export async function handleAllSongs(): Promise<SongListItem[]> {
  const currentDbPath = getCurrentDbPath();
  if (!currentDbPath) {
    return [];
  }

  let db: Database.Database | undefined;
  try {
    db = new Database(currentDbPath);
    ensureSongMetadataColumns(db);
    const columns = new Set(
      (db.prepare('PRAGMA table_info(song_state)').all() as Array<{ name: string }>).map((c) => c.name)
    );
    const rows = db
      .prepare(
        `
          SELECT
            song_id,
            audio_path,
            ${columns.has('file_size_bytes') ? 'file_size_bytes' : '0'} AS file_size_bytes,
            ${columns.has('modified_at_ms') ? 'modified_at_ms' : '0'} AS modified_at_ms,
            ${columns.has('duration_sec') ? 'duration_sec' : '0'} AS duration_sec,
            meta_title,
            meta_artist,
            meta_album,
            meta_has_cover
          FROM song_state
          ORDER BY song_id ASC
        `
      )
      .all() as SongStateRow[];

    const missingMetadataRows = rows.filter((row) => row.meta_title == null);
    let nextMissingIndex = 0;
    const cacheMetadata = db.prepare(
      'UPDATE song_state SET meta_title = ?, meta_artist = ?, meta_album = ?, meta_has_cover = ? WHERE song_id = ?'
    );
    const workerCount = Math.min(4, missingMetadataRows.length);

    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (nextMissingIndex < missingMetadataRows.length) {
          const row = missingMetadataRows[nextMissingIndex++];
          const metadata = await readSongMetadata(row.song_id, row.audio_path);
          cacheMetadata.run(metadata.title, metadata.artist, metadata.album, metadata.hasCover ? 1 : 0, row.song_id);
          row.meta_title = metadata.title;
          row.meta_artist = metadata.artist;
          row.meta_album = metadata.album;
          row.meta_has_cover = metadata.hasCover ? 1 : 0;
        }
      })
    );

    return rows.map((row) => {
      const fallback = parseSongIdFallback(row.song_id);
      return {
        songId: row.song_id,
        audioPath: row.audio_path,
        fileSize: Number(row.file_size_bytes ?? 0),
        modifiedAt: Number(row.modified_at_ms ?? 0),
        duration: Number(row.duration_sec ?? 0),
        title: row.meta_title || fallback.title,
        artist: row.meta_artist || fallback.artist,
        album: row.meta_album || '',
        hasCover: Boolean(row.meta_has_cover)
      };
    });
  } finally {
    db?.close();
  }
}

interface SongMetadata {
  songId: string;
  title: string;
  artist: string;
  album: string;
  hasCover: boolean;
}

interface SongStateRow {
  song_id: string;
  audio_path: string;
  file_size_bytes?: number;
  modified_at_ms?: number;
  duration_sec?: number;
  meta_title?: string | null;
  meta_artist?: string | null;
  meta_album?: string | null;
  meta_has_cover?: number | null;
}

function parseSongIdFallback(songId: string): Pick<SongMetadata, 'title' | 'artist'> {
  const parts = songId.split(' - ');
  return {
    artist: parts[0] || 'Unknown Artist',
    title: parts.slice(1).join(' - ') || songId
  };
}

function ensureSongMetadataColumns(db: Database.Database): void {
  const columnNames = new Set(
    (db.prepare('PRAGMA table_info(song_state)').all() as Array<{ name: string }>).map((column) => column.name)
  );
  if (!columnNames.has('meta_title')) {
    db.exec('ALTER TABLE song_state ADD COLUMN meta_title TEXT');
  }
  if (!columnNames.has('meta_artist')) {
    db.exec('ALTER TABLE song_state ADD COLUMN meta_artist TEXT');
  }
  if (!columnNames.has('meta_album')) {
    db.exec('ALTER TABLE song_state ADD COLUMN meta_album TEXT');
  }
  if (!columnNames.has('meta_has_cover')) {
    db.exec('ALTER TABLE song_state ADD COLUMN meta_has_cover INTEGER DEFAULT 0');
  }
}

async function readSongMetadata(songId: string, audioPath: string): Promise<SongMetadata> {
  const fallback = parseSongIdFallback(songId);
  try {
    const { parseFile } = await import('music-metadata');
    const metadata = await parseFile(audioPath);
    return {
      songId,
      title: metadata.common.title || fallback.title,
      artist: metadata.common.artist || fallback.artist,
      album: metadata.common.album || '',
      hasCover: (metadata.common.picture?.length ?? 0) > 0
    };
  } catch {
    return { songId, ...fallback, album: '', hasCover: false };
  }
}

export async function handleSongMetadata(songId: string): Promise<SongMetadata | null> {
  const currentDbPath = getCurrentDbPath();
  if (!currentDbPath || !songId.trim()) {
    return null;
  }

  const audioPath = await resolveAudioPath(currentDbPath, songId);
  if (!audioPath) {
    return null;
  }

  const fallback = parseSongIdFallback(songId);

  // Fast path: check if metadata is cached in song_state.
  let db: Database.Database | undefined;
  try {
    db = new Database(currentDbPath);
    ensureSongMetadataColumns(db);

    const row = db
      .prepare('SELECT meta_title, meta_artist, meta_album, meta_has_cover FROM song_state WHERE song_id = ?')
      .get(songId) as
      { meta_title?: string; meta_artist?: string; meta_album?: string; meta_has_cover?: number } | undefined;

    if (row && row.meta_title != null) {
      // Cache hit — no parseFile needed.
      return {
        songId,
        title: row.meta_title || fallback.title,
        artist: row.meta_artist || fallback.artist,
        album: row.meta_album || '',
        hasCover: Boolean(row.meta_has_cover)
      };
    }

    // Cache miss — parse the audio file once and write back.
    const metadata = await readSongMetadata(songId, audioPath);
    db.prepare(
      'UPDATE song_state SET meta_title = ?, meta_artist = ?, meta_album = ?, meta_has_cover = ? WHERE song_id = ?'
    ).run(metadata.title, metadata.artist, metadata.album, metadata.hasCover ? 1 : 0, songId);

    return metadata;
  } catch {
    return {
      songId,
      title: fallback.title,
      artist: fallback.artist,
      album: '',
      hasCover: false
    };
  } finally {
    db?.close();
  }
}

export async function handleLyricsMetadata(songId: string) {
  const currentDbPath = getCurrentDbPath();
  if (!currentDbPath || !songId.trim()) {
    return null;
  }

  return readLyricsMetadataFile(currentDbPath, songId);
}

const KANA_CHAR_PATTERN = /[\u3040-\u30ff]/;
export const containsKanaChars = (text: string) => KANA_CHAR_PATTERN.test(text);

interface LineTokensResult {
  songId: string;
  time: number;
  rawText: string;
  rubyText?: string;
  romajiText?: string;
  translationText?: string;
  tokens: Array<{
    surface: string;
    base: string;
    reading?: string;
    pos?: string;
    romaji?: string;
    glosses?: string[];
  }>;
}

export async function handleLineTokens(songId: string, time: number): Promise<LineTokensResult | null> {
  const currentDbPath = getCurrentDbPath();
  if (!currentDbPath || !songId.trim()) {
    return null;
  }

  let db: Database.Database | undefined;
  try {
    db = new Database(currentDbPath, { readonly: true });

    // Find the lyric line at the given time (with small tolerance)
    const tolerance = 0.05;
    const rows = db
      .prepare(
        `
          SELECT id, timestamp AS time, original_text AS raw_text
          FROM song_lyrics
          WHERE song_id = ? AND ABS(timestamp - ?) < ?
          ORDER BY ABS(timestamp - ?) ASC
          LIMIT 2
        `
      )
      .all(songId, time, tolerance, time) as Array<{ id: number; time: number; raw_text: string }>;

    if (rows.length === 0) {
      return null;
    }

    // Determine primary line (Japanese) and translation
    const japaneseRow = rows.find((r) => containsKanaChars(r.raw_text)) ?? rows[0];
    const translationRow = rows.find((r) => r !== japaneseRow && !containsKanaChars(r.raw_text));

    // Get tokens for the Japanese line from lyric_tokens table.
    // Filter out fallback residue (pos="unknown") so we don't show substring garbage
    // generated by tokenizeFallback. Single-character tokens (particles like で/を/が/は/も)
    // are kept — they are legitimate tokens, not noise.
    const tokenRows = db
      .prepare(
        `
          SELECT token_index, surface, base_form, reading, pos
          FROM lyric_tokens
          WHERE lyric_id = ?
            AND (pos IS NULL OR pos != 'unknown')
          ORDER BY token_index ASC
        `
      )
      .all(japaneseRow.id) as Array<{
      token_index: number;
      surface: string;
      base_form: string;
      reading: string | null;
      pos: string | null;
    }>;

    // Lookup glosses for all tokens from JMDict
    const baseFormSet = new Set(tokenRows.map((t) => t.base_form).filter((b) => b));
    const glossMap = await lookupGlossesForTokens([...baseFormSet]);

    // Build tokens array with romaji
    const tokens = await Promise.all(
      tokenRows.map(async (row) => {
        const reading = row.reading ?? undefined;
        let romaji: string | undefined;
        if (reading) {
          romaji = toRomajiFromKana(reading);
        }
        return {
          surface: row.surface,
          base: row.base_form,
          reading,
          pos: row.pos ?? undefined,
          romaji,
          glosses: glossMap.get(row.base_form)
        };
      })
    );

    // Build ruby and romaji text for display
    const displayTokens = tokenRows.map((t) => ({
      surface: t.surface,
      reading: t.reading ?? undefined
    }));
    const rubyText = await buildFuriganaHtmlWithFallback(japaneseRow.raw_text, displayTokens);
    const romajiText = await buildRomajiTextWithFallback(japaneseRow.raw_text, displayTokens);

    return {
      songId,
      time: Number(japaneseRow.time),
      rawText: japaneseRow.raw_text,
      rubyText,
      romajiText,
      translationText: translationRow?.raw_text,
      tokens
    };
  } finally {
    db?.close();
  }
}

function splitDictionaryVariants(value: string | null | undefined): string[] {
  return (value ?? '')
    .split('|')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function rowMatchesDictionaryTerm(
  row: Record<string, string | null | undefined>,
  term: string,
  termColumns: string[]
): boolean {
  return termColumns.some((column) => splitDictionaryVariants(row[column]).includes(term));
}

async function lookupGlossesForTokens(terms: string[]): Promise<Map<string, string[]>> {
  const currentJmdictDbPath = getCurrentJmdictDbPath();
  const result = new Map<string, string[]>();
  if (terms.length === 0 || !currentJmdictDbPath) {
    return result;
  }

  let jmdictDb: Database.Database | undefined;
  try {
    jmdictDb = new Database(currentJmdictDbPath, { readonly: true });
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
    const hasJapanese = columns.some((col) => col.name === 'japanese');
    const hasKanji = columns.some((col) => col.name === 'kanji');
    const hasKana = columns.some((col) => col.name === 'kana');
    const hasEnglish = columns.some((col) => col.name === 'english');
    const hasGloss = columns.some((col) => col.name === 'gloss');

    const termColumns = [hasJapanese ? 'japanese' : null, hasKanji ? 'kanji' : null, hasKana ? 'kana' : null].filter(
      (col): col is string => Boolean(col)
    );

    const glossColumn = hasGloss ? 'gloss' : hasEnglish ? 'english' : null;
    if (termColumns.length === 0 || !glossColumn) {
      return result;
    }

    const equalWhere = termColumns.map((col) => `${col} = ?`).join(' OR ');
    const statement = jmdictDb.prepare(
      `
        SELECT ${termColumns.join(', ')}, ${glossColumn} AS gloss
        FROM ${tableName}
        WHERE ${equalWhere}
        LIMIT 8
      `
    );

    for (const term of terms) {
      // Skip single-character lookups — they almost always produce noisy false hits
      // (e.g. "り" matching 利, 里, 理, …) and are not informative in context.
      if (term.length < 2) {
        continue;
      }

      const rows = statement.all(...termColumns.map(() => term)) as Array<
        Record<string, string | null | undefined> & { gloss?: string | null }
      >;
      const glosses = [
        ...new Set(
          rows
            .filter((row) => rowMatchesDictionaryTerm(row, term, termColumns))
            .map((row) => (row.gloss ?? '').trim())
            .filter((value) => value.length > 0)
        )
      ];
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

interface WordDetailEntry {
  kanji: string[];
  kana: string[];
  pos?: string[];
  glosses: string[];
}

interface WordDetailResult {
  term: string;
  entries: WordDetailEntry[];
}

export async function handleWordDetail(term: string): Promise<WordDetailResult> {
  const currentJmdictDbPath = getCurrentJmdictDbPath();
  const normalized = term.trim();
  if (!normalized || !currentJmdictDbPath) {
    return { term: normalized, entries: [] };
  }

  let jmdictDb: Database.Database | undefined;
  try {
    jmdictDb = new Database(currentJmdictDbPath, { readonly: true });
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
      return { term: normalized, entries: [] };
    }

    const columns = jmdictDb.prepare(`PRAGMA table_info(${tableName});`).all() as Array<{ name: string }>;
    const hasJapanese = columns.some((col) => col.name === 'japanese');
    const hasKanji = columns.some((col) => col.name === 'kanji');
    const hasKana = columns.some((col) => col.name === 'kana');
    const hasEnglish = columns.some((col) => col.name === 'english');
    const hasGloss = columns.some((col) => col.name === 'gloss');
    const hasPos = columns.some((col) => col.name === 'pos');

    const termColumns = [hasJapanese ? 'japanese' : null, hasKanji ? 'kanji' : null, hasKana ? 'kana' : null].filter(
      (col): col is string => Boolean(col)
    );

    const glossColumn = hasGloss ? 'gloss' : hasEnglish ? 'english' : null;
    if (termColumns.length === 0 || !glossColumn) {
      return { term: normalized, entries: [] };
    }

    // Build select columns
    const selectCols = [
      hasKanji ? 'kanji' : null,
      hasKana ? 'kana' : null,
      hasJapanese ? 'japanese' : null,
      glossColumn ? `${glossColumn} AS gloss` : null,
      hasPos ? 'pos' : null
    ]
      .filter((c): c is string => Boolean(c))
      .join(', ');

    const likeWhere = termColumns.map((col) => `${col} LIKE '%' || ? || '%'`).join(' OR ');
    const statement = jmdictDb.prepare(
      `
        SELECT ${selectCols}
        FROM ${tableName}
        WHERE ${likeWhere}
        LIMIT 50
      `
    );

    const rows = statement.all(...termColumns.map(() => normalized)) as Array<{
      kanji?: string | null;
      kana?: string | null;
      japanese?: string | null;
      gloss?: string | null;
      pos?: string | null;
    }>;

    // Group by unique kanji+kana combination
    const entryMap = new Map<string, WordDetailEntry>();
    for (const row of rows.filter((candidate) => rowMatchesDictionaryTerm(candidate, normalized, termColumns))) {
      const kanjiVal = row.kanji ?? row.japanese ?? '';
      const kanaVal = row.kana ?? '';
      const key = `${kanjiVal}|${kanaVal}`;

      let entry = entryMap.get(key);
      if (!entry) {
        entry = {
          kanji: kanjiVal ? [kanjiVal] : [],
          kana: kanaVal ? [kanaVal] : [],
          glosses: []
        };
        entryMap.set(key, entry);
      }

      if (row.gloss) {
        const glossVal = row.gloss.trim();
        if (glossVal && !entry.glosses.includes(glossVal)) {
          entry.glosses.push(glossVal);
        }
      }

      if (row.pos && hasPos) {
        if (!entry.pos) {
          entry.pos = [];
        }
        const posVal = row.pos.trim();
        if (posVal && !entry.pos.includes(posVal)) {
          entry.pos.push(posVal);
        }
      }
    }

    return {
      term: normalized,
      entries: [...entryMap.values()]
    };
  } catch {
    return { term: normalized, entries: [] };
  } finally {
    jmdictDb?.close();
  }
}
