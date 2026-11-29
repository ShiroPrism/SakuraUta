import path from 'node:path';
import { access, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { parseFile } from 'music-metadata';
import {
  decodeSubtitleBuffer,
  detectSubtitleFormat,
  normalizeYoutubeVideoId,
  parseSubtitle
} from '@okashi/lyric-parser';
import {
  EXTERNAL_AUDIO_SOURCE_IDS,
  externalAudioCacheKey,
  formatCanonicalNeteaseSongUrl,
  formatCanonicalYoutubeUrl,
  isExternalAudioSourceId,
  isSutaBundlePath,
  normalizeNeteaseSongId,
  parseExternalMediaRef,
  parseSutaContainer,
  timedLyricGroupKey,
  type ExternalAudioSourceRef
} from '@okashi/core';
import type { LyricsEditTokenRef } from '@shared/types/lyrics.js';

import { openIndexRead } from './indexDb.js';

export interface LyricsMetadataTag {
  key: string;
  label: string;
  value: string;
  rawText: string;
  /** 标签值可安全打开的外链；当前仅 YouTube 音源标签提供。 */
  href?: string;
}

export interface LyricsMetadataEntry {
  time: number;
  timestampLabel: string;
  rawText: string;
  translationText?: string;
  /** 按分词口径生成的句级罗马音（与左侧分词面板同源）。 */
  romajiText?: string;
  /** 仅本地 LRC：该显示条目对应的源文件时间戳 token。 */
  editGroup?: LyricsEditTokenRef[];
}

export interface LyricsFileMetadata {
  sourcePath: string;
  /** 来源是真实本地文件还是在线歌词；renderer 据此决定是否提供“在文件管理器中显示”。 */
  sourceKind: 'local-file' | 'online';
  tags: LyricsMetadataTag[];
  entries: LyricsMetadataEntry[];
  /** 仅本地 LRC：保存前冲突检测用的内容指纹。 */
  sourceFingerprint?: string;
  /** 只有本地音频 `.lrc` 为 true；远程/字幕为 false。 */
  editable?: boolean;
}

export type AudioSource =
  | {
      kind: 'local';
      path: string;
    }
  | {
      kind: 'external';
      sources: ExternalAudioSourceRef;
      textPath: string;
    };

export type CoverSource =
  | {
      kind: 'embedded';
      data: Buffer;
      mimeType: string;
    }
  | {
      kind: 'file';
      path: string;
    }
  | {
      kind: 'external-cover';
      sources: ExternalAudioSourceRef;
      fallbackPath?: string;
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

// 只读连接池已收敛到唯一入口（ADR-0038 决策 2 / 审计 A-07）：本模块不再自己 open，
// 只读句柄归 `indexDb` 池所有（调用方不得 close）。
const getReadOnlyDb = openIndexRead;

// In-memory cache for audioPath/textPath lookups (songId → path).
// song_state paths don't change during a session (only on rebuild/index).
const audioSourceCache = new Map<string, AudioSource | null>();
const textPathCache = new Map<string, string | null>();

export function clearPathCaches(): void {
  audioSourceCache.clear();
  textPathCache.clear();
}

/**
 * 解析条目的音频来源：区分本地磁盘音频与 `.suta` 多平台外链音源（ADR-0077 / ADR-0080）。
 */
export async function resolveAudioSource(dbPath: string, songId: string): Promise<AudioSource | null> {
  if (!dbPath || !songId.trim()) {
    return null;
  }

  const cacheKey = `${dbPath}::${songId}`;
  if (audioSourceCache.has(cacheKey)) {
    return audioSourceCache.get(cacheKey) ?? null;
  }

  const db = getReadOnlyDb(dbPath);
  const row = db
    .prepare(
      "SELECT media_path AS path, text_path AS textPath, source_id FROM song_state WHERE song_id = ? AND media_kind <> 'video' LIMIT 1"
    )
    .get(songId) as { path?: string; textPath?: string; source_id?: string | null } | undefined;

  let result: AudioSource | null = null;
  if (row?.path) {
    if (isExternalAudioSourceId(row.source_id)) {
      const sources = parseExternalMediaRef(row.path);
      if (sources && row.textPath) {
        result = { kind: 'external', sources, textPath: row.textPath };
      }
    } else {
      result = { kind: 'local', path: row.path };
    }
  }

  audioSourceCache.set(cacheKey, result);
  return result;
}

export async function resolveAudioPath(dbPath: string, songId: string): Promise<string | null> {
  const source = await resolveAudioSource(dbPath, songId);
  return source?.kind === 'local' ? source.path : null;
}

/** 列出索引库中当前所有外链音源曲目的缓存键，供启动缓存维护识别活跃资源（ADR-0077 / ADR-0080）。 */
export function listExternalAudioCacheKeys(dbPath: string): string[] {
  if (!dbPath) {
    return [];
  }
  try {
    const db = getReadOnlyDb(dbPath);
    const placeholders = EXTERNAL_AUDIO_SOURCE_IDS.map(() => '?').join(', ');
    const rows = db
      .prepare(`SELECT song_id, media_path FROM song_state WHERE source_id IN (${placeholders})`)
      .all(...EXTERNAL_AUDIO_SOURCE_IDS) as Array<{ song_id: string; media_path: string }>;
    const keys: string[] = [];
    for (const row of rows) {
      const sources = parseExternalMediaRef(row.media_path);
      if (!sources) {
        continue;
      }
      for (const id of sources.netease) {
        keys.push(externalAudioCacheKey(row.song_id, 'netease', id));
      }
      for (const videoId of sources.youtube) {
        keys.push(externalAudioCacheKey(row.song_id, 'youtube', videoId));
      }
    }
    return keys;
  } catch {
    return [];
  }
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
  const row = db.prepare('SELECT text_path AS path FROM song_state WHERE song_id = ? LIMIT 1').get(songId) as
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

const COVER_FILE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'] as const;

export async function resolveSameStemCover(textPath: string): Promise<string | null> {
  const directory = path.dirname(textPath);
  const stem = path.basename(textPath, path.extname(textPath));
  if (!stem) {
    return null;
  }

  for (const ext of COVER_FILE_EXTENSIONS) {
    const candidatePath = path.join(directory, `${stem}${ext}`);
    try {
      await access(candidatePath);
      return candidatePath;
    } catch {
      continue;
    }
  }

  return null;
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
  const audioSource = await resolveAudioSource(dbPath, songId);
  if (!audioSource) {
    return null;
  }

  if (audioSource.kind === 'external') {
    const sameStemCoverPath = await resolveSameStemCover(audioSource.textPath);
    if (sameStemCoverPath) {
      return { kind: 'file', path: sameStemCoverPath };
    }
    const directoryCoverPath = await resolveDirectoryCover(audioSource.textPath);
    return {
      kind: 'external-cover',
      sources: audioSource.sources,
      ...(directoryCoverPath ? { fallbackPath: directoryCoverPath } : {})
    };
  }

  const audioPath = audioSource.path;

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
  ve: '版本',
  netease: '网易云音源',
  yt: 'YouTube 音源',
  youtube: 'YouTube 音源'
};

const TIMESTAMP_REGEX = /\[(\d{2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
const METADATA_REGEX = /^\[([A-Za-z][\w-]*):(.*)\]$/;

function formatTimestampLabel(time: number): string {
  const safeTime = Number.isFinite(time) ? Math.max(0, time) : 0;
  // 浮点尾差：35.9 - 35 = 0.8999999999999986，floor 会得到 89 而不是 90。
  // 统一先取整到毫秒，再取百分秒，避免「文件是 .90、界面显示 .89」。
  const totalMs = Math.round(safeTime * 1000);
  const minutes = Math.floor(totalMs / 60000);
  const seconds = Math.floor((totalMs % 60000) / 1000);
  const hundredths = Math.floor((totalMs % 1000) / 10);
  return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}.${hundredths.toString().padStart(2, '0')}`;
}

function computeContentFingerprint(buffer: Buffer): string {
  return `sha256:${createHash('sha256').update(buffer).digest('hex')}`;
}

interface TimedLine {
  time: number;
  rawText: string;
  order: number;
  editRef?: LyricsEditTokenRef;
}

/**
 * 展示口径：同时间戳分组 → 按 `order` 取第 1 条为正文、其余为译文。
 *
 * ⚠️ `order` 必须是**展示顺序**：LRC 用文件顺序；字幕由 `parseSubtitle` 归一化为
 * 「同组 `text` 在 `translation` 前」（真实 .chs.ass 的 CN 轨整体排在 JP 轨之前）。
 * 与**入库**口径（字幕的「样式族」判定，ADR-0029 §3）是**两条独立判定、刻意不同源**：
 * 这里服务的是「同时间戳一组内挑行」，要同时兼容 LRC 与字幕两种来源；
 * 入库要的是发布组显式给出的确定性语义。改动任一处前先读 ADR-0029 后果 2。
 *
 * ⚠️ 不得在此另写一份字幕解析后的分组实现 —— 字幕分支把 `timedCandidates` 直接喂进来，
 * 与本函数的 LRC 调用方共用同一段逻辑（C1 design.md §7）。
 */
export function buildLyricsEntries(timedLines: TimedLine[]): LyricsMetadataEntry[] {
  const grouped = new Map<string, TimedLine[]>();
  for (const line of timedLines) {
    const key = timedLyricGroupKey(line.time);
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
      // 硬性口径：同时间戳第 1 条为正文，其余为译文（ADR-0029/0033 2026-10-24）。
      const primary = group[0];
      const translation = group[1];
      const editGroup = group.flatMap((line) => (line.editRef ? [line.editRef] : []));

      return {
        time: primary.time,
        timestampLabel: formatTimestampLabel(primary.time),
        rawText: primary.rawText,
        translationText: translation?.rawText,
        ...(editGroup.length > 0 ? { editGroup } : {})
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

  const contentBuffer = await readFile(textPath);

  // 视频条目的 `text_path` 存的是**字幕文件**（ADR-0030 §2 的中性列名），而 `resolveTextPath`
  // 返回的正是它 —— 函数名与列名同词，不再有「resolveLyricsPath 却返回字幕」这种错位。
  // 字幕没有 `[ti:]` / `[ar:]` 这类标签 → `tags` 恒为空数组；
  // entries 走与 LRC 分支**同一段**分组逻辑，形状一字不变（C1 design.md §7 / R5.5）。
  if (resolveSongMediaKind(dbPath, songId) === 'video') {
    const format = detectSubtitleFormat(textPath);
    if (!format) {
      // 不变量被破坏（扫描器只配 `.ass` / `.srt`）：给空视图而不是把字幕按 LRC 解析成垃圾。
      return { sourcePath: textPath, sourceKind: 'local-file', tags: [], entries: [], editable: false };
    }
    const content = decodeSubtitleBuffer(contentBuffer).text;
    const { timedCandidates } = parseSubtitle(content, format, { sourcePath: textPath });
    return {
      sourcePath: textPath,
      sourceKind: 'local-file',
      tags: [],
      entries: buildLyricsEntries(timedCandidates),
      editable: false
    };
  }

  // LRC 文本 → tags + entries：与**在线歌词**（`remote_tracks.lyric_lrc`，ADR-0042）共用
  // 同一解析；`.suta` 学习包先解出内嵌 `lrcText`，fingerprint 仍绑定完整 `.suta` 文件。
  let lrcText: string;
  let sutaAudioSources: Record<string, string[]> | undefined;
  let isSuta = false;
  if (isSutaBundlePath(textPath)) {
    isSuta = true;
    let rawText: string;
    try {
      rawText = new TextDecoder('utf-8', { fatal: true }).decode(contentBuffer);
    } catch {
      return null;
    }
    const container = parseSutaContainer(rawText);
    if (!container.ok) {
      return null;
    }
    lrcText = container.lrcText;
    sutaAudioSources = container.audioSources;
  } else {
    lrcText = contentBuffer.toString('utf8');
  }

  const parsed = parseLrcMetadataContent(lrcText);
  let tags = parsed.tags;
  if (isSuta) {
    // `.suta` 严格单一真相：屏蔽内嵌 `lrc` 中的任何残留外链标签，只渲染顶层 `audioSources` 有效条目（ADR-0079 / ADR-0080）。
    tags = parsed.tags.filter(
      (tag) => tag.key !== 'yt' && tag.key !== 'youtube' && tag.key !== 'ncm' && tag.key !== 'netease'
    );
    for (const rawEntry of sutaAudioSources?.netease ?? []) {
      const neteaseId = normalizeNeteaseSongId(rawEntry);
      if (!neteaseId) {
        continue;
      }
      const canonical = formatCanonicalNeteaseSongUrl(neteaseId);
      tags.push({
        key: 'netease',
        label: METADATA_LABELS.netease,
        value: canonical,
        rawText: rawEntry,
        href: canonical
      });
    }
    for (const rawEntry of sutaAudioSources?.youtube ?? []) {
      const videoId = normalizeYoutubeVideoId(rawEntry);
      if (!videoId) {
        continue;
      }
      const canonical = formatCanonicalYoutubeUrl(videoId);
      tags.push({
        key: 'yt',
        label: METADATA_LABELS.yt,
        value: canonical,
        rawText: rawEntry,
        href: canonical
      });
    }
  }

  return {
    sourcePath: textPath,
    sourceKind: 'local-file',
    tags,
    entries: parsed.entries,
    sourceFingerprint: computeContentFingerprint(contentBuffer),
    editable: true
  };
}

export interface ParsedLrcMetadataContent {
  tags: LyricsMetadataTag[];
  entries: LyricsMetadataEntry[];
}

/**
 * LRC 文本 → 歌词元信息（tags + entries，同时间戳译文合并）。
 *
 * 两个来源共用本函数：本地歌词文件（`readLyricsMetadataFile`）与在线歌词
 * （`remote_tracks.lyric_lrc`，经 `remoteLibraryService.getRemoteLyricsMetadata`，ADR-0042）。
 * ⚠️ 不得为在线歌词另写一份解析 —— 「同一批歌词在两处显示必然一致」靠的就是这里只有一份实现。
 */
export function parseLrcMetadataContent(content: string): ParsedLrcMetadataContent {
  const tags: LyricsMetadataTag[] = [];
  const timedLines: TimedLine[] = [];
  let order = 0;

  const sourceLines = content.split(/\r\n|\n|\r/);
  for (let lineIndex = 0; lineIndex < sourceLines.length; lineIndex += 1) {
    const sourceLine = sourceLines[lineIndex];
    const trimmedLine = sourceLine.trim();
    if (!trimmedLine) {
      continue;
    }

    const matches = [...trimmedLine.matchAll(TIMESTAMP_REGEX)];
    if (matches.length > 0) {
      const rawText = trimmedLine.replace(TIMESTAMP_REGEX, '').trim();
      for (let tokenIndex = 0; tokenIndex < matches.length; tokenIndex += 1) {
        const match = matches[tokenIndex];
        const minutes = Number(match[1]);
        const seconds = Number(match[2]);
        const fraction = match[3] ?? '0';
        const milli = Number(fraction.padEnd(3, '0').slice(0, 3));
        timedLines.push({
          time: minutes * 60 + seconds + milli / 1000,
          rawText,
          order: (order += 1),
          editRef: { lineIndex, tokenIndex }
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

  return { tags, entries: buildLyricsEntries(timedLines) };
}
