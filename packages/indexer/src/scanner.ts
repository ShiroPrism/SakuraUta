import { createHash } from 'node:crypto';
import fsPromises from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import path from 'node:path';
import {
  MAX_SUTA_BUNDLE_BYTES,
  VIDEO_SONG_ID_PREFIX,
  buildScopedAudioSongId,
  externalSourceIdFromRef,
  formatExternalMediaRef,
  isAudioLyricSourcePath,
  isExternalAudioSourceId,
  isSutaBundlePath,
  normalizeNeteaseSongId,
  parseSutaContainer,
  type MediaKind
} from '@okashi/core';
import { normalizeYoutubeVideoId } from '@okashi/lyric-parser';

/**
 * 两阶段扫描的文件系统域（ADR-0016）：只负责「目录遍历 → 配对 → stat」，
 * 不依赖 SQLite / NLP / LRC 解析。
 *
 * 视频侧从本期起把「媒体来源」与「文本来源」拆开：本地候选与 WebDAV 候选都先构造成
 * 同一种 `PairingVideoCandidate` / `PairingSubtitleCandidate`，再由
 * `pairVideoCandidates()` 这一份实现统一配对。禁止本地/远端各自配对后拼接。
 */

export interface SongFile {
  songId: string;
  /** 音频条目是 `.lrc`；视频条目是首选字幕文件（`.ass` / `.srt`）。 */
  textPath: string;
  /** 音频条目是音频文件；视频条目是视频文件。 */
  mediaPath: string;
  mediaKind: MediaKind;
  /** 媒体来源 id；本地条目缺省。 */
  sourceId?: string;
  /** 文本来源 id；本地字幕/歌词缺省。 */
  textSourceId?: string;
  /** 远端文本相对 base URL 的路径；本地条目缺省。 */
  remoteTextPath?: string;
}

export interface ScannedSong extends SongFile {
  textMtimeMs: number;
  mediaMtimeMs: number;
  fileSizeBytes: number;
  mediaEtag?: string | null;
  mediaLastModified?: string | null;
  textEtag?: string | null;
  textLastModified?: string | null;
  textContentHash?: string | null;
}

export interface SubtitleFileRecord {
  songId: string;
  subtitlePath: string;
  format: string;
  langSuffix: string | null;
  isPrimary: boolean;
  mtimeMs: number;
  sizeBytes: number;
}

export interface PairingVideoCandidate {
  songId: string;
  path: string;
  baseKey: string;
  root: string;
  /** 配对候选的来源 id（通用字段）；WebDAV 场景下值是 connection id。 */
  sourceId?: string;
  mtimeMs?: number;
  sizeBytes?: number;
}

export interface PairingSubtitleCandidate {
  path: string;
  baseKey: string;
  format: string;
  langSuffix: string | null;
  root: string;
  /** 配对候选的来源 id（通用字段）；WebDAV 场景下值是 connection id。 */
  sourceId?: string;
  /** 显式字幕来源顺序；同目录兜底为 MAX_SAFE_INTEGER。 */
  sourceRank: number;
  fallbackOnly: boolean;
  mtimeMs?: number;
  sizeBytes?: number;
}

export interface PairedVideo<TVideo extends PairingVideoCandidate, TSubtitle extends PairingSubtitleCandidate> {
  video: TVideo;
  primary: TSubtitle;
  subtitles: TSubtitle[];
}

export type LocalVideoCandidate = PairingVideoCandidate;
export type LocalSubtitleCandidate = PairingSubtitleCandidate;

export interface ScanOutcome {
  songs: ScannedSong[];
  unavailableDirs: string[];
  circuit: DriveCircuit;
  subtitleFiles: SubtitleFileRecord[];
  /** 本地扫描阶段没有远端来源；由 indexer 合并远端结果。 */
  unavailableMediaSourceIds: string[];
  unavailableTextSourceIds: string[];
  /** 本地视频/字幕候选；跨来源时由合并层统一配对与 stat。 */
  videoCandidates: LocalVideoCandidate[];
  subtitleCandidates: LocalSubtitleCandidate[];
}

/**
 * 每驱动器熔断器（ADR-0016）：同一驱动器连续 threshold 次 I/O 失败后跳闸，
 * 后续请求快速失败，避免向已掉线的盘继续发送大量注定失败的 I/O。
 */
export class DriveCircuit {
  private readonly failures = new Map<string, number>();
  private readonly tripped = new Set<string>();

  constructor(private readonly threshold = 3) {}

  private driveOf(filePath: string): string {
    return path.parse(path.resolve(filePath)).root.toLowerCase();
  }

  isTripped(filePath: string): boolean {
    return this.tripped.has(this.driveOf(filePath));
  }

  recordSuccess(filePath: string): void {
    this.failures.delete(this.driveOf(filePath));
  }

  recordFailure(filePath: string): void {
    const drive = this.driveOf(filePath);
    const count = (this.failures.get(drive) ?? 0) + 1;
    if (count >= this.threshold) {
      this.tripped.add(drive);
      this.failures.delete(drive);
      console.warn(`[scan] 驱动器熔断跳闸（连续 ${this.threshold} 次 I/O 失败）：${drive}`);
    } else {
      this.failures.set(drive, count);
    }
  }
}

export type ScanOptions =
  string | { audioDirs: string[]; lyricsDirs: string[]; videoDirs?: string[]; subtitleDirs?: string[] };

const AUDIO_EXTENSIONS = new Set(['.mp3', '.flac', '.wav', '.m4a', '.ogg', '.aac', '.opus']);
const VIDEO_EXTENSIONS = new Set(['.mkv', '.mp4']);
const SUBTITLE_EXTENSIONS = new Set(['.ass', '.srt', '.vtt']);

async function readBoundedTextFile(
  filePath: string,
  maxBytes: number,
  options?: { rejectSymlink?: boolean; fatalUtf8?: boolean }
): Promise<{ ok: true; text: string } | { ok: false; reason: 'too-large' | 'invalid-utf8' | 'symlink' | 'non-file' }> {
  if (options?.rejectSymlink) {
    const linkStat = await fsPromises.lstat(filePath);
    if (linkStat.isSymbolicLink()) {
      return { ok: false, reason: 'symlink' };
    }
    if (!linkStat.isFile()) {
      return { ok: false, reason: 'non-file' };
    }
  }
  const handle = await fsPromises.open(filePath, 'r');
  try {
    const fileStat = await handle.stat();
    if (!fileStat.isFile()) {
      return { ok: false, reason: 'non-file' };
    }
    if (fileStat.size > maxBytes) {
      return { ok: false, reason: 'too-large' };
    }
    const buffer = Buffer.allocUnsafe(fileStat.size);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (bytesRead === 0) {
        break;
      }
      offset += bytesRead;
    }
    const slice = buffer.subarray(0, offset);
    if (options?.fatalUtf8) {
      try {
        return { ok: true, text: new TextDecoder('utf-8', { fatal: true }).decode(slice) };
      } catch {
        return { ok: false, reason: 'invalid-utf8' };
      }
    }
    return { ok: true, text: slice.toString('utf8') };
  } finally {
    await handle.close().catch(() => undefined);
  }
}

const SUBTITLE_LANGUAGE_SUFFIXES = new Set(['chs', 'cht', 'sc', 'tc', 'zh', 'ja', 'jp', 'jpn', 'chi', 'eng']);
const SUBTITLE_LANGUAGE_CODES_LONGEST_FIRST = [...SUBTITLE_LANGUAGE_SUFFIXES].sort(
  (left, right) => right.length - left.length
);

const TRAILING_DOTTED_TOKEN_REGEX = /\.([a-z0-9]+)$/;
const SUBTITLE_LANGUAGE_RANK = new Map<string, number>([
  ['ja', 0],
  ['jp', 0],
  ['jpn', 0],
  ['chs', 1],
  ['sc', 1],
  ['zh', 1],
  ['chi', 1],
  ['cht', 2],
  ['tc', 2]
]);
const SUBTITLE_LANGUAGE_RANK_NONE = 3;
const SUBTITLE_LANGUAGE_RANK_OTHER = 4;
const FALLBACK_SOURCE_RANK = Number.MAX_SAFE_INTEGER;

function normalizePathKey(filePath: string): string {
  return path.normalize(filePath).normalize('NFC').toLowerCase();
}

export function buildPairingBaseKey(relativePathWithoutExtension: string): string {
  return normalizePathKey(relativePathWithoutExtension.replaceAll('\\', '/'));
}

export function isVideoFilePath(filePath: string): boolean {
  return VIDEO_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

export function isSubtitleFilePath(filePath: string): boolean {
  return SUBTITLE_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

export function normalizeScanArgs(args: ScanOptions): {
  audioDirs: string[];
  lyricsDirs: string[];
  videoDirs: string[];
  subtitleDirs: string[];
} {
  if (typeof args === 'string') {
    return { audioDirs: [args], lyricsDirs: [args], videoDirs: [], subtitleDirs: [] };
  }
  const clean = (dirs?: readonly string[]): string[] =>
    (dirs ?? []).map((dir) => dir.trim()).filter((dir) => dir.length > 0);
  return {
    audioDirs: clean(args.audioDirs),
    lyricsDirs: clean(args.lyricsDirs),
    videoDirs: clean(args.videoDirs),
    subtitleDirs: clean(args.subtitleDirs)
  };
}

function segmentLanguageCodes(token: string): string[] | null {
  if (token.length === 0) {
    return null;
  }

  const segment = (start: number, deadEnds: Set<number>): string[] | null => {
    if (start === token.length) {
      return [];
    }
    if (deadEnds.has(start)) {
      return null;
    }
    for (const code of SUBTITLE_LANGUAGE_CODES_LONGEST_FIRST) {
      if (!token.startsWith(code, start)) {
        continue;
      }
      const tail = segment(start + code.length, deadEnds);
      if (tail !== null) {
        return [code, ...tail];
      }
    }
    deadEnds.add(start);
    return null;
  };

  return segment(0, new Set<number>());
}

export function subtitleLanguageSuffix(baseKey: string): string | null {
  const match = TRAILING_DOTTED_TOKEN_REGEX.exec(baseKey);
  if (!match) {
    return null;
  }
  return segmentLanguageCodes(match[1]) === null ? null : match[1];
}

export function normalizeSubtitleLanguageSuffix(baseKey: string): string {
  const suffix = subtitleLanguageSuffix(baseKey);
  if (!suffix) {
    return baseKey;
  }
  return baseKey.slice(0, -(suffix.length + 1));
}

function languageRankVector(baseKey: string): number[] {
  const suffix = subtitleLanguageSuffix(baseKey);
  const codes = suffix === null ? null : segmentLanguageCodes(suffix);
  if (codes === null) {
    return [SUBTITLE_LANGUAGE_RANK_NONE];
  }
  return codes
    .map((code) => SUBTITLE_LANGUAGE_RANK.get(code) ?? SUBTITLE_LANGUAGE_RANK_OTHER)
    .sort((left, right) => left - right);
}

function compareLanguageRankVectors(left: number[], right: number[]): number {
  const shared = Math.min(left.length, right.length);
  for (let index = 0; index < shared; index += 1) {
    if (left[index] !== right[index]) {
      return left[index] - right[index];
    }
  }
  return left.length - right.length;
}

export function pickPrimarySubtitle(candidates: string[]): string {
  if (candidates.length === 0) {
    return '';
  }

  const rankOf = (filePath: string): { format: number; language: number[] } => {
    const extension = path.extname(filePath).toLowerCase();
    const formatRank = extension === '.ass' ? 0 : extension === '.srt' ? 1 : extension === '.vtt' ? 2 : 3;
    const baseKey = normalizePathKey(filePath.slice(0, -extension.length));
    return { format: formatRank, language: languageRankVector(baseKey) };
  };

  const sorted = [...candidates].sort((left, right) => {
    const leftRank = rankOf(left);
    const rightRank = rankOf(right);
    if (leftRank.format !== rightRank.format) {
      return leftRank.format - rightRank.format;
    }
    const languageDiff = compareLanguageRankVectors(leftRank.language, rightRank.language);
    if (languageDiff !== 0) {
      return languageDiff;
    }
    return left.localeCompare(right);
  });

  return sorted[0];
}

export function isPathUnderRoot(filePath: string, root: string): boolean {
  const rel = path.relative(normalizePathKey(path.resolve(root)), normalizePathKey(path.resolve(filePath)));
  if (rel === '') {
    return false;
  }
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

export async function mapWithConcurrency<TInput, TOutput>(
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

function normalizeSongId(rootDir: string, filePath: string): string {
  const rel = path.relative(rootDir, filePath);
  const ext = path.extname(rel);
  return rel.slice(0, -ext.length).split(path.sep).join('/');
}

/**
 * 稳定扫描根哈希（ADR-0086）：对规范化根路径取 SHA-1 前 8 位十六进制，
 * 使不同根下的同名文件拥有独立 `songId`，且增删/重排根顺序时不漂移。
 */
export function hashLibraryRoot(rootDir: string): string {
  let normalized = path.resolve(rootDir).replaceAll('\\', '/').replace(/\/+$/, '');
  if (!normalized) {
    normalized = '/';
  }
  normalized = normalized.normalize('NFC');
  if (process.platform === 'win32') {
    normalized = normalized.toLowerCase();
  }
  return createHash('sha1').update(normalized).digest('hex').slice(0, 8);
}

function normalizeAudioSubtitleRelativeStem(rootDir: string, filePath: string): string {
  const rel = path.relative(rootDir, filePath);
  const subExt = path.extname(rel);
  let stem = rel.slice(0, -subExt.length);

  const langSuffix = subtitleLanguageSuffix(stem.normalize('NFC').toLowerCase());
  if (langSuffix && stem.length > langSuffix.length + 1) {
    stem = stem.slice(0, -(langSuffix.length + 1));
  }

  const maybeAudioExt = path.extname(stem).toLowerCase();
  if (AUDIO_EXTENSIONS.has(maybeAudioExt) && stem.length > maybeAudioExt.length) {
    stem = stem.slice(0, -maybeAudioExt.length);
  }

  return stem.split(path.sep).join('/');
}

function buildRelativeBaseKey(rootDir: string, filePath: string, ext: string): string {
  const withoutExt = filePath.slice(0, -ext.length);
  return normalizePathKey(path.relative(rootDir, withoutExt));
}

function dedupeResolved(dirs: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const dir of dirs) {
    const resolved = path.resolve(dir);
    if (seen.has(resolved)) {
      continue;
    }
    seen.add(resolved);
    result.push(resolved);
  }
  return result;
}

interface RootUsage {
  root: string;
  asAudio: boolean;
  asLyrics: boolean;
  asVideo: boolean;
  asSubtitle: boolean;
}

function resolveRootUsages(
  audioDirs: string[],
  lyricsDirs: string[],
  videoDirs: string[],
  subtitleDirs: string[]
): RootUsage[] {
  const usages = new Map<string, RootUsage>();
  const ensure = (root: string): RootUsage => {
    const existing = usages.get(root);
    if (existing) {
      return existing;
    }
    const usage: RootUsage = { root, asAudio: false, asLyrics: false, asVideo: false, asSubtitle: false };
    usages.set(root, usage);
    return usage;
  };

  for (const root of dedupeResolved(audioDirs)) {
    ensure(root).asAudio = true;
  }
  for (const root of dedupeResolved(lyricsDirs)) {
    ensure(root).asLyrics = true;
  }
  for (const root of dedupeResolved(videoDirs)) {
    ensure(root).asVideo = true;
  }
  for (const root of dedupeResolved(subtitleDirs)) {
    ensure(root).asSubtitle = true;
  }
  return [...usages.values()];
}

async function walkRootSerially(
  root: string,
  circuit: DriveCircuit
): Promise<{ files: string[]; hadTraversalError: boolean }> {
  const files: string[] = [];
  let hadTraversalError = false;

  const walk = async (dirPath: string): Promise<void> => {
    if (circuit.isTripped(dirPath)) {
      hadTraversalError = true;
      return;
    }
    let entries: Dirent[];
    try {
      entries = await fsPromises.readdir(dirPath, { withFileTypes: true });
      circuit.recordSuccess(dirPath);
    } catch (error) {
      circuit.recordFailure(dirPath);
      if (dirPath === root) {
        throw error;
      }
      hadTraversalError = true;
      console.warn(`[scan] 子目录遍历失败，本轮跳过其删除判定：${dirPath}（${(error as Error).message}）`);
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile()) {
        files.push(fullPath);
      }
    }
  };

  await walk(root);
  return { files, hadTraversalError };
}

function mostSpecificRoot(filePath: string, roots: string[]): string | null {
  let best: string | null = null;
  for (const root of roots) {
    if (!isPathUnderRoot(filePath, root)) {
      continue;
    }
    if (!best || root.length > best.length) {
      best = root;
    }
  }
  return best;
}

function compareSubtitleCandidates(left: PairingSubtitleCandidate, right: PairingSubtitleCandidate): number {
  if (left.sourceRank !== right.sourceRank) {
    return left.sourceRank - right.sourceRank;
  }
  return left.path.localeCompare(right.path);
}

/**
 * 视频 + 字幕配对唯一实现。视频以 `songId` 唯一；一个字幕可配多个视频。
 * 显式字幕来源优先；没有显式来源时才使用视频自己媒体根的同目录兜底。
 */
export function pairVideoCandidates<TVideo extends PairingVideoCandidate, TSubtitle extends PairingSubtitleCandidate>(
  videos: TVideo[],
  subtitles: TSubtitle[]
): Array<PairedVideo<TVideo, TSubtitle>> {
  const subtitlesByVideoKey = new Map<string, TSubtitle[]>();
  for (const subtitle of subtitles) {
    const videoKey = normalizeSubtitleLanguageSuffix(subtitle.baseKey);
    const group = subtitlesByVideoKey.get(videoKey) ?? [];
    group.push(subtitle);
    subtitlesByVideoKey.set(videoKey, group);
  }

  const paired: Array<PairedVideo<TVideo, TSubtitle>> = [];
  for (const video of videos) {
    const matches = subtitlesByVideoKey.get(video.baseKey);
    if (!matches || matches.length === 0) {
      continue;
    }

    const explicit = matches.filter((subtitle) => !subtitle.fallbackOnly);
    const fallback = matches.filter(
      (subtitle) =>
        subtitle.fallbackOnly &&
        subtitle.root === video.root &&
        (subtitle.sourceId ?? null) === (video.sourceId ?? null)
    );
    const pool = explicit.length > 0 ? explicit : fallback;
    if (pool.length === 0) {
      continue;
    }

    const bestRank = Math.min(...pool.map((subtitle) => subtitle.sourceRank));
    const best = pool.filter((subtitle) => subtitle.sourceRank === bestRank);
    const primaryPath = pickPrimarySubtitle(best.map((subtitle) => subtitle.path));
    const primary = best.find((subtitle) => subtitle.path === primaryPath) ?? best[0];
    // 诊断表只登记对本视频真正有效的候选：显式候选 + 本媒体根的同目录兜底。
    // 同一远端路径可能出现在多个来源：按已排好的优先级去重，避免 song_subtitles 主键冲突。
    const effective: TSubtitle[] = [];
    const seenPaths = new Set<string>();
    for (const subtitle of [...explicit, ...fallback].sort(compareSubtitleCandidates)) {
      if (seenPaths.has(subtitle.path)) {
        continue;
      }
      seenPaths.add(subtitle.path);
      effective.push(subtitle);
    }
    paired.push({
      video,
      primary,
      subtitles: effective
    });
  }
  return paired;
}

function collectLocalVideoCandidates(
  videoRoots: string[],
  subtitleRoots: string[],
  filesByRoot: Map<string, string[]>
): { videos: LocalVideoCandidate[]; subtitles: LocalSubtitleCandidate[] } {
  const videos: LocalVideoCandidate[] = [];
  const seenVideoSongIds = new Set<string>();
  const allVideoFiles = new Set<string>();
  for (const root of videoRoots) {
    for (const filePath of filesByRoot.get(root) ?? []) {
      if (isVideoFilePath(filePath)) {
        allVideoFiles.add(filePath);
      }
    }
  }

  for (const filePath of allVideoFiles) {
    const root = mostSpecificRoot(filePath, videoRoots);
    if (!root) {
      continue;
    }
    const ext = path.extname(filePath).toLowerCase();
    const baseKey = buildRelativeBaseKey(root, filePath, ext);
    const songId = VIDEO_SONG_ID_PREFIX + normalizeSongId(root, filePath);
    if (seenVideoSongIds.has(songId)) {
      console.warn(`[scan] Duplicate video songId "${songId}" — keeping first, skipping ${filePath}`);
      continue;
    }
    seenVideoSongIds.add(songId);
    videos.push({
      songId,
      path: filePath,
      baseKey,
      root
    });
  }

  const explicitByPath = new Map<string, LocalSubtitleCandidate>();
  const allSubtitleFiles = new Set<string>();
  for (const root of subtitleRoots) {
    for (const filePath of filesByRoot.get(root) ?? []) {
      if (isSubtitleFilePath(filePath)) {
        allSubtitleFiles.add(filePath);
      }
    }
  }
  for (const filePath of allSubtitleFiles) {
    const root = mostSpecificRoot(filePath, subtitleRoots);
    if (!root) {
      continue;
    }
    const ext = path.extname(filePath).toLowerCase();
    const baseKey = buildRelativeBaseKey(root, filePath, ext);
    explicitByPath.set(filePath, {
      path: filePath,
      baseKey,
      root,
      format: ext.slice(1),
      langSuffix: subtitleLanguageSuffix(baseKey),
      sourceRank: subtitleRoots.indexOf(root),
      fallbackOnly: false
    });
  }

  const fallbackByPath = new Map<string, LocalSubtitleCandidate>();
  for (const root of videoRoots) {
    for (const filePath of filesByRoot.get(root) ?? []) {
      if (!isSubtitleFilePath(filePath) || explicitByPath.has(filePath)) {
        continue;
      }
      const videoRoot = mostSpecificRoot(filePath, videoRoots);
      if (!videoRoot) {
        continue;
      }
      const ext = path.extname(filePath).toLowerCase();
      const baseKey = buildRelativeBaseKey(videoRoot, filePath, ext);
      fallbackByPath.set(filePath, {
        path: filePath,
        baseKey,
        root: videoRoot,
        format: ext.slice(1),
        langSuffix: subtitleLanguageSuffix(baseKey),
        sourceRank: FALLBACK_SOURCE_RANK,
        fallbackOnly: true
      });
    }
  }

  return {
    videos: videos.sort((left, right) => left.songId.localeCompare(right.songId)),
    subtitles: [...explicitByPath.values(), ...fallbackByPath.values()].sort(compareSubtitleCandidates)
  };
}

interface PairedCandidate extends SongFile {
  lrcRoot: string;
  audioRoot: string;
}

async function walkAndPairCandidates(
  audioDirs: string[],
  lyricsDirs: string[],
  videoDirs: string[],
  subtitleDirs: string[],
  circuit: DriveCircuit
): Promise<{
  candidates: PairedCandidate[];
  videoCandidates: LocalVideoCandidate[];
  subtitleCandidates: LocalSubtitleCandidate[];
  unavailableDirs: string[];
}> {
  const rootUsages = resolveRootUsages(audioDirs, lyricsDirs, videoDirs, subtitleDirs);
  const unavailable = new Set<string>();
  const filesByRoot = new Map<string, string[]>();

  for (const usage of rootUsages) {
    if (circuit.isTripped(usage.root)) {
      unavailable.add(usage.root);
      console.warn(`[scan] 驱动器已熔断，本轮跳过：${usage.root}`);
      continue;
    }
    try {
      const { files, hadTraversalError } = await walkRootSerially(usage.root, circuit);
      filesByRoot.set(usage.root, files);
      if (hadTraversalError) {
        unavailable.add(usage.root);
      }
    } catch (error) {
      unavailable.add(usage.root);
      console.warn(`[scan] 目录不可访问，本轮跳过：${usage.root}（${(error as Error).message}）`);
    }
  }

  const audioRoots = dedupeResolved(audioDirs);
  const lyricRoots = dedupeResolved(lyricsDirs);

  const audioByRootAndKey = new Map<string, Map<string, { path: string; root: string }>>();
  const globalAudioByBaseKey = new Map<string, { path: string; root: string }>();
  const allAudioFiles = new Set<string>();
  for (const root of audioRoots) {
    for (const filePath of filesByRoot.get(root) ?? []) {
      const ext = path.extname(filePath).toLowerCase();
      if (AUDIO_EXTENSIONS.has(ext)) {
        allAudioFiles.add(filePath);
      }
    }
  }
  for (const filePath of allAudioFiles) {
    const audioRoot = mostSpecificRoot(filePath, audioRoots);
    if (!audioRoot) {
      continue;
    }
    const ext = path.extname(filePath).toLowerCase();
    const baseKey = buildRelativeBaseKey(audioRoot, filePath, ext);
    let rootMap = audioByRootAndKey.get(audioRoot);
    if (!rootMap) {
      rootMap = new Map();
      audioByRootAndKey.set(audioRoot, rootMap);
    }
    if (!rootMap.has(baseKey)) {
      rootMap.set(baseKey, { path: filePath, root: audioRoot });
    } else {
      console.warn(`[scan] Duplicate audio baseKey "${baseKey}" in ${audioRoot} — keeping first, skipping ${filePath}`);
    }
    if (!globalAudioByBaseKey.has(baseKey)) {
      globalAudioByBaseKey.set(baseKey, { path: filePath, root: audioRoot });
    }
  }

  interface LyricCandidateFile {
    filePath: string;
    root: string;
    baseKey: string;
    relativeStem: string;
  }
  interface AudioTextGroup {
    root: string;
    baseKey: string;
    suta?: LyricCandidateFile;
    lrc?: LyricCandidateFile;
    subtitles: LyricCandidateFile[];
  }
  const lyricGroups = new Map<string, AudioTextGroup>();
  const allAudioTextFiles = new Set<string>();
  for (const root of lyricRoots) {
    for (const filePath of filesByRoot.get(root) ?? []) {
      if (isAudioLyricSourcePath(filePath) || isSubtitleFilePath(filePath)) {
        allAudioTextFiles.add(filePath);
      }
    }
  }
  for (const filePath of allAudioTextFiles) {
    const lyricRoot = mostSpecificRoot(filePath, lyricRoots);
    if (!lyricRoot) {
      continue;
    }
    const isSuta = isSutaBundlePath(filePath);
    const isLrc = !isSuta && path.extname(filePath).toLowerCase() === '.lrc';
    const relativeStem =
      isSuta || isLrc ? normalizeSongId(lyricRoot, filePath) : normalizeAudioSubtitleRelativeStem(lyricRoot, filePath);
    const baseKey = buildPairingBaseKey(relativeStem);
    const groupKey = `${lyricRoot}\u0000${baseKey}`;
    const group = lyricGroups.get(groupKey) ?? { root: lyricRoot, baseKey, subtitles: [] };
    const entry: LyricCandidateFile = { filePath, root: lyricRoot, baseKey, relativeStem };
    if (isSuta) {
      if (group.suta) {
        console.warn(`[scan] Duplicate .suta "${relativeStem}" in ${lyricRoot} — keeping first, skipping ${filePath}`);
      } else {
        group.suta = entry;
      }
    } else if (isLrc) {
      if (group.lrc) {
        console.warn(`[scan] Duplicate .lrc "${relativeStem}" in ${lyricRoot} — keeping first, skipping ${filePath}`);
      } else {
        group.lrc = entry;
      }
    } else {
      group.subtitles.push(entry);
    }
    lyricGroups.set(groupKey, group);
  }

  const rootHashCache = new Map<string, string>();
  const getRootHash = (rootDir: string): string => {
    let cached = rootHashCache.get(rootDir);
    if (!cached) {
      cached = hashLibraryRoot(rootDir);
      rootHashCache.set(rootDir, cached);
    }
    return cached;
  };

  const candidates: PairedCandidate[] = [];
  for (const group of lyricGroups.values()) {
    let selected = group.suta ?? group.lrc;
    if (!selected && group.subtitles.length > 0) {
      const primaryPath = pickPrimarySubtitle(group.subtitles.map((item) => item.filePath));
      selected = group.subtitles.find((item) => item.filePath === primaryPath) ?? group.subtitles[0];
    }
    if (!selected) {
      continue;
    }
    if (group.suta && (group.lrc || group.subtitles.length > 0)) {
      console.info(`[scan] 同目录存在 .suta 学习包，优先使用并忽略其它文本：${group.suta.filePath}`);
    }

    const { filePath, root: lyricRoot, baseKey, relativeStem } = selected;
    const songId = buildScopedAudioSongId(getRootHash(lyricRoot), relativeStem);
    const audio = audioByRootAndKey.get(lyricRoot)?.get(baseKey) ?? globalAudioByBaseKey.get(baseKey);
    let mediaPath = audio?.path ?? '';
    const audioRoot = audio?.root ?? '';
    let sourceId: string | undefined;

    if (group.suta) {
      if (circuit.isTripped(filePath)) {
        unavailable.add(lyricRoot);
        continue;
      }
      let sutaText: string;
      try {
        const read = await readBoundedTextFile(filePath, MAX_SUTA_BUNDLE_BYTES, {
          rejectSymlink: true,
          fatalUtf8: true
        });
        circuit.recordSuccess(filePath);
        if (!read.ok) {
          console.warn(`[scan] .suta 学习包不可用（${read.reason}），已跳过且不回退：${filePath}`);
          continue;
        }
        sutaText = read.text;
      } catch (error) {
        circuit.recordFailure(filePath);
        unavailable.add(lyricRoot);
        console.warn(`[scan] 无法读取 .suta 学习包，本轮跳过该根删除判定：${filePath}（${(error as Error).message}）`);
        continue;
      }

      const container = parseSutaContainer(sutaText);
      if (!container.ok) {
        console.warn(`[scan] .suta 学习包容器无效（${container.code}），已跳过且不回退：${filePath}`);
        continue;
      }

      if (!audio) {
        const neteaseIds: string[] = [];
        const seenNetease = new Set<string>();
        const invalidNetease: string[] = [];
        for (const rawEntry of container.audioSources?.netease ?? []) {
          const songIdValue = normalizeNeteaseSongId(rawEntry);
          if (songIdValue) {
            if (!seenNetease.has(songIdValue)) {
              seenNetease.add(songIdValue);
              neteaseIds.push(songIdValue);
            }
          } else {
            invalidNetease.push(rawEntry);
          }
        }
        if (invalidNetease.length > 0) {
          console.warn(`[scan] .suta audioSources.netease 含无效条目：${filePath}（${invalidNetease.join(', ')}）`);
        }

        const youtubeIds: string[] = [];
        const seenYoutube = new Set<string>();
        const invalidYoutube: string[] = [];
        for (const rawEntry of container.audioSources?.youtube ?? []) {
          const videoId = normalizeYoutubeVideoId(rawEntry);
          if (videoId) {
            if (!seenYoutube.has(videoId)) {
              seenYoutube.add(videoId);
              youtubeIds.push(videoId);
            }
          } else {
            invalidYoutube.push(rawEntry);
          }
        }
        if (invalidYoutube.length > 0) {
          console.warn(`[scan] .suta audioSources.youtube 含无效条目：${filePath}（${invalidYoutube.join(', ')}）`);
        }

        const resolvedSourceId = externalSourceIdFromRef({ netease: neteaseIds, youtube: youtubeIds });
        if (resolvedSourceId) {
          mediaPath = formatExternalMediaRef({ netease: neteaseIds, youtube: youtubeIds });
          sourceId = resolvedSourceId;
        } else {
          continue;
        }
      }
    } else if (!audio) {
      // ADR-0080 / ADR-0086：独立 `.lrc` 与音频字幕无配对本地音频一律视为孤儿跳过。
      continue;
    }

    candidates.push({
      songId,
      textPath: filePath,
      mediaPath,
      mediaKind: 'audio',
      ...(sourceId ? { sourceId } : {}),
      lrcRoot: lyricRoot,
      audioRoot
    });
  }

  const videoRoots = dedupeResolved(videoDirs);
  const subtitleRoots = dedupeResolved(subtitleDirs);
  const localVideo = collectLocalVideoCandidates(videoRoots, subtitleRoots, filesByRoot);

  candidates.sort((left, right) => left.songId.localeCompare(right.songId));
  return {
    candidates,
    videoCandidates: localVideo.videos,
    subtitleCandidates: localVideo.subtitles,
    unavailableDirs: [...unavailable]
  };
}

export async function walkAndPair(
  audioDirs: string[],
  lyricsDirs: string[],
  videoDirs: string[] = [],
  subtitleDirs: string[] = []
): Promise<SongFile[]> {
  const { candidates, videoCandidates, subtitleCandidates, unavailableDirs } = await walkAndPairCandidates(
    audioDirs,
    lyricsDirs,
    videoDirs,
    subtitleDirs,
    new DriveCircuit()
  );
  if (unavailableDirs.length > 0) {
    console.warn(`[scan] 以下目录本轮不可用：${unavailableDirs.join(', ')}`);
  }
  const videoSongs: SongFile[] = pairVideoCandidates(videoCandidates, subtitleCandidates).map((pair) => ({
    songId: pair.video.songId,
    textPath: pair.primary.path,
    mediaPath: pair.video.path,
    mediaKind: 'video'
  }));
  return [
    ...candidates.map(({ songId, textPath, mediaPath, mediaKind, sourceId, textSourceId, remoteTextPath }) => ({
      songId,
      textPath,
      mediaPath,
      mediaKind,
      ...(sourceId ? { sourceId } : {}),
      ...(textSourceId ? { textSourceId } : {}),
      ...(remoteTextPath ? { remoteTextPath } : {})
    })),
    ...videoSongs
  ].sort((left, right) => left.songId.localeCompare(right.songId));
}

async function statLocalFile(
  filePath: string,
  root: string,
  circuit: DriveCircuit
): Promise<{ ok: true; mtimeMs: number; sizeBytes: number } | { ok: false; root: string; error: Error }> {
  if (circuit.isTripped(filePath)) {
    return { ok: false, root, error: new Error('drive circuit open') };
  }
  try {
    const stats = await fsPromises.stat(filePath);
    circuit.recordSuccess(filePath);
    return { ok: true, mtimeMs: Math.floor(stats.mtimeMs), sizeBytes: Math.max(0, Number(stats.size ?? 0)) };
  } catch (error) {
    circuit.recordFailure(filePath);
    return { ok: false, root, error: error as Error };
  }
}

export async function scanLibrary(options: {
  audioDirs: string[];
  lyricsDirs: string[];
  videoDirs?: string[];
  subtitleDirs?: string[];
  statConcurrency?: number;
  circuit?: DriveCircuit;
  /**
   * 跨来源扫描时必须 stat 全部本地视频/字幕候选：本地视频可能配远端字幕，
   * 远端视频也可能配本地字幕。纯本地扫描保持旧行为，只 stat 已能配对的候选。
   *
   * `true` 时本函数**不**对视频/字幕做 stat，只返回原始候选；由合并层
   * （`scanVideoLibrary`）在拿到本地 + 远端全部候选后再 stat 真正参与配对的那些。
   * 这样孤儿字幕不会因为 stat 失败把整个根标成不可用。
   */
  deferVideoStats?: boolean;
}): Promise<ScanOutcome> {
  const statConcurrency = Math.max(1, Math.floor(options.statConcurrency ?? 1));
  const circuit = options.circuit ?? new DriveCircuit();
  const { candidates, videoCandidates, subtitleCandidates, unavailableDirs } = await walkAndPairCandidates(
    options.audioDirs,
    options.lyricsDirs,
    options.videoDirs ?? [],
    options.subtitleDirs ?? [],
    circuit
  );
  const unavailable = new Set(unavailableDirs);

  const audioCandidates = candidates.filter((candidate) => candidate.mediaKind === 'audio');
  const audioStatJobs = audioCandidates.flatMap((candidate, candidateIndex) => {
    const jobs: Array<{ candidateIndex: number; side: 'text' | 'media'; filePath: string; root: string }> = [
      {
        candidateIndex,
        side: 'text',
        filePath: candidate.textPath,
        root: candidate.lrcRoot
      }
    ];
    if (!isExternalAudioSourceId(candidate.sourceId)) {
      jobs.push({
        candidateIndex,
        side: 'media',
        filePath: candidate.mediaPath,
        root: candidate.audioRoot
      });
    }
    return jobs;
  });
  const audioStatResults = await mapWithConcurrency(audioStatJobs, statConcurrency, async (job) => {
    const result = await statLocalFile(job.filePath, job.root, circuit);
    if (!result.ok) {
      unavailable.add(result.root);
      console.warn(`[scan] 无法读取文件状态，本轮跳过该根的删除判定：${job.filePath}（${result.error.message}）`);
    }
    return { job, result };
  });

  const audioTextStats = new Map<number, { mtimeMs: number; sizeBytes: number }>();
  const audioMediaStats = new Map<number, { mtimeMs: number; sizeBytes: number }>();
  for (const { job, result } of audioStatResults) {
    if (!result.ok) {
      continue;
    }
    if (job.side === 'text') {
      audioTextStats.set(job.candidateIndex, { mtimeMs: result.mtimeMs, sizeBytes: result.sizeBytes });
    } else {
      audioMediaStats.set(job.candidateIndex, { mtimeMs: result.mtimeMs, sizeBytes: result.sizeBytes });
    }
  }

  const statAll = options.deferVideoStats === true;
  const videoSongs: ScannedSong[] = [];
  const videoSubtitleFiles: SubtitleFileRecord[] = [];

  if (!statAll) {
    // 纯本地扫描：先按名字/来源配对（纯内存），再只 stat 真正参与配对的候选。
    // - 视频或**首选**字幕 stat 失败 → 该根豁免删除，条目本轮跳过；首选由名字/格式决定，
    //   不会因为一次读取失败就改用次选字幕入库（ADR-0027 §4）。
    // - 落选字幕只写诊断表，stat 失败**不**参与删除豁免（ADR-0027 后果 4）。
    const pairs = pairVideoCandidates(videoCandidates, subtitleCandidates);
    const primaryPaths = new Set(pairs.map((pair) => pair.primary.path));
    const jobs: Array<{ key: string; path: string; root: string; markUnavailable: boolean }> = [];
    const seenJobs = new Set<string>();
    const pushJob = (kind: 'video' | 'subtitle', filePath: string, root: string, markUnavailable: boolean) => {
      const key = `${kind}\u0000${filePath}`;
      if (seenJobs.has(key)) {
        return;
      }
      seenJobs.add(key);
      jobs.push({ key, path: filePath, root, markUnavailable });
    };
    for (const pair of pairs) {
      pushJob('video', pair.video.path, pair.video.root, true);
      for (const subtitle of pair.subtitles) {
        pushJob('subtitle', subtitle.path, subtitle.root, primaryPaths.has(subtitle.path));
      }
    }

    const stats = new Map<string, { mtimeMs: number; sizeBytes: number }>();
    if (jobs.length > 0) {
      const results = await mapWithConcurrency(jobs, statConcurrency, async (job) => {
        const result = await statLocalFile(job.path, job.root, circuit);
        if (!result.ok && job.markUnavailable) {
          unavailable.add(result.root);
          console.warn(`[scan] 无法读取文件状态，本轮跳过该根的删除判定：${job.path}（${result.error.message}）`);
        }
        return { job, result };
      });
      for (const { job, result } of results) {
        if (result.ok) {
          stats.set(job.key, { mtimeMs: result.mtimeMs, sizeBytes: result.sizeBytes });
        }
      }
    }

    for (const pair of pairs) {
      const media = stats.get(`video\u0000${pair.video.path}`);
      const text = stats.get(`subtitle\u0000${pair.primary.path}`);
      if (!media || !text) {
        continue;
      }
      videoSongs.push({
        songId: pair.video.songId,
        textPath: pair.primary.path,
        mediaPath: pair.video.path,
        mediaKind: 'video',
        textMtimeMs: text.mtimeMs,
        mediaMtimeMs: media.mtimeMs,
        fileSizeBytes: media.sizeBytes
      });
      for (const subtitle of pair.subtitles) {
        const stat = stats.get(`subtitle\u0000${subtitle.path}`);
        videoSubtitleFiles.push({
          songId: pair.video.songId,
          subtitlePath: subtitle.path,
          format: subtitle.format,
          langSuffix: subtitle.langSuffix,
          isPrimary: subtitle.path === pair.primary.path,
          mtimeMs: stat?.mtimeMs ?? 0,
          sizeBytes: stat?.sizeBytes ?? 0
        });
      }
    }
  }

  const songs: ScannedSong[] = [];
  for (let index = 0; index < audioCandidates.length; index += 1) {
    const candidate = audioCandidates[index];
    const text = audioTextStats.get(index);
    const isExternal = isExternalAudioSourceId(candidate.sourceId);
    const media = isExternal
      ? text
        ? { mtimeMs: text.mtimeMs, sizeBytes: 0 }
        : undefined
      : audioMediaStats.get(index);
    if (!text || !media) {
      continue;
    }
    songs.push({
      songId: candidate.songId,
      textPath: candidate.textPath,
      mediaPath: candidate.mediaPath,
      mediaKind: 'audio',
      ...(candidate.sourceId ? { sourceId: candidate.sourceId } : {}),
      textMtimeMs: text.mtimeMs,
      mediaMtimeMs: media.mtimeMs,
      fileSizeBytes: media.sizeBytes
    });
  }

  songs.push(...videoSongs);
  const subtitleFiles = videoSubtitleFiles;

  songs.sort((left, right) => left.songId.localeCompare(right.songId));
  subtitleFiles.sort((left, right) => {
    const songDiff = left.songId.localeCompare(right.songId);
    return songDiff !== 0
      ? songDiff
      : Number(right.isPrimary) - Number(left.isPrimary) || left.subtitlePath.localeCompare(right.subtitlePath);
  });

  return {
    songs,
    unavailableDirs: [...unavailable],
    circuit,
    subtitleFiles,
    unavailableMediaSourceIds: [],
    unavailableTextSourceIds: [],
    videoCandidates,
    subtitleCandidates
  };
}
