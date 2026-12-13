import path from 'node:path';
import Database from 'better-sqlite3';
import { detectSubtitleFormat } from '@okashi/lyric-parser';
import type { SongLine } from '@shared/types/lyrics.js';
import type { LineTokensResponse } from '@shared/types/tokenization.js';

import {
  JAPANESE_READING_LANGUAGE,
  TOKEN_LEARNING_NLP_LANGUAGES,
  audioSourceKindFromSourceId,
  classifyTimedLyricLines,
  externalSourceIdFromRef,
  isAudioLyricSourcePath,
  isExternalAudioSourceId,
  isLyricToken,
  isRemoteSongId,
  isTokenLearningNlpLanguage,
  parseSongIdFallback,
  stripAudioRootPrefix,
  type SongAudioSourceKind
} from '@okashi/core';
import {
  buildFuriganaHtml,
  buildKoreanPerTokenRomajiText,
  buildPerTokenRomajiText,
  containsHangul,
  containsJapaneseScript,
  containsKana,
  detectLanguage,
  detectSongPrimaryLanguage,
  romanizeKorean,
  toRomajiFromKana,
  formatKanaAsSpacedRomaji,
  restoreLatinSpacingFromRawText,
  toHiragana,
  type DisplayToken,
  type LanguageCode,
  type Token as NlpToken
} from '@okashi/nlp';

import {
  pickTranslationTextAtTime,
  readLyricsMetadataFile,
  resolveAudioSource,
  resolveSongMediaKind,
  resolveTextPath,
  runExclusivePerDrive
} from './fileResolver.js';
import { dedupeRoots, resolveLibraryRoot } from './libraryRoots.js';
import { emitLibraryUpdated } from './libraryEvents.js';
import { getRemoteLyricsMetadata, getRemoteSongMetadata } from './remoteLibraryService.js';
import { getAnalyzer, getCurrentDbPath } from './searchRuntime.js';
import { openIndexRead, openIndexReadOnce, runIndexWrite } from './indexDb.js';
import { getCurrentIndexTask, onIndexTaskIdle } from './indexTaskRunner.js';
import {
  hasTokenizableLineText,
  readLearningLineTokenRows,
  resolveLineTokenRows,
  type LearningLineTokenRow
} from './lineTokenLookup.js';
import {
  buildPerTokenLineDataFromRows,
  mapLearningTokenRowToDetail,
  readPerTokenDataByTime,
  type PerTokenLineData
} from './metadataRomaji.js';
import { SONG_LINES_SQL } from './songLinesQuery.js';

/**
 * 过滤掉阶段一 `pos='unknown'` 兜底产物及非歌词符号，仅保留学习面允许的真实词元。
 * 纯内存变换，不触碰索引库写锁（ADR-0038）。
 */
function normalizeAnalyzedLearningTokens(
  rawTokens: ReadonlyArray<NlpToken>,
  fallbackLanguage: LanguageCode
): LearningLineTokenRow[] {
  const cleaned = rawTokens.filter((token) => token.surface.trim().length > 0);
  const fallbackOnly = cleaned.length === 0 || cleaned.every((token) => token.pos === 'unknown' && !token.reading);
  if (fallbackOnly) {
    return [];
  }
  const result: LearningLineTokenRow[] = [];
  for (const token of cleaned) {
    if (token.pos === 'unknown' || !isLyricToken(token)) {
      continue;
    }
    const lang = token.lang ?? fallbackLanguage;
    if (!isTokenLearningNlpLanguage(lang)) {
      continue;
    }
    result.push({
      tokenIndex: result.length,
      surface: token.surface,
      baseForm: token.base,
      reading: token.reading ?? null,
      pos: token.pos ?? null,
      lang
    });
  }
  return result;
}

// 连接与 schema 收敛统一走 `indexDb`（ADR-0038 决策 2）；本模块只读/短写，不自己 open。
/** 歌曲主语种判定只基于同时间戳组首行（正文行），排除中文译文行对假名占比的稀释。 */
function detectPrimaryLanguageForRows(rows: ReadonlyArray<{ time: number; raw_text: string }>): LanguageCode | null {
  const primaryLines = classifyTimedLyricLines(
    rows.map((row) => ({ time: Number(row.time), rawText: row.raw_text }))
  ).text;
  return detectSongPrimaryLanguage(primaryLines.map((line) => line.rawText));
}

export async function buildFuriganaHtmlWithFallback(rawText: string, tokens: DisplayToken[]): Promise<string> {
  // DB tokens are authoritative. Lines lacking readings (rare: punctuation/symbols)
  // simply show no furigana — see ADR-003.
  return buildFuriganaHtml(rawText, tokens);
}

/**
 * ⚠️ 本函数**只服务** `/api/song-lines`（滚动歌词的罗马音行）—— 那是「逐假名单位」口径
 * （`formatKanaAsSpacedRomaji`，ADR-0033）。分词面板的句级串走
 * `buildPerTokenRomajiText`（**按分词**），两条口径刻意不同源，别把调用点合并回来。
 */
export async function buildRomajiTextWithFallback(
  rawText: string,
  tokens: DisplayToken[]
): Promise<string | undefined> {
  const normalized = rawText.trim();
  if (!normalized) {
    return undefined;
  }

  // 纯拉丁 / 韩文行没有可转写的内容：wanakana 兜底会把原文原样「转」回来，
  // 表现为开启罗马音后原文被显示两遍（歌词元信息侧因为无日文词元天然没有 romajiText）。
  if (!containsJapaneseScript(normalized)) {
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

  // Last resort: wanakana on the raw text (covers pure-kana lines; skip pure-hanzi lines without kana).
  if (containsKana(normalized)) {
    const romaji = toRomajiFromKana(normalized);
    if (romaji) {
      return restoreLatinSpacingFromRawText(romaji, rawText);
    }
  }

  return undefined;
}

export async function handleSongLines(songId: string): Promise<SongLine[]> {
  const currentDbPath = getCurrentDbPath();
  const analyzer = getAnalyzer();
  if (!currentDbPath || !songId.trim()) {
    return [];
  }

  let db: Database.Database | undefined;
  try {
    db = openIndexReadOnce(currentDbPath);
    const rows = db.prepare(SONG_LINES_SQL).all(songId) as Array<{
      id: number;
      time: number;
      raw_text: string;
      end_time: number | null;
    }>;

    if (rows.length === 0) {
      return [];
    }

    const textPath = await resolveTextPath(currentDbPath, songId);
    const isExternalLrc = textPath !== null ? isAudioLyricSourcePath(textPath) : isRemoteSongId(songId);

    // Bulk-fetch all tokens for these lyric lines in one query, then group by lyric_id.
    // This is ~100ms regardless of song length vs seconds with per-line analyzer calls.
    const lyricIds = rows.map((r) => r.id);
    const placeholders = lyricIds.map(() => '?').join(', ');
    const langPlaceholders = TOKEN_LEARNING_NLP_LANGUAGES.map(() => '?').join(', ');
    const allTokenRows = db
      .prepare(
        `
          SELECT lyric_id, token_index, surface, base_form, reading, pos, lang
          FROM lyric_tokens
          WHERE lyric_id IN (${placeholders})
            AND lang IN (${langPlaceholders})
            AND (pos IS NULL OR pos != 'unknown')
          ORDER BY lyric_id ASC, token_index ASC
        `
      )
      .all(...lyricIds, ...TOKEN_LEARNING_NLP_LANGUAGES) as Array<{
      lyric_id: number;
      token_index: number;
      surface: string;
      base_form: string;
      reading: string | null;
      pos: string | null;
      lang: string;
    }>;

    const tokensByLyricId = new Map<number, Array<DisplayToken & { lang: string }>>();
    for (const t of allTokenRows) {
      const list = tokensByLyricId.get(t.lyric_id) ?? [];
      list.push({
        surface: t.surface,
        reading: t.reading ?? undefined,
        lang: t.lang
      });
      tokensByLyricId.set(t.lyric_id, list);
    }

    // Build lines in parallel. If DB has no tokens for a line, fall back to the analyzer for that line only.
    const songPrimary = detectPrimaryLanguageForRows(rows);
    const lines = await Promise.all(
      rows.map(async (row) => {
        let lineTokens = tokensByLyricId.get(row.id) ?? [];
        const lineLanguage = detectLanguage(row.raw_text, { songPrimary });
        if (
          lineTokens.length === 0 &&
          analyzer &&
          (lineLanguage === JAPANESE_READING_LANGUAGE || lineLanguage === 'zh' || lineLanguage === 'ko')
        ) {
          // DB has no tokens for this line — run the analyzer as one-off fallback
          try {
            const analyzedTokens = await analyzer.analyze(row.raw_text, { songPrimary });
            lineTokens = normalizeAnalyzedLearningTokens(analyzedTokens, lineLanguage).map((token) => ({
              surface: token.surface,
              reading: token.reading ?? undefined,
              lang: token.lang
            }));
          } catch {
            // keep empty
          }
        }
        const jaTokens = lineTokens.filter((token) => token.lang === JAPANESE_READING_LANGUAGE);
        const zhTokens = lineTokens.filter((token) => token.lang === 'zh');
        const koTokens = lineTokens.filter((token) => token.lang === 'ko');
        const rubyText =
          jaTokens.length > 0 || lineLanguage === JAPANESE_READING_LANGUAGE
            ? await buildFuriganaHtmlWithFallback(row.raw_text, jaTokens)
            : zhTokens.some((token) => Boolean(token.reading))
              ? buildFuriganaHtml(row.raw_text, zhTokens)
              : undefined;
        const romajiText =
          (jaTokens.length > 0 || lineLanguage === JAPANESE_READING_LANGUAGE) && containsJapaneseScript(row.raw_text)
            ? await buildRomajiTextWithFallback(row.raw_text, jaTokens)
            : koTokens.length > 0 || lineLanguage === 'ko' || containsHangul(row.raw_text)
              ? romanizeKorean(row.raw_text) || undefined
              : undefined;
        return {
          time: Number(row.time),
          rawText: row.raw_text,
          // 字幕**自带**结束时间（ADR-0032）；`.lrc` 行恒为 null（它没有结束时间）。
          // 消费方据此决定"播到自带句尾"还是退回"下一行 − 0.2s"的推断。
          endTime: row.end_time === null ? null : Number(row.end_time),
          rubyText,
          romajiText,
          ...(isExternalLrc ? { isExternalLrc: true as const } : {})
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
  /** 所属音频扫描根（与响应里的 `roots` **逐字相同**）；不属于任何根时为 `null`。 */
  rootPath: string | null;
  /** 相对所属根的目录（正斜杠，根下直存为 `''`）；无归属时为 `null`。 */
  relativeDir: string | null;
  /** 文件所在目录的**绝对路径**（节点身份 + 面包屑绝对部分）；无归属也照给。 */
  dirPath: string;
  fileSize: number;
  modifiedAt: number;
  duration: number;
  title: string;
  artist: string;
  album: string;
  hasCover: boolean;
  audioSource?: SongAudioSourceKind;
}

export interface SongsResponse {
  songs: SongListItem[];
  /** 配置的音频扫描根，按配置顺序、逐字返回（规整后重复的只留首次拼写）。 */
  roots: string[];
}

/**
 * 后台 metadata 补全（ADR-0016 查询路径）：/api/songs 立即返回缓存行 +
 * songId 解析的 fallback，缺失行由此处**串行**（每驱动器互斥）补读音频
 * 头并写回 song_state，完成后 emitLibraryUpdated 让前端自动刷新。
 * 防重入：同一时刻只跑一轮；期间新出现的缺失行等当前轮收尾后补跑，
 * 若遇索引任务占用或写锁忙碌则订阅空闲/退避重试，避免静默跳过导致列表卡在回落名。
 */
let metadataBackfillInFlight: Promise<void> | null = null;
let pendingMetadataBackfillDbPath: string | null = null;
let metadataBackfillRetryTimer: NodeJS.Timeout | null = null;
let metadataBackfillIdleUnsubscribe: (() => void) | null = null;
let metadataBackfillLockRetries = 0;
let lastMetadataBackfillDbPath = '';

const MAX_METADATA_BACKFILL_LOCK_RETRIES = 6;
const METADATA_BACKFILL_LOCK_RETRY_MS = 500;
const METADATA_BACKFILL_IDLE_SETTLE_MS = 120;

function queryMissingMetadataRows(dbPath: string): Array<{ song_id: string; media_path: string }> {
  let db: Database.Database | undefined;
  try {
    db = openIndexReadOnce(dbPath);
    const rows = db
      .prepare(
        "SELECT song_id, media_path, source_id FROM song_state WHERE media_kind = 'audio' AND meta_title IS NULL ORDER BY first_seen_at ASC, song_id ASC"
      )
      .all() as Array<{ song_id: string; media_path: string; source_id?: string | null }>;
    return rows
      .filter((row) => !isExternalAudioSourceId(row.source_id))
      .map((row) => ({ song_id: row.song_id, media_path: row.media_path }));
  } catch {
    return [];
  } finally {
    db?.close();
  }
}

function scheduleMetadataBackfillAfterTaskIdle(dbPath: string): void {
  pendingMetadataBackfillDbPath = dbPath;

  const scheduleRetry = () => {
    if (metadataBackfillRetryTimer) {
      clearTimeout(metadataBackfillRetryTimer);
    }
    metadataBackfillRetryTimer = setTimeout(() => {
      metadataBackfillRetryTimer = null;
      if (getCurrentIndexTask() !== null) {
        return;
      }
      const targetDbPath = pendingMetadataBackfillDbPath;
      pendingMetadataBackfillDbPath = null;
      if (metadataBackfillIdleUnsubscribe) {
        metadataBackfillIdleUnsubscribe();
        metadataBackfillIdleUnsubscribe = null;
      }
      if (targetDbPath) {
        const rows = queryMissingMetadataRows(targetDbPath);
        if (rows.length > 0) {
          startMetadataBackfill(targetDbPath, rows);
        }
      }
    }, METADATA_BACKFILL_IDLE_SETTLE_MS);
    metadataBackfillRetryTimer.unref?.();
  };

  if (!metadataBackfillIdleUnsubscribe) {
    metadataBackfillIdleUnsubscribe = onIndexTaskIdle(scheduleRetry);
  }
  if (getCurrentIndexTask() === null) {
    scheduleRetry();
  }
}

function scheduleMetadataBackfillAfterLock(dbPath: string): void {
  if (metadataBackfillLockRetries >= MAX_METADATA_BACKFILL_LOCK_RETRIES) {
    return;
  }
  metadataBackfillLockRetries += 1;
  pendingMetadataBackfillDbPath = dbPath;
  if (metadataBackfillRetryTimer) {
    clearTimeout(metadataBackfillRetryTimer);
  }
  metadataBackfillRetryTimer = setTimeout(() => {
    metadataBackfillRetryTimer = null;
    const targetDbPath = pendingMetadataBackfillDbPath;
    pendingMetadataBackfillDbPath = null;
    if (targetDbPath) {
      const rows = queryMissingMetadataRows(targetDbPath);
      if (rows.length > 0) {
        startMetadataBackfill(targetDbPath, rows);
      }
    }
  }, METADATA_BACKFILL_LOCK_RETRY_MS);
  metadataBackfillRetryTimer.unref?.();
}

function startMetadataBackfill(dbPath: string, missingRows: Array<{ song_id: string; media_path: string }>): void {
  if (missingRows.length === 0) {
    return;
  }
  if (metadataBackfillInFlight) {
    pendingMetadataBackfillDbPath = dbPath;
    return;
  }
  if (lastMetadataBackfillDbPath !== dbPath) {
    lastMetadataBackfillDbPath = dbPath;
    metadataBackfillLockRetries = 0;
  }
  if (metadataBackfillRetryTimer) {
    clearTimeout(metadataBackfillRetryTimer);
    metadataBackfillRetryTimer = null;
  }

  metadataBackfillInFlight = (async () => {
    // 读音频头是慢 I/O（music-metadata 解析 + 每驱动器串行），必须在锁外完成：
    // 持锁等待会把索引族与所有主线程写点一起堵住（ADR-0038 修订注记 2026-11-28）。
    const resolved: Array<{ songId: string; title: string; artist: string; album: string; hasCover: boolean }> = [];
    for (const row of missingRows) {
      try {
        const metadata = await readSongMetadata(row.song_id, row.media_path);
        resolved.push({
          songId: row.song_id,
          title: metadata.cachedTitle,
          artist: metadata.cachedArtist,
          album: metadata.album,
          hasCover: metadata.hasCover
        });
      } catch {
        // 单曲失败不阻断后续补全
      }
    }
    if (resolved.length === 0) {
      return;
    }

    // 一次取锁、一个事务：不得逐行 openIndexWrite（每行都可能撞上 worker 持锁）。
    const outcome = await runIndexWrite(
      dbPath,
      'metadata-backfill',
      (db) => {
        const cacheMetadata = db.prepare(
          'UPDATE song_state SET meta_title = ?, meta_artist = ?, meta_album = ?, meta_has_cover = ? WHERE song_id = ?'
        );
        return db
          .transaction(() => {
            let changes = 0;
            for (const metadata of resolved) {
              changes += cacheMetadata.run(
                metadata.title,
                metadata.artist,
                metadata.album,
                metadata.hasCover ? 1 : 0,
                metadata.songId
              ).changes;
            }
            return changes;
          })
          .immediate();
      },
      { skipWhen: () => getCurrentIndexTask() !== null }
    );
    if (outcome.ok) {
      metadataBackfillLockRetries = 0;
      // 只有至少一行真的写回才广播：全失败的一轮（读不到音频头等）不得刷新任何缓存。
      if (outcome.value > 0) {
        emitLibraryUpdated('metadata');
      }
    } else if (outcome.reason === 'skipped') {
      scheduleMetadataBackfillAfterTaskIdle(dbPath);
    } else if (outcome.reason === 'locked') {
      scheduleMetadataBackfillAfterLock(dbPath);
    }
  })().finally(() => {
    metadataBackfillInFlight = null;
    if (!pendingMetadataBackfillDbPath || metadataBackfillRetryTimer || metadataBackfillIdleUnsubscribe) {
      return;
    }
    const nextDbPath = pendingMetadataBackfillDbPath;
    pendingMetadataBackfillDbPath = null;
    const nextRows = queryMissingMetadataRows(nextDbPath);
    if (nextRows.length > 0) {
      startMetadataBackfill(nextDbPath, nextRows);
    }
  });

  // 后台运行，不阻塞调用方；异常已在 readSongMetadata 单曲粒度吞掉。
  metadataBackfillInFlight.catch(() => undefined);
}

/**
 * 全库列表 + 归属信息（文件夹视图的建树基准，design.md §3.1）。
 *
 * `roots` 由调用方**一次读取**后传入：响应里的 `roots` 与每条歌曲的 `rootPath`
 * 必须同源，否则"同一次读取"之后再各读一次配置会拿到半新半旧的两份根列表。
 * 去重也在这里做一次，`roots` 与逐条归属共用同一份结果。
 */
export async function handleAllSongs(roots: string[], lyricsRoots: string[] = []): Promise<SongsResponse> {
  const audioRoots = dedupeRoots(roots);
  const effectiveLyricsRoots = dedupeRoots(lyricsRoots.length > 0 ? lyricsRoots : audioRoots);
  const currentDbPath = getCurrentDbPath();
  if (!currentDbPath) {
    return { songs: [], roots: effectiveLyricsRoots };
  }

  let db: Database.Database | undefined;
  try {
    db = openIndexReadOnce(currentDbPath);
    // 曲库列表只收音频（视频不进曲库列表 / 歌单 / 最近播放）；列表序为首次入库顺序。
    const rows = db
      .prepare(
        `
          SELECT
            song_id,
            text_path,
            media_path,
            source_id,
            file_size_bytes,
            modified_at_ms,
            duration_sec,
            meta_title,
            meta_artist,
            meta_album,
            meta_has_cover
          FROM song_state
          WHERE media_kind = 'audio'
          ORDER BY first_seen_at ASC, song_id ASC
        `
      )
      .all() as SongStateRow[];

    // 秒回：缺失 metadata 的行先用 songId 解析的 fallback 展示；
    // 真实 title/artist/album 由后台串行补全（不再 4 路并发 parseFile
    // 轰击库盘——那是列表刷新触发掉盘的根因，ADR-0016）。
    // 外链音源曲目无本地音频文件可供 parseFile，必须排除在补全队列之外（ADR-0077）。
    const missingRows = rows
      .filter((row) => row.meta_title == null && !isExternalAudioSourceId(row.source_id))
      .map((row) => ({ song_id: row.song_id, media_path: row.media_path }));
    startMetadataBackfill(currentDbPath, missingRows);

    const matchedExtraAudioRoots = new Set<string>();
    const songs = rows.map((row): SongListItem => {
      const fallback = parseSongIdFallback(row.song_id);
      const isExternal = isExternalAudioSourceId(row.source_id);
      // 归属基准（ADR-0086 修订 ADR-0035）：音频条目统一优先以 `text_path` 归属有效歌词根，
      // 确保多根同名与跨根借用音频时条目落在文本所在目录；未命中才回落音频根。
      const textMatch = resolveLibraryRoot(row.text_path, effectiveLyricsRoots);
      const fallbackPath = isExternal ? row.text_path : row.media_path;
      const fallbackMatch = textMatch ? null : resolveLibraryRoot(fallbackPath, audioRoots);
      if (fallbackMatch && !effectiveLyricsRoots.includes(fallbackMatch.rootPath)) {
        matchedExtraAudioRoots.add(fallbackMatch.rootPath);
      }
      const match = textMatch ?? fallbackMatch;
      const resolvedDirSource = textMatch ? row.text_path : fallbackPath;
      const dirPath =
        typeof resolvedDirSource === 'string' && resolvedDirSource
          ? path.dirname(resolvedDirSource)
          : typeof row.text_path === 'string'
            ? path.dirname(row.text_path)
            : '';

      if (isExternal) {
        return {
          songId: row.song_id,
          audioPath: '',
          rootPath: match?.rootPath ?? null,
          relativeDir: match?.relativeDir ?? null,
          dirPath,
          fileSize: 0,
          modifiedAt: Number(row.modified_at_ms ?? 0),
          duration: Number(row.duration_sec ?? 0),
          title: fallback.title,
          artist: fallback.artist,
          album: '',
          hasCover: true,
          audioSource: audioSourceKindFromSourceId(row.source_id)
        };
      }
      const displayMeta = resolveCachedSongDisplayMeta(row.song_id, row.meta_title, row.meta_artist, fallback);
      return {
        songId: row.song_id,
        audioPath: row.media_path,
        rootPath: match?.rootPath ?? null,
        relativeDir: match?.relativeDir ?? null,
        dirPath,
        fileSize: Number(row.file_size_bytes ?? 0),
        modifiedAt: Number(row.modified_at_ms ?? 0),
        duration: Number(row.duration_sec ?? 0),
        title: displayMeta.title,
        artist: displayMeta.artist,
        album: row.meta_album || '',
        hasCover: Boolean(row.meta_has_cover),
        audioSource: 'local'
      };
    });

    const responseRoots =
      matchedExtraAudioRoots.size > 0
        ? dedupeRoots([...effectiveLyricsRoots, ...audioRoots.filter((r) => matchedExtraAudioRoots.has(r))])
        : effectiveLyricsRoots;
    return { songs, roots: responseRoots };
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
  modifiedAt?: number;
  fileSize?: number;
  audioSource?: SongAudioSourceKind;
}

interface SongStateRow {
  song_id: string;
  text_path: string;
  /** `song_state.media_path`（0.30.0 由 `audio_path` 改名，ADR-0030 §2）。列表只收音频，故值确为音频文件或外链引用。 */
  media_path: string;
  source_id?: string | null;
  file_size_bytes?: number;
  modified_at_ms?: number;
  duration_sec?: number;
  meta_title?: string | null;
  meta_artist?: string | null;
  meta_album?: string | null;
  meta_has_cover?: number | null;
}

// 读路径自愈点已收敛到唯一入口（ADR-0038 决策 2 / 审计 A-07）：
// `indexDb` 在**任何一次打开索引库**（只读或写）前都会先跑一次
// `migrateIndexSchemaIdentifiers` + `meta_*` 补列，因此本模块不再持有 schema 知识，
// 也不再为了跑迁移而把读路径开成 rw。

interface ResolvedSongMetadata extends SongMetadata {
  cachedTitle: string;
  cachedArtist: string;
}

/**
 * 修正历史缓存在 `song_state.meta_title/meta_artist` 里的旧版目录前缀回落值：
 * 早期代码曾把 `parseSongIdFallback` 的带路径结果直接写入库，导致重建前仍显示 `ASMR/...` 或把含 ` - ` 的父目录拆成歌手。
 */
function resolveCachedSongDisplayMeta(
  songId: string,
  metaTitle: string | null | undefined,
  metaArtist: string | null | undefined,
  fallback: { title: string; artist: string }
): { title: string; artist: string } {
  const stripped = stripAudioRootPrefix(songId);
  const hasDirPrefix = stripped.includes('/') || stripped.includes('\\');

  if (hasDirPrefix && metaTitle) {
    if (
      metaArtist &&
      (metaTitle.includes('/') || metaTitle.includes('\\')) &&
      `${metaArtist} - ${metaTitle}` === stripped
    ) {
      return fallback;
    }
    if (metaTitle === stripped) {
      return {
        title: fallback.title,
        artist: metaArtist || fallback.artist
      };
    }
  }

  return {
    title: metaTitle || fallback.title,
    artist: metaArtist || fallback.artist
  };
}

async function readSongMetadata(songId: string, audioPath: string): Promise<ResolvedSongMetadata> {
  const fallback = parseSongIdFallback(songId);
  try {
    const { parseFile } = await import('music-metadata');
    // 每驱动器互斥（ADR-0016）：与封面解析共享同一队列，避免并发音频解析。
    const metadata = await runExclusivePerDrive(audioPath, () => parseFile(audioPath));
    const cachedTitle = metadata.common.title?.trim() ?? '';
    const cachedArtist = metadata.common.artist?.trim() ?? '';
    return {
      songId,
      title: cachedTitle || fallback.title,
      artist: cachedArtist || fallback.artist,
      album: metadata.common.album || '',
      hasCover: (metadata.common.picture?.length ?? 0) > 0,
      cachedTitle,
      cachedArtist
    };
  } catch {
    return { songId, ...fallback, album: '', hasCover: false, cachedTitle: '', cachedArtist: '' };
  }
}

export async function handleSongMetadata(songId: string): Promise<SongMetadata | null> {
  const currentDbPath = getCurrentDbPath();
  if (!currentDbPath || !songId.trim()) {
    return null;
  }

  // 远程曲目（ADR-0042）：元数据来自 `remote_tracks`（没有本地文件可读）——
  // 底栏 / 全屏面板的标题与歌手因此不再回落到 songId 原文。
  if (isRemoteSongId(songId)) {
    return getRemoteSongMetadata(currentDbPath, songId);
  }

  const audioSource = await resolveAudioSource(currentDbPath, songId);
  if (!audioSource) {
    return null;
  }

  const fallback = parseSongIdFallback(songId);
  if (audioSource.kind === 'external') {
    return {
      songId,
      title: fallback.title,
      artist: fallback.artist,
      album: '',
      hasCover: true,
      audioSource: audioSourceKindFromSourceId(externalSourceIdFromRef(audioSource.sources))
    };
  }
  const audioPath = audioSource.path;

  const fallbackMetadata: SongMetadata = {
    songId,
    title: fallback.title,
    artist: fallback.artist,
    album: '',
    hasCover: false,
    audioSource: 'local'
  };

  let modifiedAt: number;
  let fileSize: number;

  // Fast path: 读缓存只走只读池（读路径不得以 rw 打开，也不得被索引写锁连坐）。
  try {
    const row = openIndexRead(currentDbPath)
      .prepare(
        'SELECT meta_title, meta_artist, meta_album, meta_has_cover, modified_at_ms, file_size_bytes FROM song_state WHERE song_id = ?'
      )
      .get(songId) as
      | {
          meta_title?: string | null;
          meta_artist?: string | null;
          meta_album?: string | null;
          meta_has_cover?: number | null;
          modified_at_ms?: number | null;
          file_size_bytes?: number | null;
        }
      | undefined;

    modifiedAt = Number(row?.modified_at_ms ?? 0);
    fileSize = Number(row?.file_size_bytes ?? 0);

    if (row && row.meta_title != null) {
      // Cache hit — no parseFile needed.
      const displayMeta = resolveCachedSongDisplayMeta(songId, row.meta_title, row.meta_artist, fallback);
      return {
        songId,
        title: displayMeta.title,
        artist: displayMeta.artist,
        album: row.meta_album || '',
        hasCover: Boolean(row.meta_has_cover),
        modifiedAt,
        fileSize,
        audioSource: 'local'
      };
    }
  } catch {
    return fallbackMetadata;
  }

  // Cache miss — parse the audio file once（锁外，慢 I/O），再尽力写回。
  const { cachedTitle, cachedArtist, ...displayMetadata } = await readSongMetadata(songId, audioPath);
  try {
    await runIndexWrite(
      currentDbPath,
      'metadata-backfill',
      (db) => {
        db.prepare(
          'UPDATE song_state SET meta_title = ?, meta_artist = ?, meta_album = ?, meta_has_cover = ? WHERE song_id = ?'
        ).run(cachedTitle, cachedArtist, displayMetadata.album, displayMetadata.hasCover ? 1 : 0, songId);
      },
      // 索引任务在跑时不写回：本次仍返回解析结果，下次切歌再补（幂等）。
      { skipWhen: () => getCurrentIndexTask() !== null }
    );
  } catch {
    // 写回失败不影响本次展示。
  }
  return { ...displayMetadata, modifiedAt, fileSize, audioSource: 'local' };
}

/**
 * 时长回写（播放器实测时长，ADR-0004）。
 *
 * 原先这段 UPDATE 直接写在 HTTP handler 里（审计 A-06）—— 现在归 service，
 * 连接经唯一入口 `indexDb`（ADR-0038 决策 2）。
 */
export type DurationWriteOutcome = 'written' | 'busy' | 'skipped';

export async function updateDurationSec(songId: string, durationSec: number): Promise<DurationWriteOutcome> {
  const currentDbPath = getCurrentDbPath();
  if (!currentDbPath) {
    return 'skipped';
  }

  // 时长回写是后台性质：索引任务在跑（或 CLI 持锁）时不等待、不报错，下次
  // `loadedmetadata` 再回写（ADR-0038 修订注记 2026-11-28）。
  const outcome = await runIndexWrite(
    currentDbPath,
    'song-duration',
    (db) => {
      db.prepare('UPDATE song_state SET duration_sec = ?, updated_at = ? WHERE song_id = ?').run(
        durationSec,
        Date.now(),
        songId
      );
    },
    { skipWhen: () => getCurrentIndexTask() !== null }
  );
  return outcome.ok ? 'written' : 'busy';
}

export async function handleLyricsMetadata(songId: string) {
  const currentDbPath = getCurrentDbPath();
  if (!currentDbPath || !songId.trim()) {
    return null;
  }

  // 远程曲目（ADR-0042）：歌词元信息从 `remote_tracks.lyric_lrc` 现算（与本地文件同一份解析）
  // —— 命中上下文的「歌词元信息」面板对在线歌曲同样可用。
  const metadata = isRemoteSongId(songId)
    ? getRemoteLyricsMetadata(currentDbPath, songId)
    : await readLyricsMetadataFile(currentDbPath, songId);
  if (!metadata) {
    return null;
  }

  // 面板的句级罗马音必须与左侧分词面板同源：按 `lyric_tokens` 的 token 边界整词转换，
  // 不能沿用 `/api/song-lines` 的逐假名单位口径（ADR-0033）。词元与罗马音出自同一次
  // 整首读取，行内分词模式不必另开请求。
  const db = openIndexReadOnce(currentDbPath);
  let dataByTime: Record<string, PerTokenLineData> = {};
  try {
    dataByTime = readPerTokenDataByTime(db, songId);
  } finally {
    db.close();
  }
  const songPrimary = detectSongPrimaryLanguage(metadata.entries.map((entry) => entry.rawText));
  const missingByKey = new Map<string, { rawText: string; language: LanguageCode }>();
  for (const entry of metadata.entries) {
    const timeKey = entry.time.toFixed(3);
    if (dataByTime[timeKey] || !hasTokenizableLineText(entry.rawText)) {
      continue;
    }
    const language = detectLanguage(entry.rawText, { songPrimary });
    if (!language || !isTokenLearningNlpLanguage(language)) {
      continue;
    }
    if (!missingByKey.has(entry.rawText)) {
      missingByKey.set(entry.rawText, { rawText: entry.rawText, language });
    }
  }

  if (missingByKey.size > 0) {
    const analyzer = getAnalyzer();
    if (analyzer) {
      const uniqueTargets = [...missingByKey.values()];
      try {
        const contexts = uniqueTargets.map(() => ({ songPrimary }));
        const batches = analyzer.analyzeBatch
          ? await analyzer.analyzeBatch(
              uniqueTargets.map((item) => item.rawText),
              contexts
            )
          : await Promise.all(uniqueTargets.map((item) => analyzer.analyze(item.rawText, { songPrimary })));
        const liveByText = new Map<string, PerTokenLineData>();
        for (let i = 0; i < uniqueTargets.length; i += 1) {
          const target = uniqueTargets[i];
          const normalized = normalizeAnalyzedLearningTokens(batches[i] ?? [], target.language);
          const lineData = buildPerTokenLineDataFromRows(normalized);
          if (lineData) {
            liveByText.set(target.rawText, lineData);
          }
        }
        for (const entry of metadata.entries) {
          const timeKey = entry.time.toFixed(3);
          if (dataByTime[timeKey]) {
            continue;
          }
          const live = liveByText.get(entry.rawText);
          if (live) {
            dataByTime[timeKey] = live;
          }
        }
      } catch {
        // 按需实时分词失败时保持已有入库数据降级，不阻断歌词元信息展示
      }
    }
  }

  return {
    songId,
    ...metadata,
    entries: metadata.entries.map((entry) => {
      const line = dataByTime[entry.time.toFixed(3)];
      return {
        ...entry,
        language: detectLanguage(entry.rawText, { songPrimary }),
        romajiText: line?.romajiText,
        tokens: line?.tokens
      };
    })
  };
}

export async function handleLineTokens(songId: string, time: number): Promise<LineTokensResponse | null> {
  const currentDbPath = getCurrentDbPath();
  if (!currentDbPath || !songId.trim()) {
    return null;
  }

  let db: Database.Database | undefined;
  let lineTime: number;
  let japaneseRow: { id: number; time: number; raw_text: string };
  let translationRow: { raw_text: string } | undefined;
  let songPrimary: LanguageCode | null;
  let language: LanguageCode | null;
  let tokenRows: LearningLineTokenRow[];

  try {
    db = openIndexReadOnce(currentDbPath);

    // 精确行优先；请求时间偏离行时间戳时退到时间上最近的一行。
    // 纯查询收在 `lineTokenLookup`，测试直接钉住同一生产路径。
    const selectedRows = resolveLineTokenRows(db, songId, time);
    if (selectedRows === null) {
      return null;
    }
    lineTime = selectedRows.lineTime;
    japaneseRow = selectedRows.japaneseRow;
    translationRow = selectedRows.translationRow;
    if (!hasTokenizableLineText(japaneseRow.raw_text)) {
      return null;
    }

    const songRows = db.prepare(SONG_LINES_SQL).all(songId) as Array<{ time: number; raw_text: string }>;
    songPrimary = detectPrimaryLanguageForRows(songRows);
    language = detectLanguage(japaneseRow.raw_text, { songPrimary });

    // 词形学习面从 lyric_tokens 读 token，过滤 unknown 兜底残留；纯内存按需分词在关闭只读连接后执行。
    tokenRows = readLearningLineTokenRows(db, japaneseRow.id, language);
  } finally {
    db?.close();
  }

  if (tokenRows.length === 0 && language && isTokenLearningNlpLanguage(language)) {
    const analyzer = getAnalyzer();
    if (analyzer) {
      try {
        const analyzed = await analyzer.analyze(japaneseRow.raw_text, { songPrimary });
        tokenRows = normalizeAnalyzedLearningTokens(analyzed, language);
      } catch {
        // 按需实时分词失败时保持空词元降级，不阻断播放页
      }
    }
  }

  // 译文来源按媒体类型分叉（ADR-0029 §4 / ADR-0033）：译文轨**不入库**，所以视频条目的
  // 字幕译文只存在于**展示层**（字幕文件）—— 在库里找它结构上不可能找到，这是既有缺陷的根因。
  // ⚠️ 判媒体类型统一走 `resolveSongMediaKind`（列存在性守卫只在那里有一份），不要自己查列。
  let translationText: string | undefined;
  let isExternalLrc = false;
  const textPath = await resolveTextPath(currentDbPath, songId);
  const isSubtitleText = Boolean(textPath && detectSubtitleFormat(textPath));
  if (resolveSongMediaKind(currentDbPath, songId) === 'video' || isSubtitleText) {
    // 视频字幕与音频字幕共用同一字幕分组译文路径（`buildLyricsEntries`）。
    const metadata = await readLyricsMetadataFile(currentDbPath, songId);
    translationText = pickTranslationTextAtTime(metadata?.entries ?? [], lineTime);
  } else {
    // 音频条目：维持既有 DB 逻辑，行为逐字不变（R4.5）。
    translationText = translationRow?.raw_text;
    isExternalLrc =
      translationRow !== undefined && (textPath !== null ? isAudioLyricSourcePath(textPath) : isRemoteSongId(songId));
  }

  const tokens = tokenRows.map(mapLearningTokenRowToDetail);

  // 日语生成假名注音 + 分词罗马音；中文生成拼音注音（无罗马音）；韩语生成修订版罗马字（无注音）。
  let rubyText: string | undefined;
  let romajiText: string | undefined;
  if (language === JAPANESE_READING_LANGUAGE) {
    const displayTokens = tokenRows
      .filter((token) => token.lang === JAPANESE_READING_LANGUAGE)
      .map((token) => ({
        surface: token.surface,
        reading: token.reading ?? undefined
      }));
    rubyText = await buildFuriganaHtmlWithFallback(japaneseRow.raw_text, displayTokens);
    // 句级罗马音**按分词**分段（每个 token 整词转换，单空格连接）—— 与滚动歌词的逐假名单位
    // 口径刻意不同源（ADR-0033）。`tokens[].romaji` 仍是单 token 粒度，不随本行改变。
    romajiText = buildPerTokenRomajiText(displayTokens);
  } else if (language === 'zh') {
    const displayTokens = tokenRows
      .filter((token) => token.lang === 'zh')
      .map((token) => ({
        surface: token.surface,
        reading: token.reading ?? undefined
      }));
    if (displayTokens.some((token) => Boolean(token.reading))) {
      rubyText = buildFuriganaHtml(japaneseRow.raw_text, displayTokens);
    }
  } else if (language === 'ko') {
    const koTokens = tokenRows.filter((token) => token.lang === 'ko');
    romajiText =
      koTokens.length > 0
        ? buildKoreanPerTokenRomajiText(koTokens) || undefined
        : romanizeKorean(japaneseRow.raw_text) || undefined;
  }

  return {
    songId,
    time: Number(japaneseRow.time),
    rawText: japaneseRow.raw_text,
    language,
    rubyText,
    romajiText,
    translationText,
    ...(isExternalLrc ? { isExternalLrc: true } : {}),
    tokens
  };
}
