import { isLyricToken } from '@okashi/core';
import fsPromises from 'node:fs/promises';
import Database from 'better-sqlite3';
import type { JpNlpAnalyzer, Token, LanguageCode, LanguageContext } from '@okashi/jp-nlp';
import {
  DEFAULT_JA_DICT_KIND,
  LinderaAnalyzer,
  tokenizeFallback,
  detectLanguage,
  detectSongPrimaryLanguage,
  resolveDictPaths
} from '@okashi/jp-nlp';
import { parseLrcWithStats } from '@okashi/lyric-parser';
import {
  DriveCircuit,
  mapWithConcurrency,
  normalizeScanArgs,
  scanLibrary,
  walkAndPair,
  isPathUnderRoot,
  type ScanOutcome,
  type ScanOptions,
  type ScannedSong,
  type SongFile
} from './scanner.js';

export type { SongFile } from './scanner.js';

/**
 * 行文本 → 缓存 key：引擎版本前缀 + 词典标识 + 路由结果 + trim + NFC
 * （ADR-0007 两阶段入库的持久缓存地址）。
 * 前缀使引擎切换（0.8.0 sudachi→lindera，ADR-0008）后旧缓存自动失效；
 * 0.9.2 起 key 含路由结果（ADR-0010：同一行文本在不同歌曲主语种下路由可能不同）；
 * v7：未知词保留 unk.def 真实词性（嗤→名詞-一般）+ 用户词典，token 映射口径变化；
 * v8：字段映射改为按词典 schema 定位，并纳入日语分词词典标识（ADR-0020）。
 */
const LINE_TOKEN_KEY_PREFIX = 'lindera-v8:';

/**
 * 行分词缓存键。三段必须齐备：
 *   - 版本前缀：引擎或映射口径变化时自增，使旧缓存自动失效（v7 → v8 是
 *     schema-driven 字段映射，ADR-0008/0020）；
 *   - 路由：同一行文本在不同歌曲主语种下路由可能不同（ADR-0010）；
 *   - **日语分词词典标识**：换词典会改变切分与 base/reading，而 `rebuild` 并**不清理**
 *     `line_token_cache`（只清 lyric_tokens/song_lyrics/song_state）。键里不带词典标识
 *     的话，换词典后 index 阶段会命中旧词典写入的真 token 并当作自己的结果入库。
 */
function lineTokenKey(text: string, route: LanguageCode | null, jaDictKind: string): string {
  return (
    LINE_TOKEN_KEY_PREFIX + jaDictKind + ':' + (route ?? 'x') + ':' + text.trim().normalize('NFC')
  );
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

interface SongState extends SongFile {
  lrcMtimeMs: number;
  audioMtimeMs: number;
  fileSizeBytes: number;
  modifiedAtMs: number;
  durationSec: number;
}

function toSongState(song: ScannedSong): SongState {
  return { ...song, modifiedAtMs: song.audioMtimeMs, durationSec: 0 };
}

export interface IndexRunSummary {
  scannedSongs: number;
  indexedSongs: number;
  skippedSongs: number;
  removedSongs: number;
  failedSongs: number;
  /** 本轮不可用的扫描根（ADR-0016）：这些根下的删除判定被豁免。 */
  unavailableDirs?: string[];
}

/**
 * 删除豁免（ADR-0016，借鉴 SPlayer-Next unavailable_dirs 语义）：
 * 歌曲的 lrc 或 audio 路径落在任一不可用根下时，本轮不得判删除。
 */
function isExemptFromRemoval(
  song: Pick<SongState, 'lrcPath' | 'audioPath'>,
  unavailableDirs: string[]
): boolean {
  return unavailableDirs.some(
    (root) => isPathUnderRoot(song.lrcPath, root) || isPathUnderRoot(song.audioPath, root)
  );
}

/**
 * 扫描并配对歌曲（文件系统阶段，见 scanner.ts）。容忍不可用根：
 * 不可访问的根会被跳过并 warn，而不是让整轮扫描失败。
 */
export async function scanSongFiles(args: ScanOptions): Promise<SongFile[]> {
  const { audioDirs, lyricsDirs } = normalizeScanArgs(args);
  return walkAndPair(audioDirs, lyricsDirs);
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
  /**
   * 日语分词词典选择（ADR-0020）。仅在未显式传 `analyzer` 时生效，
   * 用于构造内置分析器；未传则用 `@okashi/jp-nlp` 的默认值（ipadic）。
   */
  jaDictKind?: string;
  /** 文件系统 stat 池上限（扫描阶段，ADR-0016）。默认 1（串行，对齐 SPlayer；U 盘保持默认，健康盘可调高）。 */
  scanConcurrency?: number;
  /** LRC 读取与解析池上限（昂贵处理阶段，ADR-0016）。默认 1（串行）。 */
  processConcurrency?: number;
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

export class SqliteIndexer implements Indexer {
  private readonly dbPath: string;
  private readonly audioDirs: string[];
  private readonly lyricsDirs: string[];
  private readonly analyzer: JpNlpAnalyzer;
  /** 日语分词词典标识，参与行分词缓存键（换词典必须换缓存地址，ADR-0020）。 */
  private readonly jaDictKind: string;
  private readonly scanConcurrency: number;
  private readonly processConcurrency: number;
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

    // 内置分析器必须显式带上词典目录、用户词典目录与日语词典选择：
    //   - dictDir/userDictDir：裸 `new LinderaAnalyzer()` 会连 data/user-dict/ja.csv
    //     一起丢掉，导致重建与富化（enrich 走 CLI 显式传入）口径不一致；
    //   - jaDictKind：换词典后重建必须用选中的那套，否则子进程悄悄按 ipadic 建库，
    //     而主进程按新词典查询（ADR-0020 记的就是这个错配）。
    const analyzerOptions = options.analyzer
      ? null
      : (() => {
          const dictPaths = resolveDictPaths();
          return {
            dictDir: dictPaths.dictDir,
            userDictDir: dictPaths.userDictDir,
            jaDictKind: options.jaDictKind
          };
        })();
    this.analyzer = options.analyzer ?? new LinderaAnalyzer(analyzerOptions ?? undefined);
    this.jaDictKind = options.jaDictKind ?? DEFAULT_JA_DICT_KIND;
    this.scanConcurrency = Math.max(1, options.scanConcurrency ?? 1);
    this.processConcurrency = Math.max(1, options.processConcurrency ?? 1);
    this.commitEverySongs = Math.max(1, options.commitEverySongs ?? 100);
    this.onRebuildProgress = options.onRebuildProgress;
  }

  async rebuild(): Promise<void> {
    const outcome = await this.runScan();
    const songs = outcome.songs.map(toSongState);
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
      // 扫描产物 durationSec 恒为 0（见 runScan），先读库内现有状态，
      // 重建后按 songId 回填，避免每次 rebuild 都需重新解码全部音频。
      const existingStates = this.readSongStates(db);

      // ADR-0016：不可用根（U 盘掉线等）下、且本轮没有被重新扫到的歌曲，
      // 保留其全部索引行——rebuild 不得因目录暂时不可见而清空曲库。
      const rescannedSongIds = new Set(songs.map((song) => song.songId));
      const protectedSongIds = [...existingStates.values()]
        .filter((state) => !rescannedSongIds.has(state.songId))
        .filter((state) => isExemptFromRemoval(state, outcome.unavailableDirs))
        .map((state) => state.songId);

      db.exec('BEGIN TRANSACTION;');
      try {
        if (protectedSongIds.length === 0) {
          db.exec('DELETE FROM lyric_tokens;');
          db.exec('DELETE FROM song_lyrics;');
          db.exec('DELETE FROM song_state;');
        } else {
          db.exec('CREATE TEMP TABLE IF NOT EXISTS rebuild_protected_ids (song_id TEXT PRIMARY KEY);');
          db.exec('DELETE FROM rebuild_protected_ids;');
          const insertProtected = db.prepare('INSERT INTO rebuild_protected_ids (song_id) VALUES (?);');
          for (const songId of protectedSongIds) {
            insertProtected.run(songId);
          }
          db.exec(`
            DELETE FROM lyric_tokens
            WHERE lyric_id IN (
              SELECT id FROM song_lyrics
              WHERE song_id NOT IN (SELECT song_id FROM rebuild_protected_ids)
            );
          `);
          db.exec('DELETE FROM song_lyrics WHERE song_id NOT IN (SELECT song_id FROM rebuild_protected_ids);');
          db.exec('DELETE FROM song_state WHERE song_id NOT IN (SELECT song_id FROM rebuild_protected_ids);');
          db.exec('DROP TABLE rebuild_protected_ids;');
        }
        db.exec('COMMIT;');
      } catch (error) {
        db.exec('ROLLBACK;');
        throw error;
      }

      for (let i = 0; i < songs.length; i += this.commitEverySongs) {
        const batch = songs.slice(i, i + this.commitEverySongs);
        const preparedBatch = await this.prepareBatchForCommit(db, batch, outcome.circuit);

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
    const outcome = await this.runScan();
    const songs = outcome.songs.map(toSongState);
    const currentState = new Map<string, SongState>();
    for (const song of songs) {
      currentState.set(song.songId, song);
    }

    const db = new Database(this.dbPath);
    try {
      this.ensureSchema(db);
      this.applyPerformancePragmas(db);

      const previousState = this.readSongStates(db);
      // ADR-0016：本轮没见到的歌曲判删除，但不可用根（U 盘掉线、
      // 目录暂时不可访问、stat 失败）下的歌曲豁免——宁漏勿误。
      const removedSongIds = [...previousState.keys()].filter((songId) => {
        if (currentState.has(songId)) {
          return false;
        }
        return !isExemptFromRemoval(previousState.get(songId)!, outcome.unavailableDirs);
      });

      const changedSongs: SongState[] = [];
      for (const song of songs) {
        const prev = previousState.get(song.songId);
        // 增量判据：lrc 侧 path + mtime；audio 侧 path + mtime + size
        // （FAT32/exFAT 的 mtime 只有秒级粒度，size 兜底漏检，ADR-0016）。
        const isChanged =
          !prev ||
          prev.lrcMtimeMs !== song.lrcMtimeMs ||
          prev.audioMtimeMs !== song.audioMtimeMs ||
          prev.fileSizeBytes !== song.fileSizeBytes ||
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
        const preparedBatch = await this.prepareBatchForCommit(db, batch, outcome.circuit);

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
            // 音频未变（path + mtime + size）时保留时长缓存（ADR-0011 / ADR-0016）。
            const audioUnchanged =
              previous !== undefined &&
              previous.audioPath === prepared.song.audioPath &&
              previous.audioMtimeMs === prepared.song.audioMtimeMs &&
              previous.fileSizeBytes === prepared.song.fileSizeBytes;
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
        failedSongs,
        unavailableDirs: outcome.unavailableDirs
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

  /**
   * 两阶段扫描的阶段一（ADR-0016）：串行遍历 + 受限 stat（scanner.ts）。
   * 不可用根记入 warn，由调用方（index/rebuild）做删除豁免。
   */
  private async runScan(): Promise<ScanOutcome> {
    const outcome = await scanLibrary({
      audioDirs: this.audioDirs,
      lyricsDirs: this.lyricsDirs,
      statConcurrency: this.scanConcurrency
    });
    if (outcome.unavailableDirs.length > 0) {
      console.warn(`[scan] 以下目录本轮不可用，已跳过其删除判定：${outcome.unavailableDirs.join(', ')}`);
    }
    return outcome;
  }

  /**
   * 仅解析 LRC（不触发分词）。token 在 prepareBatchForCommit 中按行文本
   * 查 line_token_cache 或写兜底（两阶段入库，ADR-0007）。
   * 共享阶段一的驱动器熔断器：跳闸后快速失败，不再向死盘发 readFile。
   */
  private async parseSongForIndex(
    song: SongState,
    circuit: DriveCircuit
  ): Promise<
    | {
        ok: true;
        song: SongState;
        lines: Array<{ time: number; rawText: string }>;
        invalidLineCount: number;
      }
    | { ok: false; song: SongState; errorMessage: string }
  > {
    if (circuit.isTripped(song.lrcPath)) {
      return { ok: false, song, errorMessage: 'drive circuit open' };
    }
    try {
      const content = await fsPromises.readFile(song.lrcPath, 'utf8');
      circuit.recordSuccess(song.lrcPath);
      const parsed = parseLrcWithStats(content, song.songId);
      return {
        ok: true,
        song,
        lines: parsed.lines,
        invalidLineCount: parsed.invalidLineCount
      };
    } catch (error) {
      circuit.recordFailure(song.lrcPath);
      return {
        ok: false,
        song,
        errorMessage: (error as Error).message
      };
    }
  }

  private async prepareBatchForCommit(
    db: Database.Database,
    batch: SongState[],
    circuit: DriveCircuit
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
    const parsedBatch = await mapWithConcurrency(batch, this.processConcurrency, (song) =>
      this.parseSongForIndex(song, circuit)
    );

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
            parsed.lines.map((line) =>
              lineTokenKey(line.rawText, routeFor(parsed.song.songId, line.rawText), this.jaDictKind)
            )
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
        const key = lineTokenKey(line.rawText, detectLanguage(line.rawText, context), this.jaDictKind);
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
      // ADR-0017：入库前挡下非歌词 token（标点/符号/空格/长音符），
      // 使 lyric_tokens 只承载真实歌词文字，统计与检索共用同一口径。
      const tokens = (tokenBatches[index] ?? []).filter(isLyricToken);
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
    // 默认串行（ADR-0016）：音频解码是最重的 I/O，对齐 SPlayer 的单请求模型。
    const concurrency = Math.max(1, options?.concurrency ?? 1);
    const chunkSize = Math.max(1, options?.chunkSize ?? 25);
    const circuit = new DriveCircuit();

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
          if (circuit.isTripped(row.audio_path)) {
            return { songId: row.song_id, duration: 0, ok: false };
          }
          try {
            const metadata = await parseFile(row.audio_path, { duration: true });
            circuit.recordSuccess(row.audio_path);
            const duration = Math.max(0, Number(metadata.format.duration ?? 0));
            return { songId: row.song_id, duration, ok: true };
          } catch {
            circuit.recordFailure(row.audio_path);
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

      const rows = db.prepare('SELECT id, song_id, original_text FROM song_lyrics').all() as Array<{
        id: number;
        song_id: string;
        original_text: string;
      }>;

      // ADR-0010：歌曲级主语种判定 → 行级路由 context。同一行文本在不同
      // 主语种歌曲里路由可能不同，缓存 key 含路由结果，按 (key) 维度分别富化。
      const linesBySong = new Map<string, string[]>();
      // original_text → lyric ids 内存映射（0.17.2 写入瓶颈优化）：富化不再逐 key
      // 全表扫描 song_lyrics（无 original_text 索引，5.4 万 key × 77k 行 = 分钟级），
      // 行集在富化开始时快照——中途并发入库的新行由下一轮富化兜底（幂等设计）。
      const lyricIdsByOriginal = new Map<string, number[]>();
      for (const row of rows) {
        const lines = linesBySong.get(row.song_id) ?? [];
        lines.push(row.original_text);
        linesBySong.set(row.song_id, lines);
        const ids = lyricIdsByOriginal.get(row.original_text) ?? [];
        ids.push(row.id);
        lyricIdsByOriginal.set(row.original_text, ids);
      }
      const contextBySong = new Map<string, LanguageContext>();
      for (const [songId, lines] of linesBySong) {
        contextBySong.set(songId, { songPrimary: detectSongPrimaryLanguage(lines) });
      }

      const keyToOriginals = new Map<string, Set<string>>();
      const keyToContext = new Map<string, LanguageContext>();
      for (const row of rows) {
        const context = contextBySong.get(row.song_id) ?? {};
        const key = lineTokenKey(row.original_text, detectLanguage(row.original_text, context), this.jaDictKind);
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
      // PK (lyric_id, token_index) 前缀删除，走索引；配合内存映射消除全表扫描。
      const deleteTokensByLyricId = db.prepare('DELETE FROM lyric_tokens WHERE lyric_id = ?');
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
              const rawTokens =
                analyzed.length > 0 ? analyzed : tokenizeFallback(chunkTexts[j], chunkContexts[j] ?? undefined);
              // 缓存保留引擎原始输出（判定口径变化不应引起缓存 key 失效，ADR-0017）；
              // 非歌词 token 只在写库前挡下，与阶段一 buildRecordsFromTokens 同一判定。
              insertCache.run(key, JSON.stringify(rawTokens), Date.now());
              const tokens = rawTokens.filter(isLyricToken);

              for (const original of keyToOriginals.get(key) ?? new Set<string>()) {
                for (const lyricId of lyricIdsByOriginal.get(original) ?? []) {
                  deleteTokensByLyricId.run(lyricId);
                  for (let tokenIndex = 0; tokenIndex < tokens.length; tokenIndex += 1) {
                    const token = tokens[tokenIndex];
                    insertToken.run(
                      lyricId,
                      tokenIndex,
                      token.surface,
                      token.reading ?? null,
                      token.base,
                      token.pos ?? null,
                      token.lang ?? 'ja'
                    );
                  }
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

    // reading 索引：searchAny 的 base_form OR reading 跨形召回（可愛い↔かわいい↔カワイイ）
    // 依赖两列都有索引，否则 OR 退化为全表扫描。CREATE IF NOT EXISTS 对旧库幂等升级。
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_lyric_tokens_reading
      ON lyric_tokens(reading);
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
      failedSongs: 0,
      unavailableDirs: []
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
