import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import Database from "better-sqlite3";
import type { JpNlpAnalyzer } from "@okashi/jp-nlp";
import { SudachiJpNlpAnalyzer } from "@okashi/jp-nlp";
import { parseLrcWithStats } from "@okashi/lyric-parser";

export interface IndexRecord {
  songId: string;
  lineIndex: number;
  time: number;
  base: string;
  surface: string;
  rawText: string;
  tokenIndex?: number;
  reading?: string;
  pos?: string;
}

export interface SongFile {
  songId: string;
  lrcPath: string;
  audioPath: string;
}

interface SongState extends SongFile {
  lrcMtimeMs: number;
  audioMtimeMs: number;
  fileSizeBytes: number;
  modifiedAtMs: number;
  durationSec: number;
}

export interface IndexRunSummary {
  scannedSongs: number;
  indexedSongs: number;
  skippedSongs: number;
  removedSongs: number;
  failedSongs: number;
}

const AUDIO_EXTENSIONS = new Set([".mp3", ".flac", ".wav", ".m4a", ".ogg", ".aac", ".opus"]);

function normalizePathKey(filePath: string): string {
  return path.normalize(filePath).normalize("NFC").toLowerCase();
}

async function walkFiles(dirPath: string): Promise<string[]> {
  const entries = await readdir(dirPath, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walkFiles(fullPath)));
      continue;
    }
    if (entry.isFile()) {
      files.push(fullPath);
    }
  }

  return files;
}

function normalizeSongId(rootDir: string, lrcPath: string): string {
  const rel = path.relative(rootDir, lrcPath);
  const ext = path.extname(rel);
  return rel.slice(0, -ext.length).split(path.sep).join("/");
}

function buildPairKey(rootDir: string, filePath: string, ext: string, useRelativeKey: boolean): string {
  const withoutExt = filePath.slice(0, -ext.length);
  if (!useRelativeKey) {
    return normalizePathKey(withoutExt);
  }

  const rel = path.relative(rootDir, withoutExt);
  return normalizePathKey(rel);
}

export async function scanSongFiles(
  rootDirOrOptions: string | { audioDir: string; lyricsDir: string }
): Promise<SongFile[]> {
  const audioDir = typeof rootDirOrOptions === "string" ? rootDirOrOptions : rootDirOrOptions.audioDir;
  const lyricsDir = typeof rootDirOrOptions === "string" ? rootDirOrOptions : rootDirOrOptions.lyricsDir;
  const useRelativeKey = normalizePathKey(audioDir) !== normalizePathKey(lyricsDir);

  const [audioFiles, lyricFiles] = await Promise.all([walkFiles(audioDir), walkFiles(lyricsDir)]);
  const audioByBasePath = new Map<string, string>();

  for (const filePath of audioFiles) {
    const ext = path.extname(filePath).toLowerCase();
    if (!AUDIO_EXTENSIONS.has(ext)) {
      continue;
    }

    const baseKey = buildPairKey(audioDir, filePath, ext, useRelativeKey);
    if (!audioByBasePath.has(baseKey)) {
      audioByBasePath.set(baseKey, filePath);
    }
  }

  const songs: SongFile[] = [];
  for (const filePath of lyricFiles) {
    const ext = path.extname(filePath).toLowerCase();
    if (ext !== ".lrc") {
      continue;
    }

    const audioPath = audioByBasePath.get(buildPairKey(lyricsDir, filePath, ext, useRelativeKey));

    if (!audioPath) {
      continue;
    }

    songs.push({
      songId: normalizeSongId(lyricsDir, filePath),
      lrcPath: filePath,
      audioPath
    });
  }

  songs.sort((left, right) => left.songId.localeCompare(right.songId));
  return songs;
}

export interface Indexer {
  rebuild(): Promise<void>;
  index(): Promise<IndexRunSummary>;
  upsert(records: IndexRecord[]): Promise<void>;
  backfillDurations(options?: {
    onProgress?: (filled: number, total: number, currentSongId?: string) => void;
    concurrency?: number;
    chunkSize?: number;
  }): Promise<{ filled: number; failed: number; total: number }>;
}

export interface SqliteIndexerOptions {
  dbPath: string;
  libraryDir?: string;
  audioDir?: string;
  lyricsDir?: string;
  analyzer?: JpNlpAnalyzer;
  scanConcurrency?: number;
  commitEverySongs?: number;
  onRebuildProgress?: (progress: {
    totalSongs: number;
    processedSongs: number;
    failedSongs: number;
    currentSongId?: string;
    message?: string;
    completed: boolean;
  }) => void;
}

async function mapWithConcurrency<TInput, TOutput>(
  items: TInput[],
  concurrency: number,
  mapper: (item: TInput, index: number) => Promise<TOutput>
): Promise<TOutput[]> {
  const safeConcurrency = Math.max(1, Math.floor(concurrency));
  const results: TOutput[] = new Array(items.length);
  let cursor = 0;

  const workers = Array.from({ length: Math.min(safeConcurrency, items.length) }, async () => {
    while (true) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) {
        return;
      }

      results[index] = await mapper(items[index], index);
    }
  });

  await Promise.all(workers);
  return results;
}

export class SqliteIndexer implements Indexer {
  private readonly dbPath: string;
  private readonly audioDir: string;
  private readonly lyricsDir: string;
  private readonly analyzer: JpNlpAnalyzer;
  private readonly scanConcurrency: number;
  private readonly commitEverySongs: number;
  private readonly onRebuildProgress?: SqliteIndexerOptions['onRebuildProgress'];

  constructor(options: SqliteIndexerOptions) {
    this.dbPath = options.dbPath;
    const fallbackLibraryDir = options.libraryDir ?? options.audioDir ?? options.lyricsDir;
    if (!fallbackLibraryDir) {
      throw new Error("SqliteIndexer requires libraryDir or audioDir/lyricsDir");
    }

    this.audioDir = options.audioDir ?? fallbackLibraryDir;
    this.lyricsDir = options.lyricsDir ?? this.audioDir;
    this.analyzer = options.analyzer ?? new SudachiJpNlpAnalyzer();
    this.scanConcurrency = Math.max(1, options.scanConcurrency ?? 4);
    this.commitEverySongs = Math.max(1, options.commitEverySongs ?? 100);
    this.onRebuildProgress = options.onRebuildProgress;
  }

  async rebuild(): Promise<void> {
    const songs = await this.getSongStates();
    const totalSongs = songs.length;
    let processedSongs = 0;
    let failedSongs = 0;

    this.onRebuildProgress?.({
      totalSongs,
      processedSongs,
      failedSongs,
      completed: false,
      message: '开始重建索引'
    });

    const db = new Database(this.dbPath);
    let rebuildCompleted = false;

    try {
      this.ensureSchema(db);
      this.applyPerformancePragmas(db);

      db.exec("DELETE FROM lyric_tokens;");
      db.exec("DELETE FROM song_lyrics;");
      db.exec("DELETE FROM song_state;");

      for (let i = 0; i < songs.length; i += this.commitEverySongs) {
        const batch = songs.slice(i, i + this.commitEverySongs);
        const preparedBatch = await mapWithConcurrency(batch, this.scanConcurrency, (song) =>
          this.prepareSongIndexData(song)
        );

        db.exec("BEGIN TRANSACTION;");
        try {
          for (const prepared of preparedBatch) {
            if (!prepared.ok) {
              console.warn(`Index failed (${prepared.song.songId}): ${prepared.errorMessage}`);
              processedSongs += 1;
              failedSongs += 1;
              this.onRebuildProgress?.({
                totalSongs,
                processedSongs,
                failedSongs,
                currentSongId: prepared.song.songId,
                completed: false,
                message: `索引失败：${prepared.song.songId}`
              });
              continue;
            }

            if (prepared.invalidLineCount > 0 || prepared.duplicateTimestampLineCount > 0) {
              const warningParts: string[] = [];
              if (prepared.invalidLineCount > 0) {
                warningParts.push(`${prepared.invalidLineCount} invalid lines`);
              }
              if (prepared.duplicateTimestampLineCount > 0) {
                warningParts.push(`${prepared.duplicateTimestampLineCount} duplicate timestamp lines`);
              }
              console.warn(
                `LRC warning (${prepared.song.songId}): ignored ${warningParts.join(", ")}`
              );
            }

            this.upsertWithDb(db, prepared.records);
            this.upsertSongState(db, prepared.song);
            processedSongs += 1;
            this.onRebuildProgress?.({
              totalSongs,
              processedSongs,
              failedSongs,
              currentSongId: prepared.song.songId,
              completed: false,
              message: `已处理：${prepared.song.songId}`
            });
          }
          db.exec("COMMIT;");
        } catch (error) {
          db.exec("ROLLBACK;");
          throw error;
        }
      }

      rebuildCompleted = true;

    } finally {
      this.onRebuildProgress?.({
        totalSongs,
        processedSongs,
        failedSongs,
        completed: rebuildCompleted,
        message: rebuildCompleted ? '重建完成' : '重建中断'
      });
      db.close();
    }
  }

  async index(): Promise<IndexRunSummary> {
    const songs = await this.getSongStates();
    const currentState = new Map<string, SongState>();
    for (const song of songs) {
      currentState.set(song.songId, song);
    }

    const db = new Database(this.dbPath);
    try {
      this.ensureSchema(db);
      this.applyPerformancePragmas(db);

      const previousState = this.readSongStates(db);
      const removedSongIds = [...previousState.keys()].filter((songId) => !currentState.has(songId));

      const changedSongs: SongState[] = [];
      for (const song of songs) {
        const prev = previousState.get(song.songId);
        const isChanged =
          !prev ||
          prev.lrcMtimeMs !== song.lrcMtimeMs ||
          prev.audioMtimeMs !== song.audioMtimeMs ||
          prev.lrcPath !== song.lrcPath ||
          prev.audioPath !== song.audioPath;

        if (isChanged) {
          changedSongs.push(song);
        }
      }

      let indexedSongs = 0;
      let failedSongs = 0;

      const deleteSongLyrics = db.prepare("DELETE FROM song_lyrics WHERE song_id = ?;");
      const deleteLyricTokens = db.prepare(`
        DELETE FROM lyric_tokens
        WHERE lyric_id IN (
          SELECT id FROM song_lyrics WHERE song_id = ?
        );
      `);
      const deleteSongState = db.prepare("DELETE FROM song_state WHERE song_id = ?;");

      if (removedSongIds.length > 0) {
        db.exec("BEGIN TRANSACTION;");
        try {
          for (const songId of removedSongIds) {
            deleteLyricTokens.run(songId);
            deleteSongLyrics.run(songId);
            deleteSongState.run(songId);
          }
          db.exec("COMMIT;");
        } catch (error) {
          db.exec("ROLLBACK;");
          throw error;
        }
      }

      for (let i = 0; i < changedSongs.length; i += this.commitEverySongs) {
        const batch = changedSongs.slice(i, i + this.commitEverySongs);
        const preparedBatch = await mapWithConcurrency(batch, this.scanConcurrency, (song) =>
          this.prepareSongIndexData(song)
        );

        db.exec("BEGIN TRANSACTION;");
        try {
          for (const prepared of preparedBatch) {
            deleteLyricTokens.run(prepared.song.songId);
            deleteSongLyrics.run(prepared.song.songId);
            if (!prepared.ok) {
              console.warn(`Index failed (${prepared.song.songId}): ${prepared.errorMessage}`);
              failedSongs += 1;
              continue;
            }

            if (prepared.invalidLineCount > 0 || prepared.duplicateTimestampLineCount > 0) {
              const warningParts: string[] = [];
              if (prepared.invalidLineCount > 0) {
                warningParts.push(`${prepared.invalidLineCount} invalid lines`);
              }
              if (prepared.duplicateTimestampLineCount > 0) {
                warningParts.push(`${prepared.duplicateTimestampLineCount} duplicate timestamp lines`);
              }
              console.warn(
                `LRC warning (${prepared.song.songId}): ignored ${warningParts.join(", ")}`
              );
            }

            this.upsertWithDb(db, prepared.records);
            this.upsertSongState(db, prepared.song);
            indexedSongs += 1;
          }
          db.exec("COMMIT;");
        } catch (error) {
          db.exec("ROLLBACK;");
          throw error;
        }
      }

      return {
        scannedSongs: songs.length,
        indexedSongs,
        skippedSongs: songs.length - changedSongs.length,
        removedSongs: removedSongIds.length,
        failedSongs
      };
    } finally {
      db.close();
    }
  }

  async upsert(records: IndexRecord[]): Promise<void> {
    if (records.length === 0) {
      return;
    }

    const db = new Database(this.dbPath);
    try {
      this.ensureSchema(db);
      this.applyPerformancePragmas(db);

      this.upsertWithDb(db, records);
    } finally {
      db.close();
    }
  }

  private async getSongStates(): Promise<SongState[]> {
    const songs = await scanSongFiles({
      audioDir: this.audioDir,
      lyricsDir: this.lyricsDir
    });
    return mapWithConcurrency(songs, this.scanConcurrency, async (song) => {
      const [lrcStat, audioStat] = await Promise.all([stat(song.lrcPath), stat(song.audioPath)]);
      return {
        ...song,
        lrcMtimeMs: Math.floor(lrcStat.mtimeMs),
        audioMtimeMs: Math.floor(audioStat.mtimeMs),
        fileSizeBytes: Math.max(0, Number(audioStat.size ?? 0)),
        modifiedAtMs: Math.floor(audioStat.mtimeMs),
        durationSec: 0
      };
    });
  }

  private async prepareSongIndexData(song: SongState): Promise<
    | {
        ok: true;
        song: SongState;
        records: IndexRecord[];
        invalidLineCount: number;
        duplicateTimestampLineCount: number;
      }
    | { ok: false; song: SongState; errorMessage: string }
  > {
    try {
      const content = await readFile(song.lrcPath, "utf8");
      const parsed = parseLrcWithStats(content, song.songId);
      const { records, duplicateTimestampLineCount } = await this.buildRecords(song.songId, parsed.lines);
      return {
        ok: true,
        song,
        records,
        invalidLineCount: parsed.invalidLineCount,
        duplicateTimestampLineCount
      };
    } catch (error) {
      return {
        ok: false,
        song,
        errorMessage: (error as Error).message
      };
    }
  }

  private async buildRecords(
    songId: string,
    lines: Array<{ time: number; rawText: string }>
  ): Promise<{ records: IndexRecord[]; duplicateTimestampLineCount: number }> {
    const texts = lines.map((line) => line.rawText);
    const tokenBatches = this.analyzer.analyzeBatch
      ? await this.analyzer.analyzeBatch(texts)
      : await Promise.all(texts.map((text) => this.analyzer.analyze(text)));

    let duplicateTimestampLineCount = 0;
    const searchableTimestamps = new Set<string>();
    const records: IndexRecord[] = [];
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      records.push({
        songId,
        lineIndex: index,
        time: line.time,
        base: "",
        surface: "",
        rawText: line.rawText
      });

      const timestampKey = line.time.toFixed(3);
      if (searchableTimestamps.has(timestampKey)) {
        duplicateTimestampLineCount += 1;
        continue;
      }

      searchableTimestamps.add(timestampKey);
      const tokens = tokenBatches[index] ?? [];
      for (let tokenIndex = 0; tokenIndex < tokens.length; tokenIndex += 1) {
        const token = tokens[tokenIndex];
        records.push({
          songId,
          lineIndex: index,
          time: line.time,
          tokenIndex,
          base: token.base,
          surface: token.surface,
          rawText: line.rawText,
          reading: token.reading,
          pos: token.pos
        });
      }
    }

    return {
      records,
      duplicateTimestampLineCount
    };
  }

  private upsertWithDb(db: Database.Database, records: IndexRecord[]): void {
    if (records.length === 0) {
      return;
    }

    const lineMap = new Map<string, IndexRecord[]>();
    for (const record of records) {
      const key = `${record.songId}|${record.lineIndex}|${record.time}|${record.rawText}`;
      const lines = lineMap.get(key) ?? [];
      lines.push(record);
      lineMap.set(key, lines);
    }

    const insertLine = db.prepare(`
      INSERT INTO song_lyrics (song_id, timestamp, original_text)
      VALUES (?, ?, ?)
    `);

    const insertToken = db.prepare(`
      INSERT INTO lyric_tokens (lyric_id, token_index, surface, reading, base_form, pos)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    for (const [key, tokenRecords] of lineMap) {
      const first = tokenRecords[0];
      const lineResult = insertLine.run(first.songId, first.time, first.rawText);
      const lyricId = Number(lineResult.lastInsertRowid);

      const sortedTokens = tokenRecords
        .filter((tokenRecord) =>
          typeof tokenRecord.tokenIndex === "number" && tokenRecord.base.trim().length > 0 && tokenRecord.surface.trim().length > 0
        )
        .sort(
        (left, right) => (left.tokenIndex ?? 0) - (right.tokenIndex ?? 0)
      );

      sortedTokens.forEach((tokenRecord, index) => {
        insertToken.run(
          lyricId,
          index,
          tokenRecord.surface,
          tokenRecord.reading ?? null,
          tokenRecord.base,
          tokenRecord.pos ?? null
        );
      });
    }
  }

  private readSongStates(db: Database.Database): Map<string, SongState> {
    const rows = db
      .prepare(
        `
          SELECT song_id, lrc_path, audio_path, lrc_mtime_ms, audio_mtime_ms, file_size_bytes, modified_at_ms, duration_sec
          FROM song_state
        `
      )
      .all() as Array<{
      song_id: string;
      lrc_path: string;
      audio_path: string;
      lrc_mtime_ms: number;
      audio_mtime_ms: number;
      file_size_bytes?: number;
      modified_at_ms?: number;
      duration_sec?: number;
    }>;

    const map = new Map<string, SongState>();
    for (const row of rows) {
      map.set(row.song_id, {
        songId: row.song_id,
        lrcPath: row.lrc_path,
        audioPath: row.audio_path,
        lrcMtimeMs: Number(row.lrc_mtime_ms),
        audioMtimeMs: Number(row.audio_mtime_ms),
        fileSizeBytes: Number(row.file_size_bytes ?? 0),
        modifiedAtMs: Number(row.modified_at_ms ?? 0),
        durationSec: Number(row.duration_sec ?? 0)
      });
    }

    return map;
  }

  private upsertSongState(db: Database.Database, song: SongState): void {
    db.prepare(
      `
        INSERT INTO song_state (song_id, lrc_path, audio_path, lrc_mtime_ms, audio_mtime_ms, file_size_bytes, modified_at_ms, duration_sec, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(song_id) DO UPDATE SET
          lrc_path = excluded.lrc_path,
          audio_path = excluded.audio_path,
          lrc_mtime_ms = excluded.lrc_mtime_ms,
          audio_mtime_ms = excluded.audio_mtime_ms,
          file_size_bytes = excluded.file_size_bytes,
          modified_at_ms = excluded.modified_at_ms,
          duration_sec = excluded.duration_sec,
          updated_at = excluded.updated_at
      `
    ).run(
      song.songId,
      song.lrcPath,
      song.audioPath,
      song.lrcMtimeMs,
      song.audioMtimeMs,
      song.fileSizeBytes,
      song.modifiedAtMs,
      song.durationSec,
      Date.now()
    );
  }

  /**
   * Backfill duration_sec for songs where it is 0 or NULL.
   *
   * Runs in the indexer process (not the HTTP event loop). Parses audio files
   * in chunks with setImmediate yields so progress callbacks can fire.
   * Safe to call multiple times — only fills missing durations.
   */
  async backfillDurations(options?: {
    onProgress?: (filled: number, total: number, currentSongId?: string) => void;
    concurrency?: number;
    chunkSize?: number;
  }): Promise<{ filled: number; failed: number; total: number }> {
    const concurrency = Math.max(1, options?.concurrency ?? 4);
    const chunkSize = Math.max(1, options?.chunkSize ?? 25);

    const { parseFile } = await import("music-metadata");
    const db = new Database(this.dbPath);
    try {
      this.applyPerformancePragmas(db);

      const rows = db
        .prepare(
          `SELECT s.song_id, s.audio_path
           FROM song_state s
           WHERE s.duration_sec = 0 OR s.duration_sec IS NULL
           ORDER BY s.song_id ASC`
        )
        .all() as Array<{ song_id: string; audio_path: string }>;

      const total = rows.length;
      let filled = 0;
      let failed = 0;

      const updateDuration = db.prepare(
        `UPDATE song_state SET duration_sec = ?, updated_at = ? WHERE song_id = ?`
      );

      for (let i = 0; i < rows.length; i += chunkSize) {
        const chunk = rows.slice(i, i + chunkSize);
        const results = await mapWithConcurrency(chunk, concurrency, async (row) => {
          try {
            const metadata = await parseFile(row.audio_path, { duration: true });
            const duration = Math.max(0, Number(metadata.format.duration ?? 0));
            return { songId: row.song_id, duration, ok: true };
          } catch {
            return { songId: row.song_id, duration: 0, ok: false };
          }
        });

        db.exec("BEGIN TRANSACTION;");
        try {
          for (const result of results) {
            if (result.ok && result.duration > 0) {
              updateDuration.run(result.duration, Date.now(), result.songId);
              filled += 1;
            } else {
              failed += 1;
            }
            options?.onProgress?.(filled + failed, total, result.songId);
          }
          db.exec("COMMIT;");
        } catch (error) {
          db.exec("ROLLBACK;");
          throw error;
        }

        // Yield to the event loop so progress callbacks and IPC can interleave.
        await new Promise<void>((resolve) => setImmediate(resolve));
      }

      return { filled, failed, total };
    } finally {
      db.close();
    }
  }

  private applyPerformancePragmas(db: Database.Database): void {
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA synchronous = NORMAL;");
    db.exec("PRAGMA temp_store = MEMORY;");
    db.exec("PRAGMA mmap_size = 268435456;");    // 256MB memory-mapped I/O
    db.exec("PRAGMA cache_size = -65536;");       // 64MB page cache (negative = KB)
    db.exec("PRAGMA wal_autocheckpoint = 1000;");  // checkpoint every 1000 pages
  }

  private ensureSchema(db: Database.Database): void {
    db.exec(`
      CREATE TABLE IF NOT EXISTS song_lyrics (
        id INTEGER PRIMARY KEY,
        song_id TEXT NOT NULL,
        timestamp REAL NOT NULL,
        original_text TEXT NOT NULL
      );
    `);

    db.exec(`
      CREATE TABLE IF NOT EXISTS lyric_tokens (
        lyric_id INTEGER NOT NULL,
        token_index INTEGER NOT NULL,
        surface TEXT NOT NULL,
        reading TEXT,
        base_form TEXT NOT NULL,
        pos TEXT,
        PRIMARY KEY (lyric_id, token_index),
        FOREIGN KEY (lyric_id) REFERENCES song_lyrics(id) ON DELETE CASCADE
      );
    `);

    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_song_lyrics_song_id_time
      ON song_lyrics(song_id, timestamp);
    `);

    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_lyric_tokens_base_form
      ON lyric_tokens(base_form);
    `);

    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_lyric_tokens_surface
      ON lyric_tokens(surface);
    `);

    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_lyric_tokens_lyric_id
      ON lyric_tokens(lyric_id);
    `);

    db.exec(`
      CREATE TABLE IF NOT EXISTS song_state (
        song_id TEXT PRIMARY KEY,
        lrc_path TEXT NOT NULL,
        audio_path TEXT NOT NULL,
        lrc_mtime_ms INTEGER NOT NULL,
        audio_mtime_ms INTEGER NOT NULL,
        file_size_bytes INTEGER NOT NULL DEFAULT 0,
        modified_at_ms INTEGER NOT NULL DEFAULT 0,
        duration_sec REAL NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );
    `);

    const songStateColumns = db.prepare(`PRAGMA table_info(song_state);`).all() as Array<{ name: string }>;
    const hasFileSizeBytes = songStateColumns.some((column) => column.name === 'file_size_bytes');
    const hasModifiedAtMs = songStateColumns.some((column) => column.name === 'modified_at_ms');
    const hasDurationSec = songStateColumns.some((column) => column.name === 'duration_sec');

    if (!hasFileSizeBytes) {
      db.exec("ALTER TABLE song_state ADD COLUMN file_size_bytes INTEGER NOT NULL DEFAULT 0;");
    }
    if (!hasModifiedAtMs) {
      db.exec("ALTER TABLE song_state ADD COLUMN modified_at_ms INTEGER NOT NULL DEFAULT 0;");
    }
    if (!hasDurationSec) {
      db.exec("ALTER TABLE song_state ADD COLUMN duration_sec REAL NOT NULL DEFAULT 0;");
    }
  }
}

export class StubIndexer implements Indexer {
  async rebuild(): Promise<void> {
    return;
  }

  async index(): Promise<IndexRunSummary> {
    return {
      scannedSongs: 0,
      indexedSongs: 0,
      skippedSongs: 0,
      removedSongs: 0,
      failedSongs: 0
    };
  }

  async upsert(_records: IndexRecord[]): Promise<void> {
    return;
  }

  async backfillDurations(): Promise<{ filled: number; failed: number; total: number }> {
    return { filled: 0, failed: 0, total: 0 };
  }
}
