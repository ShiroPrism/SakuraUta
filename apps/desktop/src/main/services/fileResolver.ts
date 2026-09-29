import path from 'node:path';
import { access, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import Database from 'better-sqlite3';
import { parseFile } from 'music-metadata';
import { resolveIndexColumn } from '@okashi/core';
import { detectSubtitleFormat, parseSubtitle } from '@okashi/lyric-parser';

export interface LyricsMetadataTag {
  key: string;
  label: string;
  value: string;
  rawText: string;
}

export interface LyricsMetadataEntry {
  time: number;
  timestampLabel: string;
  rawText: string;
  translationText?: string;
}

export interface LyricsFileMetadata {
  sourcePath: string;
  tags: LyricsMetadataTag[];
  entries: LyricsMetadataEntry[];
}

export type CoverSource =
  | {
      kind: 'embedded';
      data: Buffer;
      mimeType: string;
    }
  | {
      kind: 'file';
      path: string;
    };

const EMBEDDED_CACHE_EXTENSIONS = ['jpg', 'png', 'webp', 'gif', 'bin'] as const;
const pendingCoverResolutions = new Map<string, Promise<CoverSource | null>>();

/**
 * 每驱动器串行执行器（ADR-0016 查询路径）：同一驱动器（盘符/根）上的
 * 重型音频 I/O（封面解析 parseFile、metadata 补全）在此排队执行——
 * 任何时刻对同一块盘最多 1 个未完成请求，与 indexer 的串行模型一致，
 * 避免列表刷新/封面加载对慢速 U 盘形成并发轰击（掉盘根因之一）。
 * 轻量操作（stat/access/播放流）不经过此队列。
 */
const driveQueues = new Map<string, Promise<void>>();

export async function runExclusivePerDrive<T>(drivePath: string, task: () => Promise<T>): Promise<T> {
  const key = path.parse(path.resolve(drivePath)).root.toLowerCase();
  const previous = driveQueues.get(key) ?? Promise.resolve();
  const result = (async () => {
    await previous;
    return task();
  })();
  const tail = result.then(
    () => undefined,
    () => undefined
  );
  driveQueues.set(key, tail);
  void tail.then(() => {
    if (driveQueues.get(key) === tail) {
      driveQueues.delete(key);
    }
  });
  return result;
}

function normalizeImageMimeType(format: string | undefined): string {
  switch (format?.toLowerCase()) {
    case 'image/jpeg':
    case 'jpeg':
    case 'jpg':
      return 'image/jpeg';
    case 'image/png':
    case 'png':
      return 'image/png';
    case 'image/webp':
    case 'webp':
      return 'image/webp';
    case 'image/gif':
    case 'gif':
      return 'image/gif';
    default:
      return 'application/octet-stream';
  }
}

function mimeTypeToExtension(mimeType: string): string {
  if (mimeType === 'image/jpeg') return 'jpg';
  if (mimeType === 'image/png') return 'png';
  if (mimeType === 'image/webp') return 'webp';
  if (mimeType === 'image/gif') return 'gif';
  return 'bin';
}

function computeCoverCacheKey(audioPath: string, fileSize: number, mtimeMs: number): string {
  return createHash('sha1')
    .update(audioPath)
    .update('|')
    .update(String(fileSize))
    .update('|')
    .update(String(Math.floor(mtimeMs)))
    .digest('hex');
}

function getCoverCacheDir(dbPath: string): string {
  return path.join(path.dirname(dbPath), 'cover-cache');
}

function getNoEmbeddedMarkerPath(cacheDir: string, cacheKey: string): string {
  return path.join(cacheDir, `${cacheKey}.none`);
}

async function findCachedEmbeddedCoverPath(cacheDir: string, cacheKey: string): Promise<string | null> {
  for (const ext of EMBEDDED_CACHE_EXTENSIONS) {
    const candidatePath = path.join(cacheDir, `${cacheKey}.${ext}`);
    try {
      await access(candidatePath);
      return candidatePath;
    } catch {
      continue;
    }
  }

  return null;
}

async function writeEmbeddedCoverCache(
  cacheDir: string,
  cacheKey: string,
  data: Buffer,
  mimeType: string
): Promise<string> {
  await mkdir(cacheDir, { recursive: true });
  const extension = mimeTypeToExtension(mimeType);
  const filePath = path.join(cacheDir, `${cacheKey}.${extension}`);
  await writeFile(filePath, data);
  return filePath;
}

async function markNoEmbeddedCover(cacheDir: string, cacheKey: string): Promise<void> {
  await mkdir(cacheDir, { recursive: true });
  await writeFile(getNoEmbeddedMarkerPath(cacheDir, cacheKey), '');
}

// arch-gate:allow-single-db-entry 现状：本模块自持只读连接池（审计 A-07 的 8 个入口之一）。
// 由 C2（.trellis/tasks/09-29-single-db-entry）收敛到 main/services/indexDb.ts 后删除本豁免。
// Persistent read-only DB connection cache — avoids repeated open/close overhead
// on every resolveAudioPath/resolveTextPath call (better-sqlite3 is synchronous,
// each open/close blocks the event loop).
const readOnlyDbCache = new Map<string, Database.Database>();

function getReadOnlyDb(dbPath: string): Database.Database {
  let db = readOnlyDbCache.get(dbPath);
  if (!db) {
    db = new Database(dbPath, { readonly: true });
    db.pragma('journal_mode = WAL');
    readOnlyDbCache.set(dbPath, db);
  }
  return db;
}

export function closeReadOnlyDbs(): void {
  for (const db of readOnlyDbCache.values()) {
    try {
      db.close();
    } catch {
      // ignore
    }
  }
  readOnlyDbCache.clear();
}

// In-memory cache for audioPath/textPath lookups (songId → path).
// song_state paths don't change during a session (only on rebuild/index).
const audioPathCache = new Map<string, string | null>();
const textPathCache = new Map<string, string | null>();

export function clearPathCaches(): void {
  audioPathCache.clear();
  textPathCache.clear();
}

/**
 * `song_state.media_kind`（ADR-0027）是后加列：旧库在首次重建/增量索引
 * （indexer 的 `ensureSchema`）之前没有它，而本模块是纯只读路径、可能先于任何一次
 * 索引被调用（`songLibraryService.ensureSongMetadataColumns` 面对的是同一个时序，
 * 因此在读路径上自检列存在性不是新花样）。
 */
function hasColumn(db: Database.Database, table: string, column: string): boolean {
  const columns = db.prepare(`PRAGMA table_info(${table});`).all() as Array<{ name: string }>;
  return columns.some((item) => item.name === column);
}

export async function resolveAudioPath(dbPath: string, songId: string): Promise<string | null> {
  if (!dbPath || !songId.trim()) {
    return null;
  }

  const cacheKey = `${dbPath}::${songId}`;
  if (audioPathCache.has(cacheKey)) {
    return audioPathCache.get(cacheKey) ?? null;
  }

  const db = getReadOnlyDb(dbPath);
  // 列名在 0.30.0 由 `audio_path` 改为 `media_path`（ADR-0030 §2）。用「现名优先 → 旧名兜底」，
  // 覆盖「新代码遇到尚未迁移的旧库」这一窗口（读路径可能先于任何一次索引运行）。
  // 别名 `AS path` 把列名差异吃掉，行类型因此与列名无关。
  const mediaColumn = resolveIndexColumn(db, 'song_state', 'media_path', 'audio_path');
  // 视频条目的 `media_path` 存的是**视频文件**，它绝不是 `<audio>` 的合法源
  // （`.mkv` 会被当音频喂进去），因此在这里就排除。
  // 老库没有 media_kind 列时退回旧查询：那里不可能存在视频条目，两种查询等价。
  const query = hasColumn(db, 'song_state', 'media_kind')
    ? `SELECT ${mediaColumn} AS path FROM song_state WHERE song_id = ? AND media_kind <> 'video' LIMIT 1`
    : `SELECT ${mediaColumn} AS path FROM song_state WHERE song_id = ? LIMIT 1`;
  const row = db.prepare(query).get(songId) as { path?: string } | undefined;

  const result = row?.path ?? null;
  audioPathCache.set(cacheKey, result);
  return result;
}

/**
 * 解析条目的**文本文件**路径：音频条目是 `.lrc`，视频条目是**首选字幕**（`.ass` / `.srt`）。
 *
 * 0.30.0 由 `resolveLyricsPath` 改名（ADR-0030 §2）：旧名对视频条目说谎 —— 它返回的确实是字幕，
 * 而 `text` 同时覆盖歌词与字幕，不预设格式。与列 `song_state.text_path` 同词。
 */
export async function resolveTextPath(dbPath: string, songId: string): Promise<string | null> {
  if (!dbPath || !songId.trim()) {
    return null;
  }

  const cacheKey = `${dbPath}::${songId}`;
  if (textPathCache.has(cacheKey)) {
    return textPathCache.get(cacheKey) ?? null;
  }

  const db = getReadOnlyDb(dbPath);
  const textColumn = resolveIndexColumn(db, 'song_state', 'text_path', 'lrc_path');
  const row = db.prepare(`SELECT ${textColumn} AS path FROM song_state WHERE song_id = ? LIMIT 1`).get(songId) as
    { path?: string } | undefined;

  const result = row?.path ?? null;
  textPathCache.set(cacheKey, result);
  return result;
}

/**
 * 读取条目所属的媒体类型（ADR-0027 的判别列）。
 *
 * `media_kind` 是后加列：旧库在 indexer 的 `ensureSchema` 之前没有它，那时也不可能
 * 存在视频条目，因此按 `'audio'` 兜底（与 `resolveAudioPath` 的守卫同源）。
 *
 * ⚠️ **所有读路径判媒体类型都必须走本函数**（不要自己去 `SELECT media_kind`）：列存在性
 * 守卫只在这里有一份，自己去查会让"旧库缺列"的兜底漏一处。`handleLineTokens` 的
 * 译文分叉也复用它 —— 与 `readLyricsMetadataFile` 内部用**同一个**判别器，两处不可能分叉。
 */
export function resolveSongMediaKind(dbPath: string, songId: string): 'audio' | 'video' {
  const db = getReadOnlyDb(dbPath);
  if (!hasColumn(db, 'song_state', 'media_kind')) {
    return 'audio';
  }
  const row = db.prepare('SELECT media_kind FROM song_state WHERE song_id = ? LIMIT 1').get(songId) as
    { media_kind?: string } | undefined;
  return row?.media_kind === 'video' ? 'video' : 'audio';
}

export function getAudioMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.m4a') return 'audio/mp4';
  if (ext === '.flac') return 'audio/flac';
  if (ext === '.wav') return 'audio/wav';
  if (ext === '.ogg') return 'audio/ogg';
  if (ext === '.aac') return 'audio/aac';
  return 'application/octet-stream';
}

export function getImageMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.bmp') return 'image/bmp';
  return 'application/octet-stream';
}

export async function resolveEmbeddedCover(audioPath: string): Promise<{ data: Buffer; mimeType: string } | null> {
  try {
    const metadata = await parseFile(audioPath);
    const picture = metadata.common.picture?.find((item) => item.data && item.data.length > 0);
    if (!picture?.data) {
      return null;
    }

    return {
      data: Buffer.from(picture.data),
      mimeType: normalizeImageMimeType(picture.format)
    };
  } catch {
    return null;
  }
}

export async function resolveDirectoryCover(audioPath: string): Promise<string | null> {
  const directory = path.dirname(audioPath);
  const candidates = [
    'cover.jpg',
    'cover.jpeg',
    'cover.png',
    'cover.webp',
    'folder.jpg',
    'folder.jpeg',
    'folder.png',
    'folder.webp'
  ];

  for (const fileName of candidates) {
    const candidatePath = path.join(directory, fileName);
    try {
      await access(candidatePath);
      return candidatePath;
    } catch {
      continue;
    }
  }

  return null;
}

export async function resolveCoverSource(dbPath: string, songId: string): Promise<CoverSource | null> {
  const audioPath = await resolveAudioPath(dbPath, songId);
  if (!audioPath) {
    return null;
  }

  const inFlightKey = `${dbPath}::${songId}`;
  const inFlight = pendingCoverResolutions.get(inFlightKey);
  if (inFlight) {
    return inFlight;
  }

  const resolvePromise = runExclusivePerDrive(audioPath, async (): Promise<CoverSource | null> => {
    let audioStat;
    try {
      audioStat = await stat(audioPath);
    } catch {
      return null;
    }

    const cacheDir = getCoverCacheDir(dbPath);
    const cacheKey = computeCoverCacheKey(audioPath, audioStat.size, audioStat.mtimeMs);

    const cachedEmbeddedPath = await findCachedEmbeddedCoverPath(cacheDir, cacheKey);
    if (cachedEmbeddedPath) {
      return {
        kind: 'file',
        path: cachedEmbeddedPath
      };
    }

    const noEmbeddedMarkerPath = getNoEmbeddedMarkerPath(cacheDir, cacheKey);
    const hasNoEmbeddedMarker = await access(noEmbeddedMarkerPath)
      .then(() => true)
      .catch(() => false);

    if (!hasNoEmbeddedMarker) {
      const embeddedCover = await resolveEmbeddedCover(audioPath);
      if (embeddedCover) {
        const cachedPath = await writeEmbeddedCoverCache(
          cacheDir,
          cacheKey,
          embeddedCover.data,
          embeddedCover.mimeType
        );
        return {
          kind: 'file',
          path: cachedPath
        };
      }

      await markNoEmbeddedCover(cacheDir, cacheKey);
    }

    const directoryCoverPath = await resolveDirectoryCover(audioPath);
    if (directoryCoverPath) {
      return {
        kind: 'file',
        path: directoryCoverPath
      };
    }

    return null;
  });

  pendingCoverResolutions.set(inFlightKey, resolvePromise);

  try {
    return await resolvePromise;
  } finally {
    pendingCoverResolutions.delete(inFlightKey);
  }
}

const METADATA_LABELS: Record<string, string> = {
  ti: '标题',
  ar: '歌手',
  al: '专辑',
  by: '制作者',
  offset: '偏移',
  re: '编辑器',
  ve: '版本'
};

const TIMESTAMP_REGEX = /\[(\d{2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
const METADATA_REGEX = /^\[([A-Za-z][\w-]*):(.*)\]$/;
const KANA_CHAR_PATTERN = /[\u3040-\u30ff]/;

function containsKanaChars(text: string): boolean {
  return KANA_CHAR_PATTERN.test(text);
}

function formatTimestampLabel(time: number): string {
  const safeTime = Number.isFinite(time) ? Math.max(0, time) : 0;
  const minutes = Math.floor(safeTime / 60);
  const seconds = Math.floor(safeTime % 60);
  const hundredths = Math.floor((safeTime - Math.floor(safeTime)) * 100);
  return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}.${hundredths.toString().padStart(2, '0')}`;
}

interface TimedLine {
  time: number;
  rawText: string;
  order: number;
}

/**
 * 展示口径：同时间戳分组 → 含假名者当主行 → 另一条当译文。
 *
 * ⚠️ 与**入库**口径（字幕的「样式族」判定，ADR-0029 §3）是**两条独立判定、刻意不同源**：
 * 这里服务的是「同时间戳一组内挑行」，要同时兼容 LRC（`[00:12.34]日文` + 译文行）与
 * 字幕（ASS 的 JP/CN 成对同时间戳）两种来源；入库要的是发布组显式给出的确定性语义。
 * 改动任一处前先读 ADR-0029 后果 2。
 *
 * ⚠️ 不得在此另写一份字幕解析后的分组实现 —— 字幕分支把 `timedCandidates` 直接喂进来，
 * 与本函数的 LRC 调用方共用同一段逻辑（C1 design.md §7）。
 */
function buildLyricsEntries(timedLines: TimedLine[]): LyricsMetadataEntry[] {
  const grouped = new Map<string, TimedLine[]>();
  for (const line of timedLines) {
    const key = line.time.toFixed(3);
    const group = grouped.get(key);
    if (group) {
      group.push(line);
    } else {
      grouped.set(key, [line]);
    }
  }

  return [...grouped.values()]
    .map((group) => group.sort((left, right) => left.order - right.order))
    .map((group) => {
      const japaneseLine = group.find((item) => containsKanaChars(item.rawText));
      const primary = japaneseLine ?? group[0];
      const noKanaInGroup = group.every((item) => !containsKanaChars(item.rawText));
      const translation = noKanaInGroup
        ? group[1]
        : group.find((item) => item !== primary && !containsKanaChars(item.rawText));

      return {
        time: primary.time,
        timestampLabel: formatTimestampLabel(primary.time),
        rawText: primary.rawText,
        translationText: translation?.rawText
      };
    })
    .sort((left, right) => left.time - right.time);
}

/**
 * 取与给定时点最接近（容差内）的条目译文；无则 `undefined`。
 *
 * ⚠️ 本函数**只做按时间查表**：译文与主行怎么配对、什么时候算"同一条"完全归
 * `buildLyricsEntries`（译文归并的实现只有那里一处，见 ADR-0029 §4 / ADR-0033）。
 * 调用方（`handleLineTokens` 的视频分支）把它的 `entries` 原样喂进来，从而与视频字幕面板
 * 读到**逐字相同**的译文（R4.4）。
 */
export function pickTranslationTextAtTime(
  entries: LyricsMetadataEntry[],
  time: number,
  tolerance = 0.05
): string | undefined {
  let best: LyricsMetadataEntry | undefined;
  for (const entry of entries) {
    const delta = Math.abs(entry.time - time);
    if (delta < tolerance && (!best || delta < Math.abs(best.time - time))) {
      best = entry;
    }
  }
  return best?.translationText;
}

export async function readLyricsMetadataFile(dbPath: string, songId: string): Promise<LyricsFileMetadata | null> {
  const textPath = await resolveTextPath(dbPath, songId);
  if (!textPath) {
    return null;
  }

  const content = await readFile(textPath, 'utf8');

  // 视频条目的 `text_path` 存的是**字幕文件**（ADR-0030 §2 的中性列名），而 `resolveTextPath`
  // 返回的正是它 —— 函数名与列名同词，不再有「resolveLyricsPath 却返回字幕」这种错位。
  // 字幕没有 `[ti:]` / `[ar:]` 这类标签 → `tags` 恒为空数组；
  // entries 走与 LRC 分支**同一段**分组逻辑，形状一字不变（C1 design.md §7 / R5.5）。
  if (resolveSongMediaKind(dbPath, songId) === 'video') {
    const format = detectSubtitleFormat(textPath);
    if (!format) {
      // 不变量被破坏（扫描器只配 `.ass` / `.srt`）：给空视图而不是把字幕按 LRC 解析成垃圾。
      return { sourcePath: textPath, tags: [], entries: [] };
    }
    const { timedCandidates } = parseSubtitle(content, format);
    return { sourcePath: textPath, tags: [], entries: buildLyricsEntries(timedCandidates) };
  }

  const tags: LyricsMetadataTag[] = [];
  const timedLines: TimedLine[] = [];
  let order = 0;

  for (const sourceLine of content.split(/\r\n|\n|\r/)) {
    const trimmedLine = sourceLine.trim();
    if (!trimmedLine) {
      continue;
    }

    const matches = [...trimmedLine.matchAll(TIMESTAMP_REGEX)];
    if (matches.length > 0) {
      const rawText = trimmedLine.replace(TIMESTAMP_REGEX, '').trim();
      for (const match of matches) {
        const minutes = Number(match[1]);
        const seconds = Number(match[2]);
        const fraction = match[3] ?? '0';
        const milli = Number(fraction.padEnd(3, '0').slice(0, 3));
        timedLines.push({
          time: minutes * 60 + seconds + milli / 1000,
          rawText,
          order: (order += 1)
        });
      }
      continue;
    }

    const metadataMatch = trimmedLine.match(METADATA_REGEX);
    if (!metadataMatch) {
      continue;
    }

    const key = metadataMatch[1].trim().toLowerCase();
    const value = metadataMatch[2].trim();
    tags.push({
      key,
      label: METADATA_LABELS[key] ?? key.toUpperCase(),
      value,
      rawText: trimmedLine
    });
  }

  return {
    sourcePath: textPath,
    tags,
    entries: buildLyricsEntries(timedLines)
  };
}
