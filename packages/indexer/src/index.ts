import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { JpNlpAnalyzer, Token, LanguageCode, LanguageContext } from '@okashi/jp-nlp';
import { LinderaAnalyzer, tokenizeFallback, detectLanguage, detectSongPrimaryLanguage } from '@okashi/jp-nlp';
import { parseLrcWithStats } from '@okashi/lyric-parser';

/**
 * 行文本 → 缓存 key：引擎版本前缀 + 路由结果 + trim + NFC（ADR-0007 两阶段入库的持久缓存地址）。
 * 前缀使引擎切换（0.8.0 sudachi→lindera，ADR-0008）后旧缓存自动失效；
 * 0.9.2 起 key 含路由结果（ADR-0010：同一行文本在不同歌曲主语种下路由可能不同）。
 */
const LINE_TOKEN_KEY_PREFIX = 'lindera-v6:';

function lineTokenKey(text: string, route: LanguageCode | null): string {
  return LINE_TOKEN_KEY_PREFIX + (route ?? 'x') + ':' + text.trim().normalize('NFC');
}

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
  lang?: string;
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

const AUDIO_EXTENSIONS = new Set(['.mp3', '.flac', '.wav', '.m4a', '.ogg', '.aac', '.opus']);

function normalizePathKey(filePath: string): string {
  return path.normalize(filePath).normalize('NFC').toLowerCase();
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
  return rel.slice(0, -ext.length).split(path.sep).join('/');
}

/**
 * Compute a pairing key from a file path relative to its own directory.
 * Used for multi-folder scanning where audio and lyrics may live in
 * different folder trees. The key is the relative path (without extension)
 * normalized to lowercase + NFC, using '/' as separator.
 */
function buildRelativeBaseKey(rootDir: string, filePath: string, ext: string): string {
  const withoutExt = filePath.slice(0, -ext.length);
  const rel = path.relative(rootDir, withoutExt);
  return normalizePathKey(rel);
}

type ScanOptions = string | { audioDir: string; lyricsDir: string } | { audioDirs: string[]; lyricsDirs: string[] };

/** Normalize the various accepted argument shapes into parallel arrays. */
function normalizeScanArgs(args: ScanOptions): { audioDirs: string[]; lyricsDirs: string[] } {
  if (typeof args === 'string') {
    return { audioDirs: [args], lyricsDirs: [args] };
  }
  if ('audioDirs' in args) {
    return {
      audioDirs: args.audioDirs.length > 0 ? args.audioDirs : ['.'],
      lyricsDirs: args.lyricsDirs.length > 0 ? args.lyricsDirs : ['.']
    };
  }
  // Legacy single-dir shape
  return { audioDirs: [args.audioDir], lyricsDirs: [args.lyricsDir] };
}

export async function scanSongFiles(args: ScanOptions): Promise<SongFile[]> {
  const { audioDirs, lyricsDirs } = normalizeScanArgs(args);

  // Walk every audio dir and every lyrics dir in parallel.
  const audioWalks = await Promise.all(audioDirs.map((d) => walkFiles(d)));
  const lyricWalks = await Promise.all(lyricsDirs.map((d) => walkFiles(d)));

  // Build a global map: baseKey → audioPath. baseKey is the file path
  // relative to its owning dir, without extension, normalized.
  // This allows pairing across different folder trees (e.g. audio in
  // F:\Music\jp\ and lyrics in F:\Lyrics\jp\ with matching sub paths).
  const audioByBaseKey = new Map<string, string>();
  for (let dirIdx = 0; dirIdx < audioDirs.length; dirIdx++) {
    const dir = audioDirs[dirIdx];
    for (const filePath of audioWalks[dirIdx]) {
      const ext = path.extname(filePath).toLowerCase();
      if (!AUDIO_EXTENSIONS.has(ext)) {
        continue;
      }
      const baseKey = buildRelativeBaseKey(dir, filePath, ext);
      if (audioByBaseKey.has(baseKey)) {
        console.warn(`[scan] Duplicate audio baseKey "${baseKey}" — keeping first, skipping ${filePath}`);
        continue;
      }
      audioByBaseKey.set(baseKey, filePath);
    }
  }

  const songs: SongFile[] = [];
  for (let dirIdx = 0; dirIdx < lyricsDirs.length; dirIdx++) {
    const dir = lyricsDirs[dirIdx];
    for (const filePath of lyricWalks[dirIdx]) {
      const ext = path.extname(filePath).toLowerCase();
      if (ext !== '.lrc') {
        continue;
      }
      const baseKey = buildRelativeBaseKey(dir, filePath, ext);
      const audioPath = audioByBaseKey.get(baseKey);
      if (!audioPath) {
        continue;
      }
      songs.push({
        songId: normalizeSongId(dir, filePath),
        lrcPath: filePath,
        audioPath
      });
    }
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
  enrichTokens(options?: {
    onProgress?: (processed: number, total: number, currentKey?: string) => void;
    chunkSize?: number;
  }): Promise<{ enriched: number; failed: number; total: number }>;
}

export interface SqliteIndexerOptions {
  dbPath: string;
  /** Legacy single-dir fallback — internally wrapped to [value]. */
  libraryDir?: string;
  /** Legacy single-dir fallback — internally wrapped to [value]. */
  audioDir?: string;
  /** Legacy single-dir fallback — internally wrapped to [value]. */
  lyricsDir?: string;
  /** Multi-folder audio directories (preferred over audioDir). */
  audioDirs?: string[];
  /** Multi-folder lyrics directories (preferred over lyricsDir). */
  lyricsDirs?: string[];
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
  private readonly audioDirs: string[];
  private readonly lyricsDirs: string[];
  private readonly analyzer: JpNlpAnalyzer;
  private readonly scanConcurrency: number;
  private readonly commitEverySongs: number;
  private readonly onRebuildProgress?: SqliteIndexerOptions['onRebuildProgress'];

  constructor(options: SqliteIndexerOptions) {
    this.dbPath = options.dbPath;

    // Resolve audio dirs: prefer audioDirs array, fall back to audioDir, then libraryDir.
    const legacyAudio = options.audioDir ?? options.libraryDir ?? options.lyricsDir;
    if (options.audioDirs && options.audioDirs.length > 0) {
      this.audioDirs = options.audioDirs;
    } else if (legacyAudio) {
      this.audioDirs = [legacyAudio];
    } else {
      throw new Error('SqliteIndexer requires audioDirs or audioDir/libraryDir');
    }

    // Resolve lyrics dirs: prefer lyricsDirs array, fall back to lyricsDir, then audioDirs.
    if (options.lyricsDirs && options.lyricsDirs.length > 0) {
      this.lyricsDirs = options.lyricsDirs;
    } else if (options.lyricsDir) {
      this.lyricsDirs = [options.lyricsDir];
    } else {
      this.lyricsDirs = [...this.audioDirs];
    }

    this.analyzer = options.analyzer ?? new LinderaAnalyzer();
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

      // ADR-0011 Phase 1：时长是懒解析出的缓存状态（ADR-0004），rebuild 不得清零。
      // 扫描产物 durationSec 恒为 0（见 getSongStates），先读库内现有状态，
      // 重建后按 songId 回填，避免每次 rebuild 都需重新解码全部音频。
      const existingStates = this.readSongStates(db);

      db.exec('DELETE FROM lyric_tokens;');
      db.exec('DELETE FROM song_lyrics;');
      db.exec('DELETE FROM song_state;');

      for (let i = 0; i < songs.length; i += this.commitEverySongs) {
        const batch = songs.slice(i, i + this.commitEverySongs);
        const preparedBatch = await this.prepareBatchForCommit(db, batch);

        db.exec('BEGIN TRANSACTION;');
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
              console.warn(`LRC warning (${prepared.song.songId}): ignored ${warningParts.join(', ')}`);
            }

            this.upsertWithDb(db, prepared.records);
            const previous = existingStates.get(prepared.song.songId);
            this.upsertSongState(db, {
              ...prepared.song,
              durationSec: previous?.durationSec ?? prepared.song.durationSec
            });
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
          db.exec('COMMIT;');
        } catch (error) {
          db.exec('ROLLBACK;');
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

      const deleteSongLyrics = db.prepare('DELETE FROM song_lyrics WHERE song_id = ?;');
      const deleteLyricTokens = db.prepare(`
        DELETE FROM lyric_tokens
        WHERE lyric_id IN (
          SELECT id FROM song_lyrics WHERE song_id = ?
        );
      `);
      const deleteSongState = db.prepare('DELETE FROM song_state WHERE song_id = ?;');

      if (removedSongIds.length > 0) {
        db.exec('BEGIN TRANSACTION;');
        try {
          for (const songId of removedSongIds) {
            deleteLyricTokens.run(songId);
            deleteSongLyrics.run(songId);
            deleteSongState.run(songId);
          }
          db.exec('COMMIT;');
        } catch (error) {
          db.exec('ROLLBACK;');
          throw error;
        }
      }

      for (let i = 0; i < changedSongs.length; i += this.commitEverySongs) {
        const batch = changedSongs.slice(i, i + this.commitEverySongs);
        const preparedBatch = await this.prepareBatchForCommit(db, batch);

        db.exec('BEGIN TRANSACTION;');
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
              console.warn(`LRC warning (${prepared.song.songId}): ignored ${warningParts.join(', ')}`);
            }

            this.upsertWithDb(db, prepared.records);
            const previous = previousState.get(prepared.song.songId);
            const audioUnchanged =
              previous !== undefined &&
              previous.audioPath === prepared.song.audioPath &&
              previous.audioMtimeMs === prepared.song.audioMtimeMs;
            this.upsertSongState(
              db,
              audioUnchanged ? { ...prepared.song, durationSec: previous.durationSec } : prepared.song
            );
            indexedSongs += 1;
          }
          db.exec('COMMIT;');
        } catch (error) {
          db.exec('ROLLBACK;');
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
      audioDirs: this.audioDirs,
      lyricsDirs: this.lyricsDirs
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

  /**
   * 仅解析 LRC（不触发分词）。token 在 prepareBatchForCommit 中按行文本
   * 查 line_token_cache 或写兜底（两阶段入库，ADR-0007）。
   */
  private async parseSongForIndex(song: SongState): Promise<
    | {
        ok: true;
        song: SongState;
        lines: Array<{ time: number; rawText: string }>;
        invalidLineCount: number;
      }
    | { ok: false; song: SongState; errorMessage: string }
  > {
    try {
      const content = await readFile(song.lrcPath, 'utf8');
      const parsed = parseLrcWithStats(content, song.songId);
      return {
        ok: true,
        song,
        lines: parsed.lines,
        invalidLineCount: parsed.invalidLineCount
      };
    } catch (error) {
      return {
        ok: false,
        song,
        errorMessage: (error as Error).message
      };
    }
  }

  private async prepareBatchForCommit(
    db: Database.Database,
    batch: SongState[]
  ): Promise<
    Array<
      | {
          ok: true;
          song: SongState;
          records: IndexRecord[];
          invalidLineCount: number;
          duplicateTimestampLineCount: number;
        }
      | { ok: false; song: SongState; errorMessage: string }
    >
  > {
    const parsedBatch = await mapWithConcurrency(batch, this.scanConcurrency, (song) => this.parseSongForIndex(song));

    const okParsed = parsedBatch.filter((parsed) => parsed.ok);
    // ADR-0010：入库期先做歌曲级主语种判定，行级路由随行携带 context。
    const contextBySong = new Map<string, LanguageContext>();
    for (const parsed of okParsed) {
      contextBySong.set(parsed.song.songId, {
        songPrimary: detectSongPrimaryLanguage(parsed.lines.map((line) => line.rawText))
      });
    }
    const routeFor = (songId: string, text: string): LanguageCode | null =>
      detectLanguage(text, contextBySong.get(songId));

    const allKeys = [
      ...new Set(
        okParsed
          .flatMap((parsed) =>
            parsed.lines.map((line) => lineTokenKey(line.rawText, routeFor(parsed.song.songId, line.rawText)))
          )
          .filter((key) => key.length > 0)
      )
    ];
    // 两阶段入库（ADR-0007）：入库期不跑分词引擎。
    // 缓存命中的行直接复用持久缓存里的真实 token；
    // 未命中的行先写兜底 token（整 chunk，pos=unknown），
    // 由后台 enrichTokens 补写真实 token 并回填缓存。
    const cache = this.readLineTokenCache(db, allKeys);

    return parsedBatch.map((parsed) => {
      if (!parsed.ok) {
        return parsed;
      }
      const context = contextBySong.get(parsed.song.songId) ?? {};
      const tokensPerLine = parsed.lines.map((line) => {
        const key = lineTokenKey(line.rawText, detectLanguage(line.rawText, context));
        if (!key) {
          return [] as Token[];
        }
        return cache.get(key) ?? tokenizeFallback(line.rawText, context);
      });
      const { records, duplicateTimestampLineCount } = this.buildRecordsFromTokens(
        parsed.song.songId,
        parsed.lines,
        tokensPerLine
      );
      return {
        ok: true as const,
        song: parsed.song,
        records,
        invalidLineCount: parsed.invalidLineCount,
        duplicateTimestampLineCount
      };
    });
  }

  /**
   * 按 key 批量读取持久 token 缓存。JSON 损坏的条目视为未命中。
   */
  private readLineTokenCache(db: Database.Database, keys: string[]): Map<string, Token[]> {
    const result = new Map<string, Token[]>();
    if (keys.length === 0) {
      return result;
    }

    const stmt = db.prepare('SELECT text_key, tokens_json FROM line_token_cache WHERE text_key = ?');
    for (const key of keys) {
      const row = stmt.get(key) as { text_key: string; tokens_json: string } | undefined;
      if (!row) {
        continue;
      }
      try {
        const tokens = JSON.parse(row.tokens_json) as Token[];
        if (Array.isArray(tokens)) {
          result.set(key, tokens);
        }
      } catch {
        // 损坏条目视为未命中，enrichTokens 会重写
      }
    }
    return result;
  }

  private buildRecordsFromTokens(
    songId: string,
    lines: Array<{ time: number; rawText: string }>,
    tokenBatches: Token[][]
  ): { records: IndexRecord[]; duplicateTimestampLineCount: number } {
    let duplicateTimestampLineCount = 0;
    const searchableTimestamps = new Set<string>();
    const records: IndexRecord[] = [];
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      records.push({
        songId,
        lineIndex: index,
        time: line.time,
        base: '',
        surface: '',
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
          pos: token.pos,
          lang: token.lang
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
      INSERT INTO lyric_tokens (lyric_id, token_index, surface, reading, base_form, pos, lang)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    for (const [, tokenRecords] of lineMap) {
      const first = tokenRecords[0];
      const lineResult = insertLine.run(first.songId, first.time, first.rawText);
      const lyricId = Number(lineResult.lastInsertRowid);

      const sortedTokens = tokenRecords
        .filter(
          (tokenRecord) =>
            typeof tokenRecord.tokenIndex === 'number' &&
            tokenRecord.base.trim().length > 0 &&
            tokenRecord.surface.trim().length > 0
        )
        .sort((left, right) => (left.tokenIndex ?? 0) - (right.tokenIndex ?? 0));

      sortedTokens.forEach((tokenRecord, index) => {
        insertToken.run(
          lyricId,
          index,
          tokenRecord.surface,
          tokenRecord.reading ?? null,
          tokenRecord.base,
          tokenRecord.pos ?? null,
          tokenRecord.lang ?? 'ja'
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

    const { parseFile } = await import('music-metadata');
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

      const updateDuration = db.prepare(`UPDATE song_state SET duration_sec = ?, updated_at = ? WHERE song_id = ?`);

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

        db.exec('BEGIN TRANSACTION;');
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
          db.exec('COMMIT;');
        } catch (error) {
          db.exec('ROLLBACK;');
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

  /**
   * 两阶段入库的第二阶段（ADR-0007）：后台把兜底 token 替换为真实
   * token。只对 line_token_cache 未命中的行文本分词（多语言路由，ADR-0008），
   * 结果写穿缓存并更新所有匹配歌词行的 lyric_tokens。可安全重复调用——只处理未缓存文本。
   */
  async enrichTokens(options?: {
    onProgress?: (processed: number, total: number, currentKey?: string) => void;
    chunkSize?: number;
  }): Promise<{ enriched: number; failed: number; total: number }> {
    const chunkSize = Math.max(1, options?.chunkSize ?? 250);

    const db = new Database(this.dbPath);
    try {
      this.ensureSchema(db);
      this.applyPerformancePragmas(db);

      const rows = db.prepare('SELECT song_id, original_text FROM song_lyrics').all() as Array<{
        song_id: string;
        original_text: string;
      }>;

      // ADR-0010：歌曲级主语种判定 → 行级路由 context。同一行文本在不同
      // 主语种歌曲里路由可能不同，缓存 key 含路由结果，按 (key) 维度分别富化。
      const linesBySong = new Map<string, string[]>();
      for (const row of rows) {
        const lines = linesBySong.get(row.song_id) ?? [];
        lines.push(row.original_text);
        linesBySong.set(row.song_id, lines);
      }
      const contextBySong = new Map<string, LanguageContext>();
      for (const [songId, lines] of linesBySong) {
        contextBySong.set(songId, { songPrimary: detectSongPrimaryLanguage(lines) });
      }

      const keyToOriginals = new Map<string, Set<string>>();
      const keyToContext = new Map<string, LanguageContext>();
      for (const row of rows) {
        const context = contextBySong.get(row.song_id) ?? {};
        const key = lineTokenKey(row.original_text, detectLanguage(row.original_text, context));
        if (!key) {
          continue;
        }
        const originals = keyToOriginals.get(key) ?? new Set<string>();
        originals.add(row.original_text);
        keyToOriginals.set(key, originals);
        keyToContext.set(key, context);
      }

      const cachedKeys = this.readLineTokenCache(db, [...keyToOriginals.keys()]);
      const misses = [...keyToOriginals.keys()].filter((key) => !cachedKeys.has(key));
      const total = misses.length;
      let enriched = 0;
      let failed = 0;

      const insertCache = db.prepare(
        `INSERT INTO line_token_cache (text_key, tokens_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(text_key) DO UPDATE SET
           tokens_json = excluded.tokens_json,
           updated_at = excluded.updated_at`
      );
      const deleteOldTokens = db.prepare(
        `DELETE FROM lyric_tokens
         WHERE lyric_id IN (SELECT id FROM song_lyrics WHERE original_text = ?)`
      );
      const selectLyricIds = db.prepare('SELECT id FROM song_lyrics WHERE original_text = ?');
      const insertToken = db.prepare(
        `INSERT INTO lyric_tokens (lyric_id, token_index, surface, reading, base_form, pos, lang)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );

      for (let i = 0; i < misses.length; i += chunkSize) {
        const chunkKeys = misses.slice(i, i + chunkSize);
        // 修复（0.9.0）：分词输入必须是原始歌词文本，不是带引擎前缀的缓存 key。
        // 0.8.0 曾误将 key（"lindera-v5:..."）送入分词器，污染全库 token。
        const chunkTexts = chunkKeys.map((key) => keyToOriginals.get(key)?.values().next().value ?? key);
        const chunkContexts = chunkKeys.map((key) => keyToContext.get(key) ?? null);
        const tokenBatches = this.analyzer.analyzeBatch
          ? await this.analyzer.analyzeBatch(chunkTexts, chunkContexts)
          : await Promise.all(
              chunkTexts.map((text, index) => this.analyzer.analyze(text, chunkContexts[index] ?? undefined))
            );

        db.exec('BEGIN TRANSACTION;');
        try {
          for (let j = 0; j < chunkKeys.length; j += 1) {
            const key = chunkKeys[j];
            try {
              const analyzed = (tokenBatches[j] ?? []).filter((token) => token.surface.trim().length > 0);
              const tokens =
                analyzed.length > 0 ? analyzed : tokenizeFallback(chunkTexts[j], chunkContexts[j] ?? undefined);
              insertCache.run(key, JSON.stringify(tokens), Date.now());

              for (const original of keyToOriginals.get(key) ?? new Set<string>()) {
                deleteOldTokens.run(original);
                const lyricRows = selectLyricIds.all(original) as Array<{ id: number }>;
                for (const lyricRow of lyricRows) {
                  tokens.forEach((token, tokenIndex) => {
                    insertToken.run(
                      lyricRow.id,
                      tokenIndex,
                      token.surface,
                      token.reading ?? null,
                      token.base,
                      token.pos ?? null,
                      token.lang ?? 'ja'
                    );
                  });
                }
              }
              enriched += 1;
            } catch {
              failed += 1;
            }
            options?.onProgress?.(enriched + failed, total, key);
          }
          db.exec('COMMIT;');
        } catch (error) {
          db.exec('ROLLBACK;');
          throw error;
        }

        // Yield to the event loop so progress callbacks and IPC can interleave.
        await new Promise<void>((resolve) => setImmediate(resolve));
      }

      return { enriched, failed, total };
    } finally {
      db.close();
    }
  }

  private applyPerformancePragmas(db: Database.Database): void {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = NORMAL;');
    db.exec('PRAGMA temp_store = MEMORY;');
    db.exec('PRAGMA mmap_size = 268435456;'); // 256MB memory-mapped I/O
    db.exec('PRAGMA cache_size = -65536;'); // 64MB page cache (negative = KB)
    db.exec('PRAGMA wal_autocheckpoint = 1000;'); // checkpoint every 1000 pages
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
        lang TEXT NOT NULL DEFAULT 'ja',
        PRIMARY KEY (lyric_id, token_index),
        FOREIGN KEY (lyric_id) REFERENCES song_lyrics(id) ON DELETE CASCADE
      );
    `);

    // 迁移：0.8.0 之前的库没有 lang 列（ADR-0008）。
    const tokenColumns = db.prepare('PRAGMA table_info(lyric_tokens);').all() as Array<{ name: string }>;
    if (!tokenColumns.some((column) => column.name === 'lang')) {
      db.exec("ALTER TABLE lyric_tokens ADD COLUMN lang TEXT NOT NULL DEFAULT 'ja';");
    }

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
      CREATE TABLE IF NOT EXISTS line_token_cache (
        text_key TEXT PRIMARY KEY,
        tokens_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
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
      db.exec('ALTER TABLE song_state ADD COLUMN file_size_bytes INTEGER NOT NULL DEFAULT 0;');
    }
    if (!hasModifiedAtMs) {
      db.exec('ALTER TABLE song_state ADD COLUMN modified_at_ms INTEGER NOT NULL DEFAULT 0;');
    }
    if (!hasDurationSec) {
      db.exec('ALTER TABLE song_state ADD COLUMN duration_sec REAL NOT NULL DEFAULT 0;');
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

  async enrichTokens(): Promise<{ enriched: number; failed: number; total: number }> {
    return { enriched: 0, failed: 0, total: 0 };
  }
}
