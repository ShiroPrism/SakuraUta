import path from 'node:path';
import Database from 'better-sqlite3';

import { migrateIndexSchemaIdentifiers, resolveIndexColumn } from '@okashi/core';
import {
  buildFuriganaHtml,
  buildPerTokenRomajiText,
  toRomajiFromKana,
  formatKanaAsSpacedRomaji,
  restoreLatinSpacingFromRawText,
  toHiragana,
  type DisplayToken
} from '@okashi/jp-nlp';

import {
  pickTranslationTextAtTime,
  readLyricsMetadataFile,
  resolveAudioPath,
  resolveSongMediaKind,
  runExclusivePerDrive
} from './fileResolver.js';
import { dedupeRoots, resolveLibraryRoot } from './libraryRoots.js';
import { emitLibraryUpdated } from './libraryEvents.js';
import { getAnalyzer, getCurrentDbPath } from './searchRuntime.js';

// arch-gate:allow-single-db-entry 现状：本模块 5 处自开连接（含读路径以 rw 打开，审计 A-07）。
// 由 C2（.trellis/tasks/09-29-single-db-entry）收敛到 main/services/indexDb.ts 后删除本豁免。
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
          SELECT id, timestamp AS time, original_text AS raw_text, end_sec AS end_time
          FROM song_lyrics
          WHERE song_id = ?
          ORDER BY timestamp ASC
        `
      )
      .all(songId) as Array<{ id: number; time: number; raw_text: string; end_time: number | null }>;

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
          // 字幕**自带**结束时间（ADR-0032）；`.lrc` 行恒为 null（它没有结束时间）。
          // 消费方据此决定"播到自带句尾"还是退回"下一行 − 0.2s"的推断。
          endTime: row.end_time === null ? null : Number(row.end_time),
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
 * 防重入：同一时刻只跑一轮；期间新出现的缺失行等下一轮 /api/songs 触发。
 */
let metadataBackfillInFlight: Promise<void> | null = null;

function startMetadataBackfill(dbPath: string, missingRows: Array<{ song_id: string; media_path: string }>): void {
  if (metadataBackfillInFlight || missingRows.length === 0) {
    return;
  }

  metadataBackfillInFlight = (async () => {
    const db = new Database(dbPath);
    try {
      ensureSongMetadataColumns(db);
      const cacheMetadata = db.prepare(
        'UPDATE song_state SET meta_title = ?, meta_artist = ?, meta_album = ?, meta_has_cover = ? WHERE song_id = ?'
      );
      for (const row of missingRows) {
        try {
          const metadata = await readSongMetadata(row.song_id, row.media_path);
          cacheMetadata.run(metadata.title, metadata.artist, metadata.album, metadata.hasCover ? 1 : 0, row.song_id);
        } catch {
          // 单曲失败不阻断后续补全
        }
      }
    } finally {
      db.close();
    }
    emitLibraryUpdated('metadata');
  })().finally(() => {
    metadataBackfillInFlight = null;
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
export async function handleAllSongs(roots: string[]): Promise<SongsResponse> {
  const libraryRoots = dedupeRoots(roots);
  const currentDbPath = getCurrentDbPath();
  if (!currentDbPath) {
    return { songs: [], roots: libraryRoots };
  }

  let db: Database.Database | undefined;
  try {
    db = new Database(currentDbPath);
    ensureSongStateSchema(db);
    const columns = new Set(
      (db.prepare('PRAGMA table_info(song_state)').all() as Array<{ name: string }>).map((c) => c.name)
    );
    // 曲库列表**只收音频**（父任务 design.md 的 Out：视频不进曲库列表 / 歌单 / 最近播放）。
    // 视频条目的 `songId` 带 `video:` 前缀、`media_path` 存的是视频文件，混进来会让标题
    // fallback 带前缀、点播放 404（`resolveAudioPath` 已排除视频）。
    // `media_kind` 是后加列：旧库缺列时退回旧查询（那时不可能有视频条目）。
    const mediaKindFilter = columns.has('media_kind') ? "WHERE media_kind = 'audio'" : '';
    const mediaColumn = resolveIndexColumn(db, 'song_state', 'media_path', 'audio_path');
    const rows = db
      .prepare(
        `
          SELECT
            song_id,
            ${mediaColumn} AS media_path,
            ${columns.has('file_size_bytes') ? 'file_size_bytes' : '0'} AS file_size_bytes,
            ${columns.has('modified_at_ms') ? 'modified_at_ms' : '0'} AS modified_at_ms,
            ${columns.has('duration_sec') ? 'duration_sec' : '0'} AS duration_sec,
            meta_title,
            meta_artist,
            meta_album,
            meta_has_cover
          FROM song_state
          ${mediaKindFilter}
          ORDER BY song_id ASC
        `
      )
      .all() as SongStateRow[];

    // 秒回：缺失 metadata 的行先用 songId 解析的 fallback 展示；
    // 真实 title/artist/album 由后台串行补全（不再 4 路并发 parseFile
    // 轰击库盘——那是列表刷新触发掉盘的根因，ADR-0016）。
    const missingRows = rows
      .filter((row) => row.meta_title == null)
      .map((row) => ({ song_id: row.song_id, media_path: row.media_path }));
    startMetadataBackfill(currentDbPath, missingRows);

    const songs = rows.map((row): SongListItem => {
      const fallback = parseSongIdFallback(row.song_id);
      // 归属基准 = `media_path` 相对**音频扫描根**（不是 songId —— 那个相对的是歌词根，
      // 两者可分开配置，见 ADR-0035）。无归属时两个字段为 null，条目仍带 dirPath 照常返回，
      // 由 renderer 收进「未归属」节点，不静默消失（prd R9）。
      const match = resolveLibraryRoot(row.media_path, libraryRoots);
      return {
        songId: row.song_id,
        audioPath: row.media_path,
        rootPath: match?.rootPath ?? null,
        relativeDir: match?.relativeDir ?? null,
        dirPath: typeof row.media_path === 'string' ? path.dirname(row.media_path) : '',
        fileSize: Number(row.file_size_bytes ?? 0),
        modifiedAt: Number(row.modified_at_ms ?? 0),
        duration: Number(row.duration_sec ?? 0),
        title: row.meta_title || fallback.title,
        artist: row.meta_artist || fallback.artist,
        album: row.meta_album || '',
        hasCover: Boolean(row.meta_has_cover)
      };
    });

    return { songs, roots: libraryRoots };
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
  /** `song_state.media_path`（0.30.0 由 `audio_path` 改名，ADR-0030 §2）。列表只收音频，故值确为音频文件。 */
  media_path: string;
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

/**
 * **读路径自愈点**（ADR-0030 §3 的第 ① 层）：打开即迁移，用户不需要任何手动重建。
 *
 * 为什么必须在读路径上也做一次：写路径的权威迁移点是 `indexer.ensureSchema()`，但它只在
 * index / rebuild / backfill / enrich 时被调用，而本函数所在的读路径是**纯只读**的、
 * 可能先于任何一次索引运行。缺这一层，「新代码 + 未迁移的旧库」会查询不存在的列名 ——
 * 表现为打开应用就查不到歌，且没有任何解释。
 *
 * 这是一个**有先例**的位置：`ensureSongMetadataColumns` 本就在读路径上
 * `new Database(path)` 读写并 `ADD COLUMN`（见 ADR-0030 §3）。
 *
 * ⚠️ 改名清单本身**不是**在这里定义的 —— 它来自 `@okashi/core` 的
 * `migrateIndexSchemaIdentifiers()`，与 indexer 共用同一份实现。desktop 刻意不依赖
 * `@okashi/indexer`（那会把 jp-nlp / lindera 原生绑定与 music-metadata 一起打进 main 进程），
 * 若各写一份清单就会产生两份会漂移的改名表 —— 而消除这类漂移正是本次重构的目的。
 */
function ensureSongStateSchema(db: Database.Database): void {
  migrateIndexSchemaIdentifiers(db);
  ensureSongMetadataColumns(db);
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
    // 每驱动器互斥（ADR-0016）：与封面解析共享同一队列，避免并发音频解析。
    const metadata = await runExclusivePerDrive(audioPath, () => parseFile(audioPath));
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

    // 译文来源按媒体类型分叉（ADR-0029 §4 / ADR-0033）：译文轨**不入库**，所以视频条目的
    // 字幕译文只存在于**展示层**（字幕文件）—— 在库里找它结构上不可能找到，这是既有缺陷的根因。
    // ⚠️ 判媒体类型统一走 `resolveSongMediaKind`（列存在性守卫只在那里有一份），不要自己查列。
    let translationText: string | undefined;
    if (resolveSongMediaKind(currentDbPath, songId) === 'video') {
      // 与视频字幕面板**同一条**路径（`buildLyricsEntries` 的同时间戳分组口径），
      // 保证两处显示同一行的译文逐字相同（R4.4）。
      // ⚠️ 每次请求读 + 解析整份字幕文件，无缓存 —— 这是 design D5 显式接受的代价（R4.7 / I5）。
      const metadata = await readLyricsMetadataFile(currentDbPath, songId);
      translationText = pickTranslationTextAtTime(metadata?.entries ?? [], time);
    } else {
      // 音频条目：维持既有 DB 逻辑，行为逐字不变（R4.5）。
      translationText = translationRow?.raw_text;
    }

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

    // Build tokens array with romaji
    const tokens = tokenRows.map((row) => {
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
        romaji
      };
    });

    // Build ruby and romaji text for display
    const displayTokens = tokenRows.map((t) => ({
      surface: t.surface,
      reading: t.reading ?? undefined
    }));
    const rubyText = await buildFuriganaHtmlWithFallback(japaneseRow.raw_text, displayTokens);
    // 句级罗马音**按分词**分段（每个 token 整词转换，单空格连接）—— 与滚动歌词的逐假名单位
    // 口径刻意不同源（ADR-0033）。`tokens[].romaji` 仍是单 token 粒度，不随本行改变。
    const romajiText = buildPerTokenRomajiText(displayTokens);

    return {
      songId,
      time: Number(japaneseRow.time),
      rawText: japaneseRow.raw_text,
      rubyText,
      romajiText,
      translationText,
      tokens
    };
  } finally {
    db?.close();
  }
}
