import {
  DEFAULT_ROUTE_LANGUAGE,
  MEDIA_KINDS,
  classifyStoredLyricLines,
  classifyTimedLyricLines,
  isExternalAudioSourceId,
  isLyricToken,
  isMediaKind,
  isIndexedNlpLanguage,
  mediaKindOfSongId,
  migrateIndexSchemaIdentifiers,
  timedLyricGroupKey,
  type MediaKind,
  type StoredLyricLineLike
} from '@okashi/core';
import fsPromises from 'node:fs/promises';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { NlpAnalyzer, Token, LanguageCode, LanguageContext } from '@okashi/nlp';
import {
  DEFAULT_JA_DICT_KIND,
  DEFAULT_ZH_DICT_KIND,
  ENGLISH_TOKENIZER_ENGINE_ID,
  LinderaAnalyzer,
  inspectInstalledLanguages,
  tokenizeFallback,
  detectLanguage,
  detectSongPrimaryLanguage,
  resolveDictPaths
} from '@okashi/nlp';
import { decodeSubtitleBuffer, detectSubtitleFormat, parseLrcWithStats, parseSubtitle } from '@okashi/lyric-parser';
import { withIndexWriteLock } from './writeLock.js';
import {
  deleteLyricsForSongIds,
  deleteRemoteTrackRows,
  ensureRemoteSchema,
  findOrphanRemoteSongIds,
  hasLyricsProjection,
  listRemoteTracksMissingProjection,
  markRemoteTrackDownloadedRow,
  readRemoteTrackRecord,
  replaceRemotePlaylistTracks,
  upsertRemotePlaylistRow,
  upsertRemoteTrackRow,
  type RemotePlaylistMeta,
  type RemoteTrackInput
} from './remote.js';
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
  type SongFile,
  type SubtitleFileRecord
} from './scanner.js';
import { collectWebDavCandidates, type WebDavScanConnection } from './webdav/index.js';
import { scanVideoLibrary } from './videoScan.js';
import { ensureWordStatsSchema, invalidateWordStatsMeta, isWordStatsReady, rebuildWordStats } from './wordStats.js';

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

export type { SongFile } from './scanner.js';

/**
 * 远程曲目目录的公开面（ADR-0042）：类型 + 读助手（桌面端只读连接复用同一份 SQL）。
 * 写路径以 `SqliteIndexer` 的方法为主；用户数据表的行级删除助手因 main 侧短写需要单独导出，
 * 由调用方持有事务与写锁。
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
 * 索引库文件级跨进程写锁（ADR-0038 决策 1 的跨进程层）。协议只有一份实现（`writeLock.ts`），
 * 这里只是把它作为包的公开面透出：
 * - `IndexWriteLockedError` / `isIndexWriteLockedError`：拒绝的形状（**不得被吞成"没有变更"**）；
 * - `indexLockFilePath`：锁路径的唯一派生规则（消费方只读路径，不复制协议）；
 * - `forceReleaseIndexLockForOwnProcess`：桌面端取消 worker 后的自有锁回收。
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

/**
 * 行文本 → 缓存 key：引擎版本前缀 + 词典标识 + 路由结果 + trim + NFC
 * （ADR-0007 两阶段入库的持久缓存地址）。
 * 前缀使引擎切换（0.8.0 sudachi→lindera，ADR-0008）后旧缓存自动失效；
 * 0.9.2 起 key 含路由结果（ADR-0010：同一行文本在不同歌曲主语种下路由可能不同）；
 * v7：未知词保留 unk.def 真实词性（嗤→名詞-一般）+ 用户词典，token 映射口径变化；
 * v8：字段映射改为按词典 schema 定位，并纳入日语分词词典标识（ADR-0020）；
 * v9：引擎升级 lindera 5.0.1 → 6.2.0（未知词长度梯默认开启 + 词典格式 v2，
 *     OOV 汉字/假名连续段可被合并为多字词），token 产出与 v5 不再逐位一致。
 * v10-mixed：Token.lang 改为词元自身语言；非英语行的纯拉丁段改走英语分析器。
 *     旧 key 会把整行 ja token 灌回，必须整体失效；非 en 行同时依赖英语分析器版本。
 */
const LINE_TOKEN_KEY_PREFIX = 'lindera-v9:v10-mixed:';

/**
 * 行分词缓存键。以下部分必须齐备：
 *   - 版本前缀：引擎或映射口径变化时自增，使旧缓存自动失效（v8 → v9 是引擎
 *     6.x 升级，ADR-0008；v7 → v8 是 schema-driven 字段映射，ADR-0020）；
 *   - 路由：同一行文本在不同歌曲主语种下路由可能不同（ADR-0010）；
 *   - **分词词典标识**：换词典会改变切分与 base/reading，而 `rebuild` 并**不清理**
 *     `line_token_cache`（只清 lyric_tokens/song_lyrics/song_state）。键里不带词典标识
 *     的话，换词典后 index 阶段会命中旧词典写入的真 token 并当作自己的结果入库。
 *     ja / zh 各用自己选中的词典 id，ko 固定 `ko-dic`，en 固定英语 engine id（ADR-0057 / ADR-0063）；
 *   - **英语分析器版本**：非英语行的纯拉丁段也走 `analyzeEnglish()`，英语口径变化必须
 *     让这些行一起失效，否则混合行会继续命中旧英语 token。
 */
function lineTokenKey(text: string, route: LanguageCode | null, dictKind: string): string {
  return (
    LINE_TOKEN_KEY_PREFIX +
    dictKind +
    ':' +
    (route ?? 'x') +
    ':' +
    ENGLISH_TOKENIZER_ENGINE_ID +
    ':' +
    text.trim().normalize('NFC')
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
  /**
   * 该行的**自带结束时间**（秒）。只有字幕来源才有 —— `.lrc` 格式没有结束时间，
   * 音频行一律 `undefined`（入库为 NULL），音频侧的"下一行 − 0.2s"推断因此保持不变。
   *
   * 一行内的**每一条记录**都带同一个值（含 `base:''` 的哨兵行与各 token 行）：
   * `upsertWithDb` 取 `first.endTime`，这样不必依赖"哨兵一定是第一条"这一隐式不变量。
   */
  endTime?: number | null;
}

interface SongState extends ScannedSong {
  modifiedAtMs: number;
  durationSec: number;
  /**
   * 首次入库时间（毫秒时间戳）——「默认排序」（入库顺序）的排序键。
   *
   * 只在**首次 INSERT** 时取 `Date.now()`；重复 upsert 不改写它，`rebuild` 靠 `readSongStates`
   * 读回并回填（同 `durationSec` 的跨重建保留做法）。扫描产物恒为 `0`（未知），由
   * `upsertSongState` 在写库时补成 `Date.now()`。
   */
  firstSeenAt: number;
}

function toSongState(song: ScannedSong): SongState {
  return { ...song, modifiedAtMs: song.mediaMtimeMs, durationSec: 0, firstSeenAt: 0 };
}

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

/**
 * 按视频条目归组本轮扫到的字幕源（含落选者），供 `song_subtitles` 落库。
 */
function groupSubtitleFilesBySong(outcome: ScanOutcome): Map<string, SubtitleFileRecord[]> {
  const grouped = new Map<string, SubtitleFileRecord[]>();
  for (const source of outcome.subtitleFiles) {
    const list = grouped.get(source.songId) ?? [];
    list.push(source);
    grouped.set(source.songId, list);
  }
  return grouped;
}

type StoredLyricRoleRow = StoredLyricLineLike;

const TRANSLATION_TOKEN_DELETE_CHUNK_SIZE = 500;

/**
 * 历史数据收敛：删除所有明确判为译文的 `song_lyrics` 行的 token，保留行本身。
 *
 * 清理与阶段一、enrich 共用 `classifyStoredLyricLines`，因此不会按文本内容跨行误判；
 * 删除前先完整计算 id 集合，分块 DELETE 以避开 SQLite 变量上限。调用方必须已经持有
 * 索引写连接（以及对应的写锁）；本函数自身开启短事务，可安全重复执行。
 */
function pruneTranslationTokens(db: Database.Database): number {
  const rows = db
    .prepare(
      `SELECT id, song_id AS songId, timestamp AS time, original_text AS rawText
       FROM song_lyrics
       ORDER BY song_id ASC, id ASC`
    )
    .all() as StoredLyricRoleRow[];
  if (rows.length === 0) {
    return 0;
  }

  const translationIds = classifyStoredLyricLines(rows).translation.map((row) => row.id);
  if (translationIds.length === 0) {
    return 0;
  }

  let deleted = 0;
  const run = db.transaction(() => {
    for (let i = 0; i < translationIds.length; i += TRANSLATION_TOKEN_DELETE_CHUNK_SIZE) {
      const chunk = translationIds.slice(i, i + TRANSLATION_TOKEN_DELETE_CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(', ');
      const result = db.prepare(`DELETE FROM lyric_tokens WHERE lyric_id IN (${placeholders})`).run(...chunk);
      deleted += result.changes;
    }
  });
  run();
  return deleted;
}

/**
 * 删除豁免（ADR-0016，借鉴 SPlayer-Next unavailable_dirs 语义）：
 * 条目的 lrc 或 audio 路径落在任一不可用根下时，本轮不得判删除。
 * 视频条目的语义不变：`textPath` 是字幕、`mediaPath` 是视频（ADR-0027 §3 的列名重载）。
 */
function isExemptFromRemoval(
  song: Pick<SongState, 'textPath' | 'mediaPath' | 'sourceId' | 'textSourceId'>,
  unavailableDirs: string[],
  unavailableMediaSourceIds: string[],
  unavailableTextSourceIds: string[]
): boolean {
  const mediaUnavailable = isExternalAudioSourceId(song.sourceId)
    ? false
    : song.sourceId
      ? unavailableMediaSourceIds.includes(song.sourceId)
      : unavailableDirs.some((root) => isPathUnderRoot(song.mediaPath, root));
  const textUnavailable = song.textSourceId
    ? unavailableTextSourceIds.includes(song.textSourceId)
    : unavailableDirs.some((root) => isPathUnderRoot(song.textPath, root));
  return mediaUnavailable || textUnavailable;
}

function hasRemoteChangeValidator(
  song: Pick<
    SongState,
    | 'sourceId'
    | 'textSourceId'
    | 'mediaEtag'
    | 'mediaLastModified'
    | 'textEtag'
    | 'textLastModified'
    | 'textContentHash'
  >
): boolean {
  const mediaOk = !song.sourceId || Boolean(song.mediaEtag || song.mediaLastModified);
  // 远端字幕没有 ETag/Last-Modified 时仍以内容哈希作为有效变更判据（缓存键也用它），
  // 否则每轮增量都会把同一份字幕重新下载一次。
  const textOk = !song.textSourceId || Boolean(song.textEtag || song.textLastModified || song.textContentHash);
  return mediaOk && textOk;
}

function songStateChanged(previous: SongState | undefined, current: SongState): boolean {
  if (!previous) {
    return true;
  }
  const previousSourceId = previous.sourceId ?? null;
  const currentSourceId = current.sourceId ?? null;
  const previousTextSourceId = previous.textSourceId ?? null;
  const currentTextSourceId = current.textSourceId ?? null;
  const previousRemoteTextPath = previous.remoteTextPath ?? null;
  const currentRemoteTextPath = current.remoteTextPath ?? null;
  const previousMediaEtag = previous.mediaEtag ?? null;
  const currentMediaEtag = current.mediaEtag ?? null;
  const previousMediaLastModified = previous.mediaLastModified ?? null;
  const currentMediaLastModified = current.mediaLastModified ?? null;
  const previousTextEtag = previous.textEtag ?? null;
  const currentTextEtag = current.textEtag ?? null;
  const previousTextLastModified = previous.textLastModified ?? null;
  const currentTextLastModified = current.textLastModified ?? null;
  const previousTextContentHash = previous.textContentHash ?? null;
  const currentTextContentHash = current.textContentHash ?? null;
  if (
    previous.textMtimeMs !== current.textMtimeMs ||
    previous.mediaMtimeMs !== current.mediaMtimeMs ||
    previous.fileSizeBytes !== current.fileSizeBytes ||
    previous.textPath !== current.textPath ||
    previous.mediaPath !== current.mediaPath ||
    previousSourceId !== currentSourceId ||
    previousTextSourceId !== currentTextSourceId ||
    previousRemoteTextPath !== currentRemoteTextPath ||
    previousMediaEtag !== currentMediaEtag ||
    previousMediaLastModified !== currentMediaLastModified ||
    previousTextEtag !== currentTextEtag ||
    previousTextLastModified !== currentTextLastModified ||
    previousTextContentHash !== currentTextContentHash
  ) {
    return true;
  }
  const isRemoteSource =
    (current.sourceId !== undefined && !isExternalAudioSourceId(current.sourceId)) ||
    current.textSourceId !== undefined;
  return isRemoteSource && !hasRemoteChangeValidator(current);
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
  /**
   * 视频目录（ADR-0027 §4）：其下查视频（`.mkv` / `.mp4`）与同目录树的外挂字幕
   * （`.ass` / `.srt`）。缺省 `[]` = 不扫视频，行为与改动前一致。
   */
  videoDirs?: string[];
  /** 独立字幕文件夹；缺省 `[]`。视频同目录字幕由扫描器兜底。 */
  subtitleDirs?: string[];
  /**
   * WebDAV 连接（视频根 / 字幕根；凭据只在调用方内存中，indexer 不读取 safeStorage）。
   * 缺省/空数组 = 不扫描远端，本地行为不变。零根连接应由调用方过滤后传入。
   */
  webdavConnections?: WebDavScanConnection[];
  /** 远端字幕缓存目录；缺省为索引库同目录的 `webdav-cache`。 */
  webdavCacheDir?: string;
  analyzer?: NlpAnalyzer;
  /**
   * 日语分词词典选择（ADR-0020）。仅在未显式传 `analyzer` 时生效，
   * 用于构造内置分析器；未传则用 `@okashi/nlp` 的默认值（ipadic）。
   */
  jaDictKind?: string;
  /**
   * 中文分词词典选择（ADR-0057）：`cc-cedict` / `jieba`。
   * 仅在未显式传 `analyzer` 时生效；未传则用默认值（cc-cedict）。
   * 同时决定 enrich 的 zh 可用性探测与中文缓存键。
   */
  zhDictKind?: string;
  /**
   * 可选：本次索引可用的语言集合；缺省时按 `dictDir` + `jaDictKind` 现场探测
   * （`inspectInstalledLanguages`，判据是词典目录完整性）。
   *
   * 只影响 `enrichTokens`：不可用语言的行**不分析、不写缓存、不写 token**
   * （缺词典时写进 `line_token_cache` 的 fallback 会被永久烙住 —— `rebuild` 不清该表）。
   * `en`（正则 tokenizer）与 `route === null`（纯符号）不依赖词典，不受本集合约束。
   */
  availableLanguages?: ReadonlySet<LanguageCode>;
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
  private readonly videoDirs: string[];
  private readonly subtitleDirs: string[];
  private readonly webdavConnections: WebDavScanConnection[];
  private readonly webdavCacheDir: string;
  private readonly analyzer: NlpAnalyzer;
  /** 日语分词词典标识，参与行分词缓存键（换词典必须换缓存地址，ADR-0020）。 */
  private readonly jaDictKind: string;
  /** 中文分词词典标识，参与中文行分词缓存键（ADR-0057）。 */
  private readonly zhDictKind: string;
  /**
   * 调用方注入的可用语言集合（缺省 = enrich 现场探测词典目录）。
   * 注入形态给测试与「已知本机词典状态」的调用方用，避免 enrich 依赖磁盘布局。
   */
  private readonly availableLanguages?: ReadonlySet<LanguageCode>;
  private readonly scanConcurrency: number;
  private readonly processConcurrency: number;
  private readonly commitEverySongs: number;
  private readonly onRebuildProgress?: SqliteIndexerOptions['onRebuildProgress'];
  /**
   * `readSongStates` 里遇到非法 `media_kind` 的告警闸门（ADR-0030 N8）。
   * 每个索引器实例只告警一次：非法值会被按 `'audio'` 兜底，但**不允许静默** ——
   * 项目有「静默降级」的历史包袱（见 `docs/glossary.md`），一次性告警是有意的折中。
   */
  private warnedInvalidMediaKind = false;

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

    // 视频目录缺省为空数组：不配视频目录时扫描行为与改动前完全一致（ADR-0027 §6）。
    this.videoDirs = (options.videoDirs ?? []).map((dir) => dir.trim()).filter((dir) => dir.length > 0);
    this.subtitleDirs = (options.subtitleDirs ?? []).map((dir) => dir.trim()).filter((dir) => dir.length > 0);
    this.webdavConnections = options.webdavConnections ?? [];
    this.webdavCacheDir = options.webdavCacheDir ?? path.join(path.dirname(this.dbPath), 'webdav-cache');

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
  }

  /** 行路由对应的分词词典 id：缓存键必须与实际使用的词典同源（ADR-0057）。 */
  private dictKindForRoute(route: LanguageCode | null): string {
    if (route === 'zh') {
      return this.zhDictKind;
    }
    if (route === 'ko') {
      return 'ko-dic';
    }
    if (route === 'en') {
      return ENGLISH_TOKENIZER_ENGINE_ID;
    }
    return this.jaDictKind;
  }

  /**
   * 公开写入口一律先取**跨进程写锁**（`writeLock.ts`），再进各自的原实现。
   *
   * ⚠️ `*Unlocked` 是内部方法：绕过锁直接调用它们会重新打开 2026-10-02 那个双写者事故
   * （两个进程并发跑逐曲 `DELETE + INSERT` 把 `song_lyrics` 写成两倍）。
   * 五个写方法彼此**不调用**（已 grep 核实）⇒ 协议刻意不做同进程重入，真嵌套会响亮失败。
   * 内部的事务形状与语句顺序一字未改。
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
          // 清空不分媒体类型（R4.5）：音频条目与视频条目一次清干净。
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
          // ADR-0016 的豁免同样覆盖 `song_subtitles`（被豁免条目下的字幕源不得被清掉）。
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
              console.warn(`Lyrics warning (${prepared.song.songId}): ignored ${warningParts.join(', ')}`);
            }

            this.upsertWithDb(db, prepared.records);
            const previous = existingStates.get(prepared.song.songId);
            // 跨重建保留：同一行两处**缓存状态**都不得被 rebuild 清零/重置 ——
            // ① `duration_sec`（懒解析的时长缓存，ADR-0011 Phase 1）；
            // ② `first_seen_at`（首次入库时间 =「默认排序」键；清零会让全部曲目挤在同一时刻）。
            this.upsertSongState(db, {
              ...prepared.song,
              durationSec: previous?.durationSec ?? prepared.song.durationSec,
              firstSeenAt: previous?.firstSeenAt ?? 0
            });
            this.upsertSubtitleFiles(db, prepared.song.songId, subtitleFilesBySongId.get(prepared.song.songId) ?? []);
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

      // 防御式收敛：正常路径阶段一已保证译文行零 token；此前被豁免保留的
      // 旧歌曲（or unavailable 根）不会重扫，仍需清掉历史译文 token。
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
    const outcome = await this.runScan();
    return withIndexWriteLock(this.dbPath, 'index', () => this.indexFromScan(outcome));
  }

  private async indexFromScan(outcome: ScanOutcome): Promise<IndexRunSummary> {
    const songs = outcome.songs.map(toSongState);
    const subtitleFilesBySongId = groupSubtitleFilesBySong(outcome);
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
      const deleteSubtitleFiles = db.prepare('DELETE FROM song_subtitles WHERE song_id = ?;');

      if (removedSongIds.length > 0) {
        db.exec('BEGIN TRANSACTION;');
        try {
          for (const songId of removedSongIds) {
            deleteLyricTokens.run(songId);
            deleteSongLyrics.run(songId);
            deleteSongState.run(songId);
            // 视频条目被删时清掉该 songId 的全部字幕源行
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
        const preparedBatch = await this.prepareBatchForCommit(db, batch, outcome.circuit);

        db.exec('BEGIN TRANSACTION;');
        try {
          for (const prepared of preparedBatch) {
            deleteLyricTokens.run(prepared.song.songId);
            deleteSongLyrics.run(prepared.song.songId);
            deleteSubtitleFiles.run(prepared.song.songId);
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
              console.warn(`Lyrics warning (${prepared.song.songId}): ignored ${warningParts.join(', ')}`);
            }

            this.upsertWithDb(db, prepared.records);
            const previous = previousState.get(prepared.song.songId);
            // 音频未变（path + mtime + size）时保留时长缓存（ADR-0011 / ADR-0016）。
            const audioUnchanged =
              previous !== undefined &&
              previous.mediaPath === prepared.song.mediaPath &&
              previous.mediaMtimeMs === prepared.song.mediaMtimeMs &&
              previous.fileSizeBytes === prepared.song.fileSizeBytes;
            this.upsertSongState(
              db,
              audioUnchanged ? { ...prepared.song, durationSec: previous.durationSec } : prepared.song
            );
            this.upsertSubtitleFiles(db, prepared.song.songId, subtitleFilesBySongId.get(prepared.song.songId) ?? []);
            indexedSongs += 1;
          }
          db.exec('COMMIT;');
        } catch (error) {
          db.exec('ROLLBACK;');
          throw error;
        }
      }

      // 历史收敛（ADR-0029/0033）：LRC mtime 未变的歌曲不会进入 changedSongs，
      // 但旧版 enrich 可能已经给它们的译文行写过 token。每轮增量索引固定执行一次
      // 幂等清理，只删译文行的 lyric_tokens，不删 song_lyrics 行。
      const prunedTranslationTokens = pruneTranslationTokens(db);

      if (indexedSongs > 0 || removedSongIds.length > 0 || prunedTranslationTokens > 0 || !isWordStatsReady(db)) {
        rebuildWordStats(db);
      }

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
      // 纯本地扫描时 `scanLibrary` 已经完成配对与 stat；跨来源时把原始候选交给合并层，
      // 由 `scanVideoLibrary` 拿到本地 + 远端全部候选后再统一配对 / stat。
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
    // 纯本地：直接复用 `scanLibrary` 的视频结果，避免再配对 / 再 stat 一遍。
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

  /**
   * 只解析文本文件（不触发分词），按媒体类型分派：
   * - `audio` → `.lrc`（既有 `parseLrcWithStats`，行为零变化）；
   * - `video` → 字幕（`parseSubtitle`），**只取 `role='text'` 的正文轨** ——
   *   译文轨（`role='translation'`）不入库、不进分词（ADR-0029 §4 的红线）。
   *
   * token 在 prepareBatchForCommit 中按行文本查 line_token_cache 或写兜底
   * （两阶段入库，ADR-0007）。共享阶段一的驱动器熔断器：跳闸后快速失败。
   */
  private async parseSongForIndex(
    song: SongState,
    circuit: DriveCircuit
  ): Promise<
    | {
        ok: true;
        song: SongState;
        /**
         * `endTime` 只有字幕来源会填（`.lrc` 没有结束时间，字段缺省）。
         * 形状与 `IndexRecord.endTime` 同一口径，一路带到入库。
         */
        lines: Array<{ time: number; rawText: string; endTime?: number | null }>;
        invalidLineCount: number;
      }
    | { ok: false; song: SongState; errorMessage: string }
  > {
    if (!song.textSourceId && circuit.isTripped(song.textPath)) {
      return { ok: false, song, errorMessage: 'drive circuit open' };
    }
    try {
      const contentBuffer = await fsPromises.readFile(song.textPath);
      if (!song.textSourceId) {
        circuit.recordSuccess(song.textPath);
      }

      if (song.mediaKind === 'video') {
        const format = detectSubtitleFormat(song.textPath);
        if (!format) {
          return { ok: false, song, errorMessage: `unsupported subtitle format: ${song.textPath}` };
        }
        const content = decodeSubtitleBuffer(contentBuffer).text;
        const parsed = parseSubtitle(content, format, { sourcePath: song.textPath });
        return {
          ok: true,
          song,
          lines: parsed.lines
            .filter((line) => line.role === 'text')
            .map((line) => ({
              time: line.time,
              rawText: line.rawText,
              // 字幕**自带**结束时间（ADR-0032）：同时间戳正文轨已在上游合并并取 max。
              // 这里曾把它丢掉，导致下游只能用"下一行 − 0.2s"推断。
              endTime: line.endTime
            })),
          invalidLineCount: parsed.counts.invalid
        };
      }

      const parsed = parseLrcWithStats(contentBuffer.toString('utf8'), song.songId);
      return {
        ok: true,
        song,
        lines: parsed.lines,
        invalidLineCount: parsed.invalidLineCount
      };
    } catch (error) {
      if (!song.textSourceId) {
        circuit.recordFailure(song.textPath);
      }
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
        okParsed.flatMap((parsed) =>
          parsed.lines.flatMap((line) => {
            const route = routeFor(parsed.song.songId, line.rawText);
            if (!isIndexedNlpLanguage(route)) {
              return [];
            }
            const key = lineTokenKey(line.rawText, route, this.dictKindForRoute(route));
            return key ? [key] : [];
          })
        )
      )
    ];
    // 两阶段入库（ADR-0007）：入库期不跑分词引擎。
    // 阶段一从缓存恢复**所有索引语种**（ja / ko / zh / en）的真实 token；缓存未命中时
    // 只有 ja 写兜底 token，其余语种留给 enrich。这样 rebuild 清空 lyric_tokens 后，
    // 已缓存的非日语行不会因为「enrich 只处理未命中 key」而永久丢失 token（ADR-0057 / ADR-0063）。
    const cache = this.readLineTokenCache(db, allKeys);

    return parsedBatch.map((parsed) => {
      if (!parsed.ok) {
        return parsed;
      }
      const context = contextBySong.get(parsed.song.songId) ?? {};
      const tokensPerLine = parsed.lines.map((line) => {
        const route = detectLanguage(line.rawText, context);
        if (!isIndexedNlpLanguage(route)) {
          return [] as Token[];
        }
        const key = lineTokenKey(line.rawText, route, this.dictKindForRoute(route));
        if (!key) {
          return [] as Token[];
        }
        const cached = cache.get(key);
        if (cached) {
          return cached;
        }
        return route === DEFAULT_ROUTE_LANGUAGE ? tokenizeFallback(line.rawText, context) : ([] as Token[]);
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
    lines: Array<{ time: number; rawText: string; endTime?: number | null }>,
    tokenBatches: Token[][]
  ): { records: IndexRecord[]; duplicateTimestampLineCount: number } {
    let duplicateTimestampLineCount = 0;
    const searchableTimestamps = new Set<string>();
    const indexableLines = new Set(classifyTimedLyricLines(lines).text);
    const records: IndexRecord[] = [];
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      // 一行的所有记录带同一个 endTime（含哨兵与各 token 行）：入库取 `first.endTime`，
      // 不依赖"哨兵必为第一条"。`.lrc` 行的 `line.endTime` 为 undefined → 入库为 NULL。
      const endTime = line.endTime ?? null;
      records.push({
        songId,
        lineIndex: index,
        time: line.time,
        base: '',
        surface: '',
        rawText: line.rawText,
        endTime
      });

      const timestampKey = timedLyricGroupKey(line.time);
      if (searchableTimestamps.has(timestampKey)) {
        duplicateTimestampLineCount += 1;
      }

      searchableTimestamps.add(timestampKey);
      if (!indexableLines.has(line)) {
        continue;
      }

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
          lang: token.lang,
          endTime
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

    // media_kind 由 songId 前缀推出（ADR-0027 §1：`video:` 是身份的**唯一**来源），
    // 不从 `IndexRecord` 收字段 —— 这样 `upsert()` 的既有调用方形状不变。
    //
    // `end_sec` 不同：它**推不出来**，只能由解析结果带进来（ADR-0032）。所以它是
    // `IndexRecord` 的字段，与本函数的其他字段一样从 `first` 取。
    const insertLine = db.prepare(`
      INSERT INTO song_lyrics (song_id, timestamp, original_text, media_kind, end_sec)
      VALUES (?, ?, ?, ?, ?)
    `);

    const insertToken = db.prepare(`
      INSERT INTO lyric_tokens (lyric_id, token_index, surface, reading, base_form, pos, lang)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    for (const [, tokenRecords] of lineMap) {
      const first = tokenRecords[0];
      const lineResult = insertLine.run(
        first.songId,
        first.time,
        first.rawText,
        mediaKindOfSongId(first.songId),
        first.endTime ?? null
      );
      const lyricId = Number(lineResult.lastInsertRowid);

      const sortedTokens = tokenRecords
        .filter(
          (tokenRecord) =>
            typeof tokenRecord.tokenIndex === 'number' &&
            isIndexedNlpLanguage(tokenRecord.lang ?? DEFAULT_ROUTE_LANGUAGE) &&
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
          tokenRecord.lang ?? DEFAULT_ROUTE_LANGUAGE
        );
      });
    }
  }

  private readSongStates(db: Database.Database): Map<string, SongState> {
    const rows = db
      .prepare(
        `
          SELECT song_id, text_path, media_path, text_mtime_ms, media_mtime_ms, file_size_bytes, modified_at_ms,
                 duration_sec, first_seen_at, media_kind, source_id, text_source_id, remote_text_path,
                 media_etag, media_last_modified, text_etag, text_last_modified, text_content_hash
          FROM song_state
        `
      )
      .all() as Array<{
      song_id: string;
      text_path: string;
      media_path: string;
      text_mtime_ms: number;
      media_mtime_ms: number;
      file_size_bytes?: number;
      modified_at_ms?: number;
      duration_sec?: number;
      first_seen_at?: number;
      media_kind?: string;
      source_id?: string | null;
      text_source_id?: string | null;
      remote_text_path?: string | null;
      media_etag?: string | null;
      media_last_modified?: string | null;
      text_etag?: string | null;
      text_last_modified?: string | null;
      text_content_hash?: string | null;
    }>;

    const map = new Map<string, SongState>();
    for (const row of rows) {
      map.set(row.song_id, {
        songId: row.song_id,
        textPath: row.text_path,
        mediaPath: row.media_path,
        mediaKind: this.resolveMediaKind(row.media_kind),
        textMtimeMs: Number(row.text_mtime_ms),
        mediaMtimeMs: Number(row.media_mtime_ms),
        fileSizeBytes: Number(row.file_size_bytes ?? 0),
        modifiedAtMs: Number(row.modified_at_ms ?? 0),
        durationSec: Number(row.duration_sec ?? 0),
        firstSeenAt: Number(row.first_seen_at ?? 0),
        sourceId: row.source_id ?? undefined,
        textSourceId: row.text_source_id ?? undefined,
        remoteTextPath: row.remote_text_path ?? undefined,
        mediaEtag: row.media_etag ?? null,
        mediaLastModified: row.media_last_modified ?? null,
        textEtag: row.text_etag ?? null,
        textLastModified: row.text_last_modified ?? null,
        textContentHash: row.text_content_hash ?? null
      });
    }

    return map;
  }

  /**
   * `media_kind` 的读取口径（ADR-0030 N8）：这是全库唯一一处「DB 裸 TEXT → MediaKind」的入口。
   *
   * - 合法值 → 原样使用；
   * - **缺列 / 缺值** → `'audio'`（`media_kind` 是 0.29.0 的后加列，老库缺列时不可能有视频条目，
   *   与 `search` 与 `fileResolver` 的兜底同源）；
   * - **非法值**（列存在但存了别的东西）→ 同样按 `'audio'` 兜底，但**告警一次**。
   *   选兜底而非抛错，是为了不把老库变成不可用；选告警而非静默，是为了不制造又一次静默降级。
   */
  private resolveMediaKind(raw: string | undefined): MediaKind {
    if (raw === undefined || raw === null) {
      return 'audio';
    }
    if (isMediaKind(raw)) {
      return raw;
    }
    if (!this.warnedInvalidMediaKind) {
      this.warnedInvalidMediaKind = true;
      console.warn(
        `[indexer] song_state.media_kind 出现非预期取值 ${JSON.stringify(raw)}，本轮按 'audio' 兜底；` +
          `合法取值为 ${MEDIA_KINDS.join(' / ')}（ADR-0030 N8）`
      );
    }
    return 'audio';
  }

  private upsertSongState(db: Database.Database, song: SongState): void {
    db.prepare(
      `
        INSERT INTO song_state (
          song_id, text_path, media_path, media_kind, text_mtime_ms, media_mtime_ms, file_size_bytes,
          modified_at_ms, duration_sec, first_seen_at, updated_at, source_id, text_source_id, remote_text_path,
          media_etag, media_last_modified, text_etag, text_last_modified, text_content_hash
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(song_id) DO UPDATE SET
          text_path = excluded.text_path,
          media_path = excluded.media_path,
          media_kind = excluded.media_kind,
          text_mtime_ms = excluded.text_mtime_ms,
          media_mtime_ms = excluded.media_mtime_ms,
          file_size_bytes = excluded.file_size_bytes,
          modified_at_ms = excluded.modified_at_ms,
          duration_sec = excluded.duration_sec,
          updated_at = excluded.updated_at,
          source_id = excluded.source_id,
          text_source_id = excluded.text_source_id,
          remote_text_path = excluded.remote_text_path,
          media_etag = excluded.media_etag,
          media_last_modified = excluded.media_last_modified,
          text_etag = excluded.text_etag,
          text_last_modified = excluded.text_last_modified,
          text_content_hash = excluded.text_content_hash
      `
    ).run(
      song.songId,
      song.textPath,
      song.mediaPath,
      song.mediaKind,
      song.textMtimeMs,
      song.mediaMtimeMs,
      song.fileSizeBytes,
      song.modifiedAtMs,
      song.durationSec,
      // `first_seen_at` 刻意**不在** `DO UPDATE SET` 里：重复 upsert（增量索引 / 元数据回填）不得
      // 改写首次入库时间，只有 `rebuild` 经 `readSongStates` 回填的既往值才能保住它。
      song.firstSeenAt > 0 ? song.firstSeenAt : Date.now(),
      Date.now(),
      song.sourceId ?? null,
      song.textSourceId ?? null,
      song.remoteTextPath ?? null,
      song.mediaEtag ?? null,
      song.mediaLastModified ?? null,
      song.textEtag ?? null,
      song.textLastModified ?? null,
      song.textContentHash ?? null
    );
  }

  /**
   * 写入一份视频下的全部字幕源（含落选者）。`song_subtitles` 是**纯诊断表**，
   * 不参与任何查询路径；落选字幕不产生歌词行（ADR-0027 §2 / §4）。
   */
  private upsertSubtitleFiles(db: Database.Database, songId: string, sources: SubtitleFileRecord[]): void {
    db.prepare('DELETE FROM song_subtitles WHERE song_id = ?;').run(songId);
    if (sources.length === 0) {
      return;
    }
    const insert = db.prepare(
      `
        INSERT INTO song_subtitles (song_id, subtitle_path, format, lang_suffix, is_primary, mtime_ms, size_bytes)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `
    );
    for (const source of sources) {
      insert.run(
        source.songId,
        source.subtitlePath,
        source.format,
        source.langSuffix,
        source.isPrimary ? 1 : 0,
        source.mtimeMs,
        source.sizeBytes
      );
    }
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
    return withIndexWriteLock(this.dbPath, 'backfill-durations', () => this.backfillDurationsUnlocked(options));
  }

  private async backfillDurationsUnlocked(options?: {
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
      this.ensureSchema(db);
      this.applyPerformancePragmas(db);

      const rows = db
        .prepare(
          `SELECT s.song_id, s.media_path
           FROM song_state s
           WHERE (s.duration_sec = 0 OR s.duration_sec IS NULL)
             AND (s.source_id IS NULL OR s.source_id = '')
           ORDER BY s.song_id ASC`
        )
        .all() as Array<{ song_id: string; media_path: string }>;

      const total = rows.length;
      let filled = 0;
      let failed = 0;

      const updateDuration = db.prepare(`UPDATE song_state SET duration_sec = ?, updated_at = ? WHERE song_id = ?`);

      for (let i = 0; i < rows.length; i += chunkSize) {
        const chunk = rows.slice(i, i + chunkSize);
        const results = await mapWithConcurrency(chunk, concurrency, async (row) => {
          if (circuit.isTripped(row.media_path)) {
            return { songId: row.song_id, duration: 0, ok: false };
          }
          try {
            const metadata = await parseFile(row.media_path, { duration: true });
            circuit.recordSuccess(row.media_path);
            const duration = Math.max(0, Number(metadata.format.duration ?? 0));
            return { songId: row.song_id, duration, ok: true };
          } catch {
            circuit.recordFailure(row.media_path);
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
   *
   * 某语言的词典不可用（见 `SqliteIndexerOptions.availableLanguages`）时，该路由的行
   * **整行跳过**：不分析、不写缓存、不动 `lyric_tokens`，且不计入 `total`。
   * 这样兜底结果不会被烙进缓存，词典下载后再次调用即可补齐此前跳过的行。
   */
  async enrichTokens(options?: {
    onProgress?: (processed: number, total: number, currentKey?: string) => void;
    chunkSize?: number;
  }): Promise<{ enriched: number; failed: number; total: number }> {
    return withIndexWriteLock(this.dbPath, 'enrich-tokens', () => this.enrichTokensUnlocked(options));
  }

  private async enrichTokensUnlocked(options?: {
    onProgress?: (processed: number, total: number, currentKey?: string) => void;
    chunkSize?: number;
  }): Promise<{ enriched: number; failed: number; total: number }> {
    const chunkSize = Math.max(1, options?.chunkSize ?? 250);

    const db = new Database(this.dbPath);
    try {
      this.ensureSchema(db);
      this.applyPerformancePragmas(db);

      const rows = db
        .prepare(
          `SELECT id, song_id AS songId, timestamp AS time, original_text AS rawText
           FROM song_lyrics
           ORDER BY song_id ASC, id ASC`
        )
        .all() as StoredLyricRoleRow[];
      const indexableIds = new Set(classifyStoredLyricLines(rows).text.map((row) => row.id));
      const translationIds = rows.filter((row) => !indexableIds.has(row.id)).map((row) => row.id);

      // ADR-0010：歌曲级主语种判定 → 行级路由 context。同一行文本在不同
      // 主语种歌曲里路由可能不同，缓存 key 含路由结果，按 (key) 维度分别富化。
      const linesBySong = new Map<string, string[]>();
      // original_text → lyric ids 内存映射（0.17.2 写入瓶颈优化）：富化不再逐 key
      // 全表扫描 song_lyrics（无 original_text 索引，5.4 万 key × 77k 行 = 分钟级），
      // 行集在富化开始时快照——中途并发入库的新行由下一轮富化兜底（幂等设计）。
      const lyricIdsByOriginal = new Map<string, number[]>();
      for (const row of rows) {
        const lines = linesBySong.get(row.songId) ?? [];
        lines.push(row.rawText);
        linesBySong.set(row.songId, lines);
        if (indexableIds.has(row.id)) {
          const ids = lyricIdsByOriginal.get(row.rawText) ?? [];
          ids.push(row.id);
          lyricIdsByOriginal.set(row.rawText, ids);
        }
      }
      const contextBySong = new Map<string, LanguageContext>();
      for (const [songId, lines] of linesBySong) {
        contextBySong.set(songId, { songPrimary: detectSongPrimaryLanguage(lines) });
      }

      const keyToOriginals = new Map<string, Set<string>>();
      const keyToContext = new Map<string, LanguageContext>();
      const keyToRoute = new Map<string, LanguageCode>();
      for (const row of rows) {
        if (!indexableIds.has(row.id)) {
          continue;
        }
        const context = contextBySong.get(row.songId) ?? {};
        const route = detectLanguage(row.rawText, context);
        // ja / ko / zh / en 的 token 都可入库服务词汇搜索；null 不进入 enrich（ADR-0057 / ADR-0063）。
        if (!isIndexedNlpLanguage(route)) {
          continue;
        }
        const key = lineTokenKey(row.rawText, route, this.dictKindForRoute(route));
        if (!key) {
          continue;
        }
        const originals = keyToOriginals.get(key) ?? new Set<string>();
        originals.add(row.rawText);
        keyToOriginals.set(key, originals);
        keyToContext.set(key, context);
        keyToRoute.set(key, route);
      }

      // 各语言独立判断词典可用性：ja 缺失不阻塞 zh / ko，反之亦然。
      // 过滤必须发生在 `total` 之前，否则进度分母含被跳过的行 = 空跑成功的假象。
      const availableLanguages =
        this.availableLanguages ??
        inspectInstalledLanguages({
          dictDir: resolveDictPaths().dictDir,
          jaDictKind: this.jaDictKind,
          zhDictKind: this.zhDictKind
        });
      const cachedKeys = this.readLineTokenCache(db, [...keyToOriginals.keys()]);
      const misses = [...keyToOriginals.keys()].filter((key) => {
        const route = keyToRoute.get(key);
        return route !== undefined && availableLanguages.has(route) && !cachedKeys.has(key);
      });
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

      // 历史收敛：译文行可能带着旧版 enrich 写入的 token。它们不进入上面的
      // key 映射，因此不会因缓存命中而“幸存”；这里显式删除并保留 song_lyrics 行。
      let translationTokensDeleted = 0;
      if (translationIds.length > 0) {
        const runDelete = db.transaction(() => {
          for (let i = 0; i < translationIds.length; i += TRANSLATION_TOKEN_DELETE_CHUNK_SIZE) {
            const chunk = translationIds.slice(i, i + TRANSLATION_TOKEN_DELETE_CHUNK_SIZE);
            const result = db
              .prepare(`DELETE FROM lyric_tokens WHERE lyric_id IN (${chunk.map(() => '?').join(', ')})`)
              .run(...chunk);
            translationTokensDeleted += result.changes;
          }
        });
        runDelete();
      }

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
            const route = keyToRoute.get(key) ?? DEFAULT_ROUTE_LANGUAGE;
            try {
              const analyzed = (tokenBatches[j] ?? []).filter((token) => token.surface.trim().length > 0);
              // 非 ja 行不使用兜底：tokenizeFallback 的 pos='unknown' 会污染搜索 / 统计口径，
              // 且它可能携带与路由不一致的语种。分析为空（或全是兜底）时直接跳过，不写缓存。
              // ⚠️ 兜底判据必须带「无读音」：cc-cedict 的正常词条也常是 pos='unknown'
              // （POS 字段为 *），但它们带拼音 reading，必须入库。
              const fallbackOnly =
                analyzed.length === 0 || analyzed.every((token) => token.pos === 'unknown' && !token.reading);
              if (route !== DEFAULT_ROUTE_LANGUAGE && fallbackOnly) {
                options?.onProgress?.(enriched + failed, total, key);
                continue;
              }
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

      if (enriched > 0 || translationTokensDeleted > 0 || !isWordStatsReady(db)) {
        rebuildWordStats(db);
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
    // ⚠️ 必须在任何 CREATE TABLE IF NOT EXISTS 之前：否则 `CREATE TABLE IF NOT EXISTS song_subtitles`
    // 会先建出一张空的新表，让 `RENAME TO` 因「现名已存在」被跳过，旧数据被留在没人读的表里。
    migrateIndexSchemaIdentifiers(db);

    db.exec(`
      CREATE TABLE IF NOT EXISTS song_lyrics (
        id INTEGER PRIMARY KEY,
        song_id TEXT NOT NULL,
        timestamp REAL NOT NULL,
        original_text TEXT NOT NULL,
        media_kind TEXT NOT NULL DEFAULT 'audio',
        end_sec REAL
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

    // 迁移：0.29.0 之前的库没有 media_kind 列（ADR-0027 §2）。
    // 既有行靠 DEFAULT 'audio' 自动归位，不需要回填脚本。ALTER 追加在列尾，
    // 因此新建库（列写在 CREATE 里）与迁移库的列顺序一致。
    const lyricColumns = db.prepare('PRAGMA table_info(song_lyrics);').all() as Array<{ name: string }>;
    if (!lyricColumns.some((column) => column.name === 'media_kind')) {
      db.exec("ALTER TABLE song_lyrics ADD COLUMN media_kind TEXT NOT NULL DEFAULT 'audio';");
    }

    // 迁移：0.31.0 之前的库没有 end_sec 列（ADR-0032）。
    // 列本身可加，但**值**要等一次重新解析该文件才写进去 —— 增量索引按 mtime 跳过未改文件，
    // 所以旧库的视频行会停在 NULL（行为退回"下一行 − 0.2s"推断，功能不坏），
    // 想要字幕真值结束时间必须**重建一次**。
    // ⚠️ 本项目未发布，故**有意不写**读路径自愈与只读缺列兜底（那是发布期需求，见 C4/ADR-0032）。
    if (!lyricColumns.some((column) => column.name === 'end_sec')) {
      db.exec('ALTER TABLE song_lyrics ADD COLUMN end_sec REAL;');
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
        text_path TEXT NOT NULL,
        media_path TEXT NOT NULL,
        text_mtime_ms INTEGER NOT NULL,
        media_mtime_ms INTEGER NOT NULL,
        file_size_bytes INTEGER NOT NULL DEFAULT 0,
        modified_at_ms INTEGER NOT NULL DEFAULT 0,
        duration_sec REAL NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        first_seen_at INTEGER NOT NULL DEFAULT 0,
        media_kind TEXT NOT NULL DEFAULT 'audio',
        source_id TEXT,
        text_source_id TEXT,
        remote_text_path TEXT,
        media_etag TEXT,
        media_last_modified TEXT,
        text_etag TEXT,
        text_last_modified TEXT,
        text_content_hash TEXT
      );
    `);

    // `song_state` 的**文本侧 / 媒体侧**两对列（ADR-0030 §2）。两类条目共用同一对中性列，
    // 语义由 `media_kind` 区分，列名本身不再预设媒体形态：
    //   text_path       = 文本文件路径：音频条目是 `.lrc`，视频条目是**首选字幕**（.ass/.srt）
    //   media_path      = 媒体文件路径：音频条目是音频文件，视频条目是**视频文件**
    //   text_mtime_ms / media_mtime_ms = 上面两者的 mtime
    //   file_size_bytes = 对应媒体文件的大小
    //
    // 这四列在 0.29.0～0.29.x 曾叫 `lrc_path` / `audio_path` / `lrc_mtime_ms` / `audio_mtime_ms`，
    // 对视频条目**说谎**（列名许诺歌词/音频，实存字幕/视频）。改名依据是实测：SQLite 3.53.4 的
    // `ALTER TABLE … RENAME COLUMN` 保留数据、自动改写依赖的视图与索引，**不需要重建索引库** ——
    // ADR-0027 §3「重命名成本明显高于收益」所依据的「SQLite 不支持 drop column」是错误前提。
    // 迁移由 `@okashi/core` 的 `migrateIndexSchemaIdentifiers()` 单点实现（见 ADR-0030 §3）。
    const songStateColumns = db.prepare(`PRAGMA table_info(song_state);`).all() as Array<{ name: string }>;
    const hasFileSizeBytes = songStateColumns.some((column) => column.name === 'file_size_bytes');
    const hasModifiedAtMs = songStateColumns.some((column) => column.name === 'modified_at_ms');
    const hasDurationSec = songStateColumns.some((column) => column.name === 'duration_sec');
    const hasFirstSeenAt = songStateColumns.some((column) => column.name === 'first_seen_at');
    const hasSongStateMediaKind = songStateColumns.some((column) => column.name === 'media_kind');
    const hasSourceId = songStateColumns.some((column) => column.name === 'source_id');
    const hasTextSourceId = songStateColumns.some((column) => column.name === 'text_source_id');
    const hasRemoteTextPath = songStateColumns.some((column) => column.name === 'remote_text_path');
    const hasMediaEtag = songStateColumns.some((column) => column.name === 'media_etag');
    const hasMediaLastModified = songStateColumns.some((column) => column.name === 'media_last_modified');
    const hasTextEtag = songStateColumns.some((column) => column.name === 'text_etag');
    const hasTextLastModified = songStateColumns.some((column) => column.name === 'text_last_modified');
    const hasTextContentHash = songStateColumns.some((column) => column.name === 'text_content_hash');

    if (!hasFileSizeBytes) {
      db.exec('ALTER TABLE song_state ADD COLUMN file_size_bytes INTEGER NOT NULL DEFAULT 0;');
    }
    if (!hasModifiedAtMs) {
      db.exec('ALTER TABLE song_state ADD COLUMN modified_at_ms INTEGER NOT NULL DEFAULT 0;');
    }
    if (!hasDurationSec) {
      db.exec('ALTER TABLE song_state ADD COLUMN duration_sec REAL NOT NULL DEFAULT 0;');
    }
    if (!hasFirstSeenAt) {
      db.exec('ALTER TABLE song_state ADD COLUMN first_seen_at INTEGER NOT NULL DEFAULT 0;');
      // 旧库既有行的真实入库时间不可考，用最近一次索引时间（`updated_at`）近似回填 ——
      // 否则它们会全部停在 DEFAULT 0，「默认排序」在补列后名次不定。回填只在本列**首次**补上时执行一次
      // （此后所有行都带 >0 的首次入库时间；`WHERE first_seen_at = 0` 不再命中）。
      db.exec('UPDATE song_state SET first_seen_at = updated_at WHERE first_seen_at = 0;');
    }
    if (!hasSongStateMediaKind) {
      db.exec("ALTER TABLE song_state ADD COLUMN media_kind TEXT NOT NULL DEFAULT 'audio';");
    }
    if (!hasSourceId) {
      db.exec('ALTER TABLE song_state ADD COLUMN source_id TEXT;');
    }
    if (!hasTextSourceId) {
      db.exec('ALTER TABLE song_state ADD COLUMN text_source_id TEXT;');
    }
    if (!hasRemoteTextPath) {
      db.exec('ALTER TABLE song_state ADD COLUMN remote_text_path TEXT;');
    }
    if (!hasMediaEtag) {
      db.exec('ALTER TABLE song_state ADD COLUMN media_etag TEXT;');
    }
    if (!hasMediaLastModified) {
      db.exec('ALTER TABLE song_state ADD COLUMN media_last_modified TEXT;');
    }
    if (!hasTextEtag) {
      db.exec('ALTER TABLE song_state ADD COLUMN text_etag TEXT;');
    }
    if (!hasTextLastModified) {
      db.exec('ALTER TABLE song_state ADD COLUMN text_last_modified TEXT;');
    }
    if (!hasTextContentHash) {
      db.exec('ALTER TABLE song_state ADD COLUMN text_content_hash TEXT;');
    }
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_song_state_source_media_path
      ON song_state(source_id, media_path);
    `);
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_song_state_text_source
      ON song_state(text_source_id);
    `);

    // 字幕源登记表（ADR-0027 §2 / ADR-0030 §2）：**纯诊断**，记录一份视频下的全部字幕文件
    // （含落选者），不参与任何查询路径、不参与增量判定。
    // 0.29.x 叫 `subtitle_source`，列名 `video_song_id` / `path`；改名理由见 ADR-0030 §2。
    db.exec(`
      CREATE TABLE IF NOT EXISTS song_subtitles (
        song_id TEXT NOT NULL,
        subtitle_path TEXT NOT NULL,
        format TEXT NOT NULL,
        lang_suffix TEXT,
        is_primary INTEGER NOT NULL DEFAULT 0,
        mtime_ms INTEGER NOT NULL DEFAULT 0,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (song_id, subtitle_path)
      );
    `);

    // 词频统计派生表（ADR-0071）。只建表，读路径不回填；表缺失/版本不符由 search
    // 抛 `not_ready`，第一次 rebuild 或增量 index 会构建。
    ensureWordStatsSchema(db);

    // 远程曲目目录（ADR-0042）：三张**用户数据表**（ADR-0011 的分层概念）。
    // rebuild 是枚举式 DELETE（只清 lyric_tokens/song_lyrics/song_state/song_subtitles），
    // 不触碰它们；歌词经 `remote:` 投影进派生表，可幂等重投影再生。
    ensureRemoteSchema(db);
  }

  /**
   * 远程曲目目录的写入方法（ADR-0042）——索引库**远程写入的唯一实现处**。
   *
   * 形态刻意是「逐曲」：在线导入在 worker 内逐曲调用 `upsertRemoteTrack` + `projectRemoteTrack`，
   * 取消（worker.terminate）时已落进度保留、重跑 = 续传；结束时 `finalizeRemotePlaylist`
   * 落定成员与顺序并清理孤儿。每步各自持一次写锁（网络等待期间**不**占锁）。
   */
  async upsertRemotePlaylist(meta: RemotePlaylistMeta): Promise<number> {
    return withIndexWriteLock(this.dbPath, 'remote-sync', async () => {
      const db = new Database(this.dbPath);
      try {
        this.ensureSchema(db);
        this.applyPerformancePragmas(db);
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
        this.ensureSchema(db);
        this.applyPerformancePragmas(db);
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
        this.ensureSchema(db);
        this.applyPerformancePragmas(db);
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

  /**
   * 收敛式重投影（ADR-0042 决策 7 的 2026-10-05 修订注记）：把**缺投影**的远程曲目
   * （有权威歌词、未本地化）幂等补投影回 `song_lyrics` / `lyric_tokens`（含兜底 token，
   * 真 token 由随后的 `enrich` 换）。**每条收尾链**（index / rebuild / import / 启动收敛）
   * 都会跑本任务：无缺则空转（一次取数查询即返），有缺则补 —— 被抢占或应用关闭中断后，
   * 由下一轮链或启动收敛自愈（任务自身即收敛动作，不依赖调用方传"是否要跑"的 flag）。
   *
   * 返回 `{ projected, total }`：`total` = 运行前缺投影数（供观测；幂等重跑应为 0）。
   */
  async reprojectRemoteLyrics(): Promise<{ projected: number; total: number }> {
    return withIndexWriteLock(this.dbPath, 'remote-project', async () => {
      const db = new Database(this.dbPath);
      try {
        this.ensureSchema(db);
        this.applyPerformancePragmas(db);
        const rows = listRemoteTracksMissingProjection(db);
        let projected = 0;
        // ⚠️ IMMEDIATE（不是默认的 deferred）：本事务内每个曲目**先做若干 SELECT 再 INSERT**
        // （readRemoteTrackRecord → hasLyricsProjection → readLineTokenCache → upsertWithDb）。
        // 默认 deferred 会先取读快照，随后升写时若期间有其他连接提交 → `SQLITE_BUSY_SNAPSHOT`
        // **立即失败**（busy 处理器不介入、与超时无关）——实测 rebuild 后 renderer 触发的
        // 元数据补全会逐行写库十余秒，此冲突必现。IMMEDIATE 在 BEGIN 时就取写锁（可经 busy
        // 窗口等待），从根上消除升锁失败。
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
        this.ensureSchema(db);
        this.applyPerformancePragmas(db);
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

  /**
   * 标记远程曲目为历史已本地化，并**退役其投影**（ADR-0042 决策 4）：同一首歌此后由本地
   * 文件承载（本地 songId 进索引），远程投影删除以免搜索双身份命中。`remote_tracks` 行保留
   * （记录 provider/来源/歌单成员关系与本地链接）。产品不再产生新的本地化关联（ADR-0050）；
   * 该方法只作为历史兼容与守卫测试入口。
   */
  async markRemoteDownloaded(songIds: string[], localSongIdOf: (songId: string) => string | null): Promise<void> {
    return withIndexWriteLock(this.dbPath, 'remote-sync', async () => {
      const db = new Database(this.dbPath);
      try {
        this.ensureSchema(db);
        this.applyPerformancePragmas(db);
        let retiredCount = 0;
        const run = db.transaction(() => {
          const now = Date.now();
          const retired: string[] = [];
          for (const songId of songIds) {
            const localSongId = localSongIdOf(songId);
            if (!localSongId) {
              continue;
            }
            if (markRemoteTrackDownloadedRow(db, songId, localSongId, now)) {
              retired.push(songId);
            }
          }
          if (retired.length > 0) {
            deleteLyricsForSongIds(db, retired);
          }
          retiredCount = retired.length;
        });
        run();
        if (retiredCount > 0 || !isWordStatsReady(db)) {
          rebuildWordStats(db);
        }
      } finally {
        db.close();
      }
    });
  }

  /**
   * 投影内核：`remote_tracks.lyric_lrc` → `song_lyrics` / `lyric_tokens`。
   *
   * 与阶段一入库**同一条**写路径：`parseLrcWithStats`（署名行已排除）→ 行级路由
   * （`detectSongPrimaryLanguage` 歌曲级主语种）→ `line_token_cache` 命中复用 /
   * 未命中兜底 token → `buildRecordsFromTokens` → `upsertWithDb`。真实 token 由随后的
   * `enrich` 补齐（两阶段入库，ADR-0007）。返回是否发生了写入。
   */
  private projectRemoteTrackUnlocked(db: Database.Database, songId: string, force: boolean): boolean {
    const record = readRemoteTrackRecord(db, songId);
    if (!record || record.lyricState !== 'ok') {
      return false;
    }
    // 历史已本地化（投影已退役，ADR-0042 决策 4）：**不得复投影** —— 否则同一首歌在搜索里
    // 复活双身份（词频翻倍）。收敛式重投影的取数口已排除，这里是防御性守卫（单曲路径同样适用）。
    if (record.localSongId !== null) {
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

    const context: LanguageContext = {
      songPrimary: detectSongPrimaryLanguage(lines.map((line) => line.rawText))
    };
    const routes = lines.map((line) => detectLanguage(line.rawText, context));
    const keys = lines.map((line, index) => {
      const route = routes[index];
      if (!isIndexedNlpLanguage(route)) {
        return '';
      }
      return lineTokenKey(line.rawText, route, this.dictKindForRoute(route));
    });
    const cache = this.readLineTokenCache(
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

    const { records } = this.buildRecordsFromTokens(songId, lines, tokensPerLine);
    this.upsertWithDb(db, records);
    return true;
  }
}

export async function deleteWebDavConnection(
  dbPath: string,
  connectionId: string
): Promise<{ songs: number; lyrics: number; tokens: number; subtitles: number }> {
  return withIndexWriteLock(dbPath, 'webdav-connection-remove', async () => {
    const db = new Database(dbPath);
    try {
      const hasSongState =
        (
          db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'song_state'").all() as Array<{
            name: string;
          }>
        ).length > 0;
      if (!hasSongState) {
        return { songs: 0, lyrics: 0, tokens: 0, subtitles: 0 };
      }
      const columns = (db.prepare('PRAGMA table_info(song_state);').all() as Array<{ name: string }>).map(
        (column) => column.name
      );
      if (!columns.includes('source_id') && !columns.includes('text_source_id')) {
        return { songs: 0, lyrics: 0, tokens: 0, subtitles: 0 };
      }
      const condition = [
        columns.includes('source_id') ? 'source_id = ?' : null,
        columns.includes('text_source_id') ? 'text_source_id = ?' : null
      ]
        .filter(Boolean)
        .join(' OR ');
      const rows = db
        .prepare(`SELECT song_id AS songId FROM song_state WHERE ${condition}`)
        .all(
          ...(columns.includes('source_id') && columns.includes('text_source_id')
            ? [connectionId, connectionId]
            : [connectionId])
        ) as Array<{ songId: string }>;
      const songIds = rows.map((row) => row.songId);
      if (songIds.length === 0) {
        return { songs: 0, lyrics: 0, tokens: 0, subtitles: 0 };
      }
      const placeholders = songIds.map(() => '?').join(', ');
      let tokens = 0;
      let lyrics = 0;
      let subtitles = 0;
      const remove = db.transaction(() => {
        tokens = db
          .prepare(
            `DELETE FROM lyric_tokens
             WHERE lyric_id IN (SELECT id FROM song_lyrics WHERE song_id IN (${placeholders}))`
          )
          .run(...songIds).changes;
        lyrics = db.prepare(`DELETE FROM song_lyrics WHERE song_id IN (${placeholders})`).run(...songIds).changes;
        subtitles = db.prepare(`DELETE FROM song_subtitles WHERE song_id IN (${placeholders})`).run(...songIds).changes;
        db.prepare(`DELETE FROM song_state WHERE song_id IN (${placeholders})`).run(...songIds);
      });
      remove();
      if (tokens > 0) {
        invalidateWordStatsMeta(db);
      }
      return { songs: songIds.length, lyrics, tokens, subtitles };
    } finally {
      db.close();
    }
  });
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
      unavailableDirs: [],
      unavailableMediaSourceIds: [],
      unavailableTextSourceIds: []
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
