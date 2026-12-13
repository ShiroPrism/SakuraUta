import { existsSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { DEFAULT_ROUTE_LANGUAGE, classifyTimedLyricLines, isIndexedNlpLanguage } from '@okashi/core';
import { parseLrcWithStats } from '@okashi/lyric-parser';
import {
  DEFAULT_JA_DICT_KIND,
  DEFAULT_ZH_DICT_KIND,
  LinderaAnalyzer,
  detectLanguage,
  detectSongPrimaryLanguage,
  resolveDictPaths,
  tokenizeFallback,
  type LanguageContext,
  type NlpAnalyzer,
  type Token
} from '@okashi/nlp';
import {
  buildRecordsFromTokens,
  dictKindForRoute,
  lineTokenKey,
  prepareBatchForCommit,
  pruneTranslationTokens,
  readLineTokenCache,
  upsertWithDb,
  type IndexRecord
} from './batchWriter.js';
import { runBackfillDurations, runEnrichTokens } from './enrichment.js';
import {
  deleteLyricsForSongIds,
  deleteRemoteTrackRows,
  findOrphanRemoteSongIds,
  hasLyricsProjection,
  listRemoteTracksMissingProjection,
  readRemoteTrackRecord,
  replaceRemotePlaylistTracks,
  upsertRemotePlaylistRow,
  upsertRemoteTrackRow,
  type RemotePlaylistMeta,
  type RemoteTrackInput
} from './remote.js';
import {
  normalizeScanArgs,
  scanLibrary,
  walkAndPair,
  type ScanOptions,
  type ScanOutcome,
  type SongFile
} from './scanner.js';
import { applyPerformancePragmas, ensureIndexSchema } from './schema.js';
import {
  createMediaKindResolver,
  groupSubtitleFilesBySong,
  isExemptFromRemoval,
  readSongStates,
  songStateChanged,
  toSongState,
  upsertSongState,
  upsertSubtitleFiles,
  type SongState
} from './songState.js';
import { scanVideoLibrary } from './videoScan.js';
import { collectWebDavCandidates, type WebDavScanConnection } from './webdav/index.js';
import { isWordStatsReady, rebuildWordStats } from './wordStats.js';
import { withIndexWriteLock } from './writeLock.js';

export type { IndexRecord } from './batchWriter.js';
export { deleteWebDavConnection } from './songState.js';
export type { SongFile } from './scanner.js';

export {
  WORD_STATS_SCHEMA_VERSION,
  ensureWordStatsSchema,
  invalidateWordStatsMeta,
  isWordStatsReady,
  readWordStatsMetaVersion,
  rebuildWordStats,
  rebuildWordStatsAtPath,
  type WordStatsBuildSummary
} from './wordStats.js';

export {
  WebDavClient,
  WebDavError,
  scanWebDavVideoConnections,
  type WebDavClientOptions,
  type WebDavEntry,
  type WebDavErrorCode,
  type WebDavRange,
  type WebDavRangeResponse,
  type WebDavScanConnection,
  type WebDavVideoScanOutcome
} from './webdav/index.js';

/**
 * 远程曲目目录的公开面（ADR-0042）：类型 + 读助手（桌面端只读连接复用同一份 SQL）。
 */
export {
  REMOTE_LYRIC_STATES,
  deleteRemotePlaylistRow,
  readRemotePlaylistRow,
  readRemotePlaylistSummaries,
  readRemotePlaylistTracks,
  readRemoteTrackRecord,
  readRemoteTrackRecords,
  type DeleteRemotePlaylistResult,
  type RemoteLyricState,
  type RemotePlaylistMeta,
  type RemotePlaylistRecord,
  type RemotePlaylistSummary,
  type RemoteTrackInput,
  type RemoteTrackRecord
} from './remote.js';

/**
 * 索引库文件级跨进程写锁（ADR-0038 决策 1 的跨进程层）。
 */
export {
  IndexWriteLockedError,
  forceReleaseIndexLockForOwnProcess,
  indexLockFilePath,
  isIndexWriteLockedError,
  withIndexWriteLock,
  type IndexLockRecord,
  type IndexWriteMode
} from './writeLock.js';

export interface IndexRunSummary {
  scannedSongs: number;
  indexedSongs: number;
  skippedSongs: number;
  removedSongs: number;
  failedSongs: number;
  /** 本轮不可用的扫描根（ADR-0016）：这些根下的删除判定被豁免。 */
  unavailableDirs?: string[];
  /** 本轮不可用的 WebDAV 媒体来源。 */
  unavailableMediaSourceIds?: string[];
  /** 本轮不可用的 WebDAV 文本来源。 */
  unavailableTextSourceIds?: string[];
}

export interface LibraryChangeCheckResult {
  hasChanges: boolean;
  scannedSongs: number;
  changedSongs: number;
  removedSongs: number;
}

/**
 * 扫描并配对歌曲（文件系统阶段，见 scanner.ts）。容忍不可用根：
 * 不可访问的根会被跳过并 warn，而不是让整轮扫描失败。
 */
export async function scanSongFiles(args: ScanOptions): Promise<SongFile[]> {
  const { audioDirs, lyricsDirs, videoDirs, subtitleDirs } = normalizeScanArgs(args);
  return walkAndPair(audioDirs, lyricsDirs, videoDirs, subtitleDirs);
}

export interface Indexer {
  rebuild(): Promise<void>;
  index(): Promise<IndexRunSummary>;
  detectChanges(): Promise<LibraryChangeCheckResult>;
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
  /** Multi-folder audio directories. */
  audioDirs: string[];
  /** Multi-folder lyrics directories (defaults to audioDirs). */
  lyricsDirs?: string[];
  /**
   * 视频目录（ADR-0027 §4）：其下查视频（`.mkv` / `.mp4`）与同目录树的外挂字幕（`.ass` / `.srt`）。
   */
  videoDirs?: string[];
  /** 独立字幕文件夹；缺省 `[]`。视频同目录字幕由扫描器兜底。 */
  subtitleDirs?: string[];
  /** WebDAV 连接（视频根 / 字幕根；凭据只在调用方内存中，indexer 不读取 safeStorage）。 */
  webdavConnections?: WebDavScanConnection[];
  /** 远端字幕缓存目录；缺省为索引库同目录的 `webdav-cache`。 */
  webdavCacheDir?: string;
  analyzer?: NlpAnalyzer;
  /** 日语分词词典选择（ADR-0020）。仅在未显式传 `analyzer` 时生效。 */
  jaDictKind?: string;
  /** 中文分词词典选择（ADR-0057）：`cc-cedict` / `jieba`。仅在未显式传 `analyzer` 时生效。 */
  zhDictKind?: string;
  /** 可选：本次索引可用的语言集合；缺省时按 `dictDir` + `jaDictKind` 现场探测。 */
  availableLanguages?: ReadonlySet<import('@okashi/nlp').LanguageCode>;
  /** 文件系统 stat 池上限（扫描阶段，ADR-0016）。默认 1。 */
  scanConcurrency?: number;
  /** LRC 读取与解析池上限（昂贵处理阶段，ADR-0016）。默认 1。 */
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
  onIndexProgress?: SqliteIndexerOptions['onRebuildProgress'];
}

export class SqliteIndexer implements Indexer {
  private readonly dbPath: string;
  private readonly audioDirs: string[];
  private readonly lyricsDirs: string[];
  private readonly videoDirs: string[];
  private readonly subtitleDirs: string[];
  private readonly webdavConnections: WebDavScanConnection[];
  private readonly webdavCacheDir: string;
  private readonly analyzer: NlpAnalyzer;
  private readonly jaDictKind: string;
  private readonly zhDictKind: string;
  private readonly availableLanguages?: SqliteIndexerOptions['availableLanguages'];
  private readonly scanConcurrency: number;
  private readonly processConcurrency: number;
  private readonly commitEverySongs: number;
  private readonly onRebuildProgress?: SqliteIndexerOptions['onRebuildProgress'];
  private readonly onIndexProgress?: SqliteIndexerOptions['onIndexProgress'];
  private readonly resolveMediaKind = createMediaKindResolver();

  constructor(options: SqliteIndexerOptions) {
    this.dbPath = options.dbPath;

    this.audioDirs = (options.audioDirs ?? []).map((dir) => dir.trim()).filter((dir) => dir.length > 0);
    const cleanedLyricsDirs = (options.lyricsDirs ?? []).map((dir) => dir.trim()).filter((dir) => dir.length > 0);
    this.lyricsDirs = cleanedLyricsDirs.length > 0 ? cleanedLyricsDirs : [...this.audioDirs];
    this.videoDirs = (options.videoDirs ?? []).map((dir) => dir.trim()).filter((dir) => dir.length > 0);
    this.subtitleDirs = (options.subtitleDirs ?? []).map((dir) => dir.trim()).filter((dir) => dir.length > 0);
    this.webdavConnections = options.webdavConnections ?? [];
    this.webdavCacheDir = options.webdavCacheDir ?? path.join(path.dirname(this.dbPath), 'webdav-cache');

    const analyzerOptions = options.analyzer
      ? null
      : (() => {
          const dictPaths = resolveDictPaths();
          return {
            dictDir: dictPaths.dictDir,
            userDictDir: dictPaths.userDictDir,
            jaDictKind: options.jaDictKind,
            zhDictKind: options.zhDictKind
          };
        })();
    this.analyzer = options.analyzer ?? new LinderaAnalyzer(analyzerOptions ?? undefined);
    this.jaDictKind = options.jaDictKind ?? DEFAULT_JA_DICT_KIND;
    this.zhDictKind = options.zhDictKind ?? DEFAULT_ZH_DICT_KIND;
    this.availableLanguages = options.availableLanguages;
    this.scanConcurrency = Math.max(1, options.scanConcurrency ?? 1);
    this.processConcurrency = Math.max(1, options.processConcurrency ?? 1);
    this.commitEverySongs = Math.max(1, options.commitEverySongs ?? 100);
    this.onRebuildProgress = options.onRebuildProgress;
    this.onIndexProgress = options.onIndexProgress;
  }

  /**
   * 公开写入口一律先取**跨进程写锁**（`writeLock.ts`），再进各自的原实现。
   */
  async rebuild(): Promise<void> {
    const outcome = await this.runScan();
    await withIndexWriteLock(this.dbPath, 'rebuild', () => this.rebuildFromScan(outcome));
  }

  private async rebuildFromScan(outcome: ScanOutcome): Promise<void> {
    const songs = outcome.songs.map(toSongState);
    const subtitleFilesBySongId = groupSubtitleFilesBySong(outcome);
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
      ensureIndexSchema(db);
      applyPerformancePragmas(db);

      const existingStates = readSongStates(db, this.resolveMediaKind);
      const rescannedSongIds = new Set(songs.map((song) => song.songId));
      const protectedSongIds = [...existingStates.values()]
        .filter((state) => !rescannedSongIds.has(state.songId))
        .filter((state) =>
          isExemptFromRemoval(
            state,
            outcome.unavailableDirs,
            outcome.unavailableMediaSourceIds,
            outcome.unavailableTextSourceIds
          )
        )
        .map((state) => state.songId);

      db.exec('BEGIN TRANSACTION;');
      try {
        if (protectedSongIds.length === 0) {
          db.exec('DELETE FROM lyric_tokens;');
          db.exec('DELETE FROM song_lyrics;');
          db.exec('DELETE FROM song_state;');
          db.exec('DELETE FROM song_subtitles;');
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
          db.exec('DELETE FROM song_subtitles WHERE song_id NOT IN (SELECT song_id FROM rebuild_protected_ids);');
          db.exec('DROP TABLE rebuild_protected_ids;');
        }
        db.exec('COMMIT;');
      } catch (error) {
        db.exec('ROLLBACK;');
        throw error;
      }

      for (let i = 0; i < songs.length; i += this.commitEverySongs) {
        const batch = songs.slice(i, i + this.commitEverySongs);
        const preparedBatch = await prepareBatchForCommit(db, batch, outcome.circuit, {
          processConcurrency: this.processConcurrency,
          jaDictKind: this.jaDictKind,
          zhDictKind: this.zhDictKind
        });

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
              console.warn(`Lyrics warning (${prepared.song.songId}): ignored ${warningParts.join(', ')}`);
            }

            upsertWithDb(db, prepared.records);
            const previous = existingStates.get(prepared.song.songId);
            upsertSongState(db, {
              ...prepared.song,
              durationSec: previous?.durationSec ?? prepared.song.durationSec,
              firstSeenAt: previous?.firstSeenAt ?? 0
            });
            upsertSubtitleFiles(db, prepared.song.songId, subtitleFilesBySongId.get(prepared.song.songId) ?? []);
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

      pruneTranslationTokens(db);

      this.onRebuildProgress?.({
        totalSongs,
        processedSongs,
        failedSongs,
        completed: false,
        message: '正在重建词频统计'
      });
      rebuildWordStats(db);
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
    this.onIndexProgress?.({
      totalSongs: 0,
      processedSongs: 0,
      failedSongs: 0,
      completed: false,
      message: '正在扫描媒体目录...'
    });
    const outcome = await this.runScan();
    return withIndexWriteLock(this.dbPath, 'index', () => this.indexFromScan(outcome));
  }

  /**
   * 仅扫描并只读比对 `song_state`，不取写锁、不改 schema、不写库（用于启动前判断是否需要弹增量索引）。
   */
  async detectChanges(): Promise<LibraryChangeCheckResult> {
    const outcome = await this.runScan();
    const songs = outcome.songs.map(toSongState);

    if (!existsSync(this.dbPath)) {
      return {
        hasChanges: songs.length > 0,
        scannedSongs: songs.length,
        changedSongs: songs.length,
        removedSongs: 0
      };
    }

    try {
      const db = new Database(this.dbPath, { readonly: true });
      try {
        const hasSongStateTable = db
          .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'song_state'")
          .get();
        if (!hasSongStateTable) {
          return {
            hasChanges: songs.length > 0,
            scannedSongs: songs.length,
            changedSongs: songs.length,
            removedSongs: 0
          };
        }
        const previousState = readSongStates(db, this.resolveMediaKind);
        const { changedSongs, removedSongIds } = this.diffScannedSongs(previousState, songs, outcome);
        return {
          hasChanges: changedSongs.length > 0 || removedSongIds.length > 0,
          scannedSongs: songs.length,
          changedSongs: changedSongs.length,
          removedSongs: removedSongIds.length
        };
      } finally {
        db.close();
      }
    } catch {
      return {
        hasChanges: true,
        scannedSongs: songs.length,
        changedSongs: songs.length,
        removedSongs: 0
      };
    }
  }

  private diffScannedSongs(
    previousState: Map<string, SongState>,
    songs: SongState[],
    outcome: ScanOutcome
  ): { changedSongs: SongState[]; removedSongIds: string[] } {
    const currentState = new Map<string, SongState>();
    for (const song of songs) {
      currentState.set(song.songId, song);
    }

    const removedSongIds = [...previousState.keys()].filter((songId) => {
      if (currentState.has(songId)) {
        return false;
      }
      return !isExemptFromRemoval(
        previousState.get(songId)!,
        outcome.unavailableDirs,
        outcome.unavailableMediaSourceIds,
        outcome.unavailableTextSourceIds
      );
    });

    const changedSongs: SongState[] = [];
    for (const song of songs) {
      const prev = previousState.get(song.songId);
      if (songStateChanged(prev, song)) {
        changedSongs.push(song);
      }
    }

    return { changedSongs, removedSongIds };
  }

  private async indexFromScan(outcome: ScanOutcome): Promise<IndexRunSummary> {
    const songs = outcome.songs.map(toSongState);
    const subtitleFilesBySongId = groupSubtitleFilesBySong(outcome);

    const db = new Database(this.dbPath);
    try {
      ensureIndexSchema(db);
      applyPerformancePragmas(db);

      const previousState = readSongStates(db, this.resolveMediaKind);
      const { changedSongs, removedSongIds } = this.diffScannedSongs(previousState, songs, outcome);

      const totalSongs = songs.length;
      const unchangedSongs = songs.length - changedSongs.length;
      let processedSongs = unchangedSongs;
      let indexedSongs = 0;
      let failedSongs = 0;

      this.onIndexProgress?.({
        totalSongs,
        processedSongs,
        failedSongs: 0,
        completed: false,
        message: changedSongs.length > 0 ? '开始增量索引' : '正在更新索引'
      });

      const deleteSongLyrics = db.prepare('DELETE FROM song_lyrics WHERE song_id = ?;');
      const deleteLyricTokens = db.prepare(`
        DELETE FROM lyric_tokens
        WHERE lyric_id IN (
          SELECT id FROM song_lyrics WHERE song_id = ?
        );
      `);
      const deleteSongState = db.prepare('DELETE FROM song_state WHERE song_id = ?;');
      const deleteSubtitleFiles = db.prepare('DELETE FROM song_subtitles WHERE song_id = ?;');

      if (removedSongIds.length > 0) {
        db.exec('BEGIN TRANSACTION;');
        try {
          for (const songId of removedSongIds) {
            deleteLyricTokens.run(songId);
            deleteSongLyrics.run(songId);
            deleteSongState.run(songId);
            deleteSubtitleFiles.run(songId);
          }
          db.exec('COMMIT;');
        } catch (error) {
          db.exec('ROLLBACK;');
          throw error;
        }
      }

      for (let i = 0; i < changedSongs.length; i += this.commitEverySongs) {
        const batch = changedSongs.slice(i, i + this.commitEverySongs);
        const preparedBatch = await prepareBatchForCommit(db, batch, outcome.circuit, {
          processConcurrency: this.processConcurrency,
          jaDictKind: this.jaDictKind,
          zhDictKind: this.zhDictKind
        });

        db.exec('BEGIN TRANSACTION;');
        try {
          for (const prepared of preparedBatch) {
            deleteLyricTokens.run(prepared.song.songId);
            deleteSongLyrics.run(prepared.song.songId);
            deleteSubtitleFiles.run(prepared.song.songId);
            if (!prepared.ok) {
              console.warn(`Index failed (${prepared.song.songId}): ${prepared.errorMessage}`);
              failedSongs += 1;
              processedSongs += 1;
              this.onIndexProgress?.({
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
              console.warn(`Lyrics warning (${prepared.song.songId}): ignored ${warningParts.join(', ')}`);
            }

            upsertWithDb(db, prepared.records);
            const previous = previousState.get(prepared.song.songId);
            const audioUnchanged =
              previous !== undefined &&
              previous.mediaPath === prepared.song.mediaPath &&
              previous.mediaMtimeMs === prepared.song.mediaMtimeMs &&
              previous.fileSizeBytes === prepared.song.fileSizeBytes;
            upsertSongState(
              db,
              audioUnchanged ? { ...prepared.song, durationSec: previous.durationSec } : prepared.song,
              { preserveMetadata: audioUnchanged }
            );
            upsertSubtitleFiles(db, prepared.song.songId, subtitleFilesBySongId.get(prepared.song.songId) ?? []);
            indexedSongs += 1;
            processedSongs += 1;
            this.onIndexProgress?.({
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

      const prunedTranslationTokens = pruneTranslationTokens(db);
      if (indexedSongs > 0 || removedSongIds.length > 0 || prunedTranslationTokens > 0 || !isWordStatsReady(db)) {
        this.onIndexProgress?.({
          totalSongs,
          processedSongs,
          failedSongs,
          completed: false,
          message: '正在更新词频统计'
        });
        rebuildWordStats(db);
      }

      this.onIndexProgress?.({
        totalSongs,
        processedSongs,
        failedSongs,
        completed: true,
        message: '索引完成'
      });

      return {
        scannedSongs: songs.length,
        indexedSongs,
        skippedSongs: songs.length - changedSongs.length,
        removedSongs: removedSongIds.length,
        failedSongs,
        unavailableDirs: outcome.unavailableDirs,
        unavailableMediaSourceIds: outcome.unavailableMediaSourceIds,
        unavailableTextSourceIds: outcome.unavailableTextSourceIds
      };
    } finally {
      db.close();
    }
  }

  async upsert(records: IndexRecord[]): Promise<void> {
    if (records.length === 0) {
      return;
    }

    await withIndexWriteLock(this.dbPath, 'upsert', () => this.upsertUnlocked(records));
  }

  private async upsertUnlocked(records: IndexRecord[]): Promise<void> {
    const db = new Database(this.dbPath);
    try {
      ensureIndexSchema(db);
      applyPerformancePragmas(db);
      upsertWithDb(db, records);
    } finally {
      db.close();
    }
  }

  /**
   * 两阶段扫描的阶段一（ADR-0016）：串行遍历 + 受限 stat（scanner.ts）。
   */
  private async runScan(): Promise<ScanOutcome> {
    const activeWebDavConnections = this.webdavConnections.filter((connection) =>
      connection.roots.some((root) => root.enabled)
    );
    const hasWebDavConnections = activeWebDavConnections.length > 0;
    const local = await scanLibrary({
      audioDirs: this.audioDirs,
      lyricsDirs: this.lyricsDirs,
      videoDirs: this.videoDirs,
      subtitleDirs: this.subtitleDirs,
      statConcurrency: this.scanConcurrency,
      deferVideoStats: hasWebDavConnections
    });
    const remote = hasWebDavConnections
      ? await collectWebDavCandidates({
          connections: activeWebDavConnections,
          concurrency: this.scanConcurrency > 1 ? this.scanConcurrency : 6,
          subtitleRankOffset: this.subtitleDirs.length
        })
      : {
          videos: [],
          subtitles: [],
          unavailableMediaConnectionIds: [],
          unavailableTextConnectionIds: []
        };
    const video = hasWebDavConnections
      ? await scanVideoLibrary({
          localVideos: local.videoCandidates,
          localSubtitles: local.subtitleCandidates,
          remoteVideos: remote.videos,
          remoteSubtitles: remote.subtitles,
          cacheDir: this.webdavCacheDir,
          circuit: local.circuit
        })
      : {
          songs: local.songs.filter((song) => song.mediaKind === 'video'),
          subtitleFiles: local.subtitleFiles,
          unavailableDirs: local.unavailableDirs,
          unavailableMediaSourceIds: [] as string[],
          unavailableTextSourceIds: [] as string[]
        };
    const songs = [...local.songs.filter((song) => song.mediaKind === 'audio'), ...video.songs].sort((left, right) =>
      left.songId.localeCompare(right.songId)
    );
    const outcome: ScanOutcome = {
      songs,
      unavailableDirs: [...new Set([...local.unavailableDirs, ...video.unavailableDirs])],
      unavailableMediaSourceIds: [
        ...new Set([...remote.unavailableMediaConnectionIds, ...video.unavailableMediaSourceIds])
      ],
      unavailableTextSourceIds: [
        ...new Set([...remote.unavailableTextConnectionIds, ...video.unavailableTextSourceIds])
      ],
      circuit: local.circuit,
      subtitleFiles: video.subtitleFiles,
      videoCandidates: local.videoCandidates,
      subtitleCandidates: local.subtitleCandidates
    };
    if (outcome.unavailableDirs.length > 0) {
      console.warn(`[scan] 以下目录本轮不可用，已跳过其删除判定：${outcome.unavailableDirs.join(', ')}`);
    }
    if (outcome.unavailableMediaSourceIds.length > 0) {
      console.warn(`[scan] 以下 WebDAV 媒体连接本轮不可用：${outcome.unavailableMediaSourceIds.join(', ')}`);
    }
    if (outcome.unavailableTextSourceIds.length > 0) {
      console.warn(`[scan] 以下 WebDAV 文本连接本轮不可用：${outcome.unavailableTextSourceIds.join(', ')}`);
    }
    return outcome;
  }

  async backfillDurations(options?: {
    onProgress?: (filled: number, total: number, currentSongId?: string) => void;
    concurrency?: number;
    chunkSize?: number;
  }): Promise<{ filled: number; failed: number; total: number }> {
    return withIndexWriteLock(this.dbPath, 'backfill-durations', () => runBackfillDurations(this.dbPath, options));
  }

  async enrichTokens(options?: {
    onProgress?: (processed: number, total: number, currentKey?: string) => void;
    chunkSize?: number;
  }): Promise<{ enriched: number; failed: number; total: number }> {
    return withIndexWriteLock(this.dbPath, 'enrich-tokens', () =>
      runEnrichTokens(
        this.dbPath,
        {
          analyzer: this.analyzer,
          jaDictKind: this.jaDictKind,
          zhDictKind: this.zhDictKind,
          availableLanguages: this.availableLanguages
        },
        options
      )
    );
  }

  /** 远程曲目目录的写入方法（ADR-0042）。 */
  async upsertRemotePlaylist(meta: RemotePlaylistMeta): Promise<number> {
    return withIndexWriteLock(this.dbPath, 'remote-sync', async () => {
      const db = new Database(this.dbPath);
      try {
        ensureIndexSchema(db);
        applyPerformancePragmas(db);
        return upsertRemotePlaylistRow(db, meta, Date.now());
      } finally {
        db.close();
      }
    });
  }

  /** 逐曲 upsert（返回派生的 `remote:` songId）。 */
  async upsertRemoteTrack(track: RemoteTrackInput): Promise<string> {
    return withIndexWriteLock(this.dbPath, 'remote-sync', async () => {
      const db = new Database(this.dbPath);
      try {
        ensureIndexSchema(db);
        applyPerformancePragmas(db);
        return upsertRemoteTrackRow(db, track, Date.now());
      } finally {
        db.close();
      }
    });
  }

  /** 投影单曲歌词（幂等：已有投影且未 force 时跳过；无歌词 / 无时间轴状态不投影）。 */
  async projectRemoteTrack(songId: string, options?: { force?: boolean }): Promise<boolean> {
    return withIndexWriteLock(this.dbPath, 'remote-project', async () => {
      const db = new Database(this.dbPath);
      try {
        ensureIndexSchema(db);
        applyPerformancePragmas(db);
        const hadProjection = hasLyricsProjection(db, songId);
        const projected = this.projectRemoteTrackUnlocked(db, songId, options?.force ?? false);
        const hasProjection = hasLyricsProjection(db, songId);
        if (projected || hadProjection !== hasProjection || !isWordStatsReady(db)) {
          rebuildWordStats(db);
        }
        return projected;
      } finally {
        db.close();
      }
    });
  }

  /** 收敛式重投影（ADR-0042 决策 7）。 */
  async reprojectRemoteLyrics(): Promise<{ projected: number; total: number }> {
    return withIndexWriteLock(this.dbPath, 'remote-project', async () => {
      const db = new Database(this.dbPath);
      try {
        ensureIndexSchema(db);
        applyPerformancePragmas(db);
        const rows = listRemoteTracksMissingProjection(db);
        let projected = 0;
        const run = db.transaction(() => {
          for (const row of rows) {
            if (this.projectRemoteTrackUnlocked(db, row.songId, false)) {
              projected += 1;
            }
          }
        });
        run.immediate();
        if (projected > 0 || !isWordStatsReady(db)) {
          rebuildWordStats(db);
        }
        return { projected, total: rows.length };
      } finally {
        db.close();
      }
    });
  }

  /** 落定歌单成员与顺序；清理孤儿（不属任何歌单且无本地链接）的曲目行与投影。 */
  async finalizeRemotePlaylist(playlistRowId: number, songIds: string[]): Promise<{ pruned: string[] }> {
    return withIndexWriteLock(this.dbPath, 'remote-sync', async () => {
      const db = new Database(this.dbPath);
      try {
        ensureIndexSchema(db);
        applyPerformancePragmas(db);
        let pruned: string[] = [];
        const run = db.transaction(() => {
          replaceRemotePlaylistTracks(db, playlistRowId, songIds);
          pruned = findOrphanRemoteSongIds(db);
          if (pruned.length > 0) {
            deleteLyricsForSongIds(db, pruned);
            deleteRemoteTrackRows(db, pruned);
          }
        });
        run();
        if (pruned.length > 0 || !isWordStatsReady(db)) {
          rebuildWordStats(db);
        }
        return { pruned };
      } finally {
        db.close();
      }
    });
  }

  private projectRemoteTrackUnlocked(db: Database.Database, songId: string, force: boolean): boolean {
    const record = readRemoteTrackRecord(db, songId);
    if (!record || record.lyricState !== 'ok') {
      return false;
    }
    const lrc = record.lyricLrc;
    if (!lrc || lrc.trim().length === 0) {
      return false;
    }

    const existing = hasLyricsProjection(db, songId);
    if (existing && !force) {
      return false;
    }
    if (existing) {
      deleteLyricsForSongIds(db, [songId]);
    }

    const parsed = parseLrcWithStats(lrc, songId);
    const lines = parsed.lines
      .filter((line) => line.rawText.trim().length > 0)
      .map((line) => ({
        time: line.time,
        rawText: line.rawText,
        endTime: null as number | null
      }));
    if (lines.length === 0) {
      return false;
    }

    const primaryLines = classifyTimedLyricLines(lines).text;
    const context: LanguageContext = {
      songPrimary: detectSongPrimaryLanguage(primaryLines.map((line) => line.rawText))
    };
    const routes = lines.map((line) => detectLanguage(line.rawText, context));
    const keys = lines.map((line, index) => {
      const route = routes[index];
      if (!isIndexedNlpLanguage(route)) {
        return '';
      }
      return lineTokenKey(line.rawText, route, dictKindForRoute(route, this.jaDictKind, this.zhDictKind));
    });
    const cache = readLineTokenCache(
      db,
      keys.filter((key) => key.length > 0)
    );
    const tokensPerLine = lines.map((line, index) => {
      const key = keys[index];
      if (!key) {
        return [] as Token[];
      }
      const cached = cache.get(key);
      if (cached) {
        return cached;
      }
      return routes[index] === DEFAULT_ROUTE_LANGUAGE ? tokenizeFallback(line.rawText, context) : ([] as Token[]);
    });

    const { records } = buildRecordsFromTokens(songId, lines, tokensPerLine);
    upsertWithDb(db, records);
    return true;
  }
}
