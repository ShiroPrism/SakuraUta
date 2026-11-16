import fsPromises from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import path from 'node:path';
import { VIDEO_SONG_ID_PREFIX, type MediaKind } from '@okashi/core';

/**
 * 两阶段扫描的文件系统域（ADR-0016）：只负责「目录遍历 → 配对 → stat」，
 * 不依赖 SQLite / NLP / LRC 解析。索引处理（昂贵阶段）仍在 index.ts。
 *
 * 并发模型：
 * - readdir 严格串行（根与根之间、目录与目录之间均串行，深度优先）；
 * - stat 池上限 statConcurrency，每首配对歌曲产生文本侧/媒体侧两个独立任务，
 *   峰值文件系统并发 = statConcurrency。
 *
 * 不可用目录（unavailable dirs，借鉴 SPlayer-Next scanner.rs 的「宁漏勿误」语义）：
 * 根目录不可访问、根内任一子目录 readdir 失败、任一配对文件 stat 失败，
 * 都会把所属根整体标记为不可用。调用方据此豁免该根前缀下已有记录的删除判定。
 *
 * 媒体类型（ADR-0027）：`audio` 条目 = 音频 + `.lrc`；`video` 条目 = 视频 + 首选字幕。
 * 两种条目共用同一套 SongFile / ScannedSong 形状，列名按 §2.2 语义重载（见字段注释）。
 */

export interface SongFile {
  songId: string;
  /**
   * 文本文件路径（列名沿用旧名，语义重载，ADR-0027 §3）：
   * 音频条目是 `.lrc`；**视频条目是首选字幕文件**（`.ass` / `.srt`）。
   */
  textPath: string;
  /** 媒体文件路径：音频条目是音频文件；**视频条目是视频文件**。 */
  mediaPath: string;
  /** 媒体类型（ADR-0027）：`audio` | `video`。 */
  mediaKind: MediaKind;
  /** WebDAV 来源 id；本地条目缺省。 */
  sourceId?: string;
  /** WebDAV 首选字幕相对 base URL 的路径；本地条目缺省。 */
  remoteTextPath?: string;
}

/** 通过 stat 的配对歌曲（阶段一产物，进入昂贵处理前的完整文件状态）。 */
export interface ScannedSong extends SongFile {
  /** 文本侧 mtime：音频条目 = `.lrc`；视频条目 = **首选字幕**。 */
  textMtimeMs: number;
  /** 媒体侧 mtime：音频条目 = 音频；视频条目 = **视频**。 */
  mediaMtimeMs: number;
  /** 媒体文件大小（音频 / 视频）。 */
  fileSizeBytes: number;
  mediaEtag?: string | null;
  mediaLastModified?: string | null;
  textEtag?: string | null;
  textLastModified?: string | null;
  textContentHash?: string | null;
}

/**
 * 一份视频下配对到的字幕源（纯诊断，写入 `song_subtitles` 表，不参与任何查询路径）。
 * 落选字幕（`isPrimary=false`）**不产生任何歌词行**（ADR-0027 §4）。
 */
export interface SubtitleFileRecord {
  songId: string;
  subtitlePath: string;
  /** `'ass'` | `'srt'`。 */
  format: string;
  /** 语言后缀（`chs` / `ja` …）；无后缀为 `null`。 */
  langSuffix: string | null;
  isPrimary: boolean;
  mtimeMs: number;
  sizeBytes: number;
}

export interface ScanOutcome {
  /** 本轮成功配对且 stat 成功的媒体条目（音频 + 视频，已按 songId 排序）。 */
  songs: ScannedSong[];
  /** 本轮不可用的扫描根（resolved 绝对路径）。这些根下的删除判定应被豁免。 */
  unavailableDirs: string[];
  /** 本轮扫描的驱动器熔断器（run 级）：阶段二（LRC 读取）应继续传入，掉盘后快速失败。 */
  circuit: DriveCircuit;
  /** 本轮配对到的**全部**字幕源（含落选者），供调用方写 `song_subtitles`。 */
  subtitleFiles: SubtitleFileRecord[];
  /** 本轮不可用的 WebDAV 来源；这些来源下的删除判定应被豁免。 */
  unavailableSourceIds: string[];
}

/**
 * 每驱动器熔断器（ADR-0016）：同一驱动器连续 threshold 次 I/O 失败后跳闸，
 * 后续对该驱动器的请求快速失败——避免向已掉线的盘继续发送成百上千个
 * 注定失败的 I/O（正是「掉盘后整轮全失败、耗时极长」的根因）。
 * 跳闸在本轮扫描内不可恢复（新的一轮扫描/进程重建熔断器）；
 * 未跳闸驱动器的任何一次成功都会复位其连续失败计数。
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
  | string
  | { audioDir: string; lyricsDir: string }
  | { audioDirs: string[]; lyricsDirs: string[]; videoDirs?: string[] };

const AUDIO_EXTENSIONS = new Set(['.mp3', '.flac', '.wav', '.m4a', '.ogg', '.aac', '.opus']);
/** 视频扩展名（ADR-0027 §4）。 */
const VIDEO_EXTENSIONS = new Set(['.mkv', '.mp4']);
/** 字幕扩展名（ADR-0027 §4）：字幕不单独设目录，只在视频根内查找。 */
const SUBTITLE_EXTENSIONS = new Set(['.ass', '.srt']);

/**
 * 字幕语言的**原子码表**（`Show.chs.ass` → `chs`）。配对时先剥掉末位语言后缀再与视频比基名：
 * 一份视频的多语言字幕（chs/cht/ja…）必须都配到同一个视频条目上。
 *
 * 它同时是 `segmentLanguageCodes()` 的原子码集合：末位 token 允许是这些码的**组合**
 * （`scjp` = `sc` + `jp`），故这里只列原子码、不列组合本身。
 */
const SUBTITLE_LANGUAGE_SUFFIXES = new Set(['chs', 'cht', 'sc', 'tc', 'zh', 'ja', 'jp', 'jpn', 'chi', 'eng']);

/**
 * 切分用码表：按长度降序，保证「最长优先」（`jpn` 必须先于 `jp` 尝试，
 * 否则 `jpn` 会被切成 `jp` + `n` 而误判失败）。同一长度的相对顺序不影响结果。
 */
const SUBTITLE_LANGUAGE_CODES_LONGEST_FIRST = [...SUBTITLE_LANGUAGE_SUFFIXES].sort(
  (left, right) => right.length - left.length
);

export interface VideoPairingFile {
  path: string;
  baseKey: string;
}

export interface SubtitlePairingFile extends VideoPairingFile {
  format: string;
  langSuffix: string | null;
}

export interface PairedVideo<TVideo extends VideoPairingFile, TSubtitle extends SubtitlePairingFile> {
  video: TVideo;
  primary: TSubtitle;
  subtitles: TSubtitle[];
}

/** 基名（相对路径去扩展名，已 lowercase + NFC）末尾的 `.xxx` 片段。 */
const TRAILING_DOTTED_TOKEN_REGEX = /\.([a-z0-9]+)$/;

/**
 * 首选字幕的同格式语言优先级：`ja/jp` > `chs/sc/zh` > `cht/tc` > 无后缀 > 其他。
 * 复合后缀（`scjp`/`tcjp`）按**向量**比较，见 `languageRankVector()`。
 */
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

/**
 * Normalize the various accepted argument shapes into parallel arrays.
 *
 * `videoDirs` 缺省为 `[]`（= 开关关闭态）：不配视频目录时扫描路径、耗时与结果
 * 与改动前完全一致（父 design §6 的兼容性要求）。
 */
export function normalizeScanArgs(args: ScanOptions): {
  audioDirs: string[];
  lyricsDirs: string[];
  videoDirs: string[];
} {
  if (typeof args === 'string') {
    return { audioDirs: [args], lyricsDirs: [args], videoDirs: [] };
  }
  if ('audioDirs' in args) {
    return {
      audioDirs: args.audioDirs.length > 0 ? args.audioDirs : ['.'],
      lyricsDirs: args.lyricsDirs.length > 0 ? args.lyricsDirs : ['.'],
      videoDirs: (args.videoDirs ?? []).map((dir) => dir.trim()).filter((dir) => dir.length > 0)
    };
  }
  // Legacy single-dir shape
  return { audioDirs: [args.audioDir], lyricsDirs: [args.lyricsDir], videoDirs: [] };
}

/**
 * 把 token **完全**切成语言码序列（`scjp` → `['sc','jp']`）；无法完全切分则 `null`。
 *
 * 最长优先 + 回溯：`jp` 是 `jpn` 的前缀，若先匹配短码，`jpn` 会被切成 `jp` + `n`
 * （`n` 不是码）而误判失败。回溯点记录在 `deadEnds`，避免重复搜索同一位置。
 *
 * 反例（一律 `null`）：`5` / `01` / `pv` / `720p` / `x265` / `scn` / `jap` / 空串。
 */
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

/**
 * 基名末尾的语言后缀（`show.chs` → `chs`，`show.scjp` → `scjp`），不是语言后缀则 `null`。
 *
 * 判定口径是末位 token「**可由原子码完全切分**」（而非整体命中白名单）：
 * 枚举白名单每遇到一种新的发布形态就要打一次补丁（`scjp`/`tcjp` 的 bug 即由此而来），
 * 切分判定一次覆盖任意组合（`jpsc` / `chsjp` / `chtjp` …）。
 * 返回的是**整个 token**，调用方据此剥掉整段（含点）。
 */
export function subtitleLanguageSuffix(baseKey: string): string | null {
  const match = TRAILING_DOTTED_TOKEN_REGEX.exec(baseKey);
  if (!match) {
    return null;
  }
  return segmentLanguageCodes(match[1]) === null ? null : match[1];
}

/**
 * 剥掉基名末尾的语言后缀，得到与视频相同的配对键（ADR-0027 §4）。
 *
 * 输入是 `buildRelativeBaseKey()` 的产物（相对路径、去扩展名、lowercase + NFC、`/` 分隔）。
 *
 * **只剥一层是刻意的**（不递归）：递归会把 `Show.ja.chs` 吃成 `Show`，把配对判据从
 * 「键相等」放宽成「前缀相等」，误配风险随之升高。
 * 但末位 token 允许是**语言码组合**而非单个码：`scjp`（简体+日语）/ `tcjp`（繁体+日语）
 * 必须整段剥掉，否则字幕键 `…[flac].scjp` 永远不等于视频键 `…[flac]`。
 * 真实反例：`[DBD-Raws][…][01][1080P][BDRip][HEVC-10bit][FLAC].scjp.ass` / `.tcjp.ass`
 * （修复前该发布 22 份字幕配对成功 0 份，无一条目入库）。
 */
export function normalizeSubtitleLanguageSuffix(baseKey: string): string {
  const suffix = subtitleLanguageSuffix(baseKey);
  if (!suffix) {
    return baseKey;
  }
  return baseKey.slice(0, -(suffix.length + 1));
}

/**
 * 基名的**语言优先级向量**（ADR-0027 §4 的优先级在复合后缀下的推广）。
 *
 * 切分出的各码各自查 rank（查不到落 `SUBTITLE_LANGUAGE_RANK_OTHER`，如 `eng`），
 * 再**升序**排列；无语言后缀的是 `[NONE]`。复合码没有单一标量语义 ——
 * 压成标量会让 `scjp`/`tcjp` 双双落入「其他」档（比无后缀还低），两者同值只能靠
 * 路径字典序分胜负。向量化后 `[0] < [0,1] < [0,2] < [1] < [2] < [3] < [4]`：
 * `ja` > `scjp` > `tcjp` > `chs` > `cht` > 无后缀 > 其他，与既有优先级同构。
 */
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

/** 语言优先级向量比较：逐元素比较，**短前缀先于长前缀**（`[0]` < `[0,1]` < `[1]`）。 */
function compareLanguageRankVectors(left: number[], right: number[]): number {
  const shared = Math.min(left.length, right.length);
  for (let index = 0; index < shared; index += 1) {
    if (left[index] !== right[index]) {
      return left[index] - right[index];
    }
  }
  return left.length - right.length;
}

/**
 * 从多份候选字幕里挑首选（ADR-0027 §4 / prd R3.4）。
 *
 * 输入是**字幕文件路径**（不是基名）。优先级：
 * ① `.ass` > `.srt`；② 同格式按语言优先级向量（`ja/jp` > `scjp` > `tcjp` > `chs/sc/zh`
 * > `cht/tc` > 无后缀 > 其他）；③ 再按路径字典序。
 * 落选者由调用方写 `song_subtitles(is_primary=0)`，不产生歌词行。
 */
export function pickPrimarySubtitle(candidates: string[]): string {
  if (candidates.length === 0) {
    return '';
  }

  const rankOf = (filePath: string): { format: number; language: number[] } => {
    const extension = path.extname(filePath).toLowerCase();
    const formatRank = extension === '.ass' ? 0 : extension === '.srt' ? 1 : 2;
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

/**
 * 判断 filePath 是否位于 root 目录树内（删除豁免的前缀判定）。
 * 统一 resolve + NFC + lowercase 后用 path.relative 判定，避免 `D:\Music2`
 * 误命中 `D:\Music` 这类朴素字符串前缀问题。
 */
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

function normalizeSongId(rootDir: string, textPath: string): string {
  const rel = path.relative(rootDir, textPath);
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

interface RootUsage {
  root: string;
  asAudio: boolean;
  asLyrics: boolean;
  /** 该根是视频根（其下查视频与字幕，ADR-0027 §4）。 */
  asVideo: boolean;
}

/**
 * 解析扫描根并去重：audioDirs / lyricsDirs / videoDirs 各自按序去除精确重复，
 * 再合并成唯一的根集合。同一根承担多种用途时只遍历一次（videoDirs 为空数组时
 * 与改动前的行为完全一致）。
 */
function resolveRootUsages(audioDirs: string[], lyricsDirs: string[], videoDirs: string[] = []): RootUsage[] {
  const dedupe = (dirs: string[]): string[] => {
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
  };

  const usages = new Map<string, RootUsage>();
  for (const root of dedupe(audioDirs)) {
    const usage = usages.get(root) ?? { root, asAudio: false, asLyrics: false, asVideo: false };
    usage.asAudio = true;
    usages.set(root, usage);
  }
  for (const root of dedupe(lyricsDirs)) {
    const usage = usages.get(root) ?? { root, asAudio: false, asLyrics: false, asVideo: false };
    usage.asLyrics = true;
    usages.set(root, usage);
  }
  for (const root of dedupe(videoDirs)) {
    const usage = usages.get(root) ?? { root, asAudio: false, asLyrics: false, asVideo: false };
    usage.asVideo = true;
    usages.set(root, usage);
  }
  return [...usages.values()];
}

/**
 * 单根串行遍历：目录与目录之间严格串行（深度优先），返回该根下所有文件路径。
 * 子目录 readdir 失败时记录 hadTraversalError 并继续兄弟目录（部分可见仍产出）；
 * 熔断跳闸后剩余子目录直接跳过（不再向死盘发请求）；
 * 根本身 readdir 失败则抛出，由调用方把根标记为不可用。
 */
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
        continue;
      }
      if (entry.isFile()) {
        files.push(fullPath);
      }
    }
  };

  await walk(root);
  return { files, hadTraversalError };
}

interface PairedCandidate extends SongFile {
  lrcRoot: string;
  audioRoot: string;
  /** 视频条目独有：该视频下配对到的**全部**字幕源（含落选者）。 */
  subtitleCandidates?: SubtitleCandidate[];
}

interface SubtitleCandidate extends SubtitlePairingFile {
  root: string;
}

interface LocalVideoCandidate extends VideoPairingFile {
  root: string;
}

/**
 * 视频 + 字幕配对唯一实现：本地扫描与 WebDAV 扫描共用。
 * 输入必须已经按各自根目录算好 `baseKey`；孤儿字幕在内部丢弃。
 */
export function pairVideoFiles<TVideo extends VideoPairingFile, TSubtitle extends SubtitlePairingFile>(
  videos: TVideo[],
  subtitles: TSubtitle[]
): Array<PairedVideo<TVideo, TSubtitle>> {
  const videoByKey = new Map(videos.map((video) => [video.baseKey, video]));
  const subtitlesByVideoKey = new Map<string, TSubtitle[]>();
  for (const subtitle of subtitles) {
    const videoKey = normalizeSubtitleLanguageSuffix(subtitle.baseKey);
    if (!videoByKey.has(videoKey)) {
      continue;
    }
    const group = subtitlesByVideoKey.get(videoKey) ?? [];
    group.push(subtitle);
    subtitlesByVideoKey.set(videoKey, group);
  }

  const paired: Array<PairedVideo<TVideo, TSubtitle>> = [];
  for (const [videoKey, group] of subtitlesByVideoKey) {
    const video = videoByKey.get(videoKey);
    if (!video) {
      continue;
    }
    group.sort((left, right) => left.path.localeCompare(right.path));
    const primaryPath = pickPrimarySubtitle(group.map((subtitle) => subtitle.path));
    const primary = group.find((subtitle) => subtitle.path === primaryPath) ?? group[0];
    paired.push({ video, primary, subtitles: group });
  }
  return paired;
}

/**
 * 阶段一前半：串行遍历 + 内存配对。容忍不可用根（记录到 unavailableDirs），
 * 绝不因单个根/子目录错误让整轮扫描失败。
 */
async function walkAndPairCandidates(
  audioDirs: string[],
  lyricsDirs: string[],
  videoDirs: string[],
  circuit: DriveCircuit
): Promise<{ candidates: PairedCandidate[]; unavailableDirs: string[] }> {
  const rootUsages = resolveRootUsages(audioDirs, lyricsDirs, videoDirs);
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
        // 任一子目录遍历失败：整根标记不可用，宁漏勿误（ADR-0016）。
        unavailable.add(usage.root);
      }
    } catch (error) {
      // 根不可访问（未挂载/权限等）：标记不可用，本轮跳过该根。
      unavailable.add(usage.root);
      console.warn(`[scan] 目录不可访问，本轮跳过：${usage.root}（${(error as Error).message}）`);
    }
  }

  // audio baseKey → { path, root }，全局 first-wins（与旧行为一致）。
  const audioByBaseKey = new Map<string, { path: string; root: string }>();
  for (const usage of rootUsages) {
    if (!usage.asAudio) {
      continue;
    }
    for (const filePath of filesByRoot.get(usage.root) ?? []) {
      const ext = path.extname(filePath).toLowerCase();
      if (!AUDIO_EXTENSIONS.has(ext)) {
        continue;
      }
      const baseKey = buildRelativeBaseKey(usage.root, filePath, ext);
      if (audioByBaseKey.has(baseKey)) {
        console.warn(`[scan] Duplicate audio baseKey "${baseKey}" — keeping first, skipping ${filePath}`);
        continue;
      }
      audioByBaseKey.set(baseKey, { path: filePath, root: usage.root });
    }
  }

  // video baseKey → { path, root }，同样全局 first-wins + warn（ADR-0027 §4）。
  const videoByBaseKey = new Map<string, Omit<LocalVideoCandidate, 'baseKey'>>();
  for (const usage of rootUsages) {
    if (!usage.asVideo) {
      continue;
    }
    for (const filePath of filesByRoot.get(usage.root) ?? []) {
      const ext = path.extname(filePath).toLowerCase();
      if (!VIDEO_EXTENSIONS.has(ext)) {
        continue;
      }
      const baseKey = buildRelativeBaseKey(usage.root, filePath, ext);
      if (videoByBaseKey.has(baseKey)) {
        console.warn(`[scan] Duplicate video baseKey "${baseKey}" — keeping first, skipping ${filePath}`);
        continue;
      }
      videoByBaseKey.set(baseKey, { path: filePath, root: usage.root });
    }
  }

  const candidates: PairedCandidate[] = [];
  const seenSongIds = new Set<string>();
  for (const usage of rootUsages) {
    if (!usage.asLyrics) {
      continue;
    }
    for (const filePath of filesByRoot.get(usage.root) ?? []) {
      const ext = path.extname(filePath).toLowerCase();
      if (ext !== '.lrc') {
        continue;
      }
      const baseKey = buildRelativeBaseKey(usage.root, filePath, ext);
      const audio = audioByBaseKey.get(baseKey);
      if (!audio) {
        continue;
      }
      const songId = normalizeSongId(usage.root, filePath);
      if (seenSongIds.has(songId)) {
        console.warn(`[scan] Duplicate songId "${songId}" — keeping first, skipping ${filePath}`);
        continue;
      }
      seenSongIds.add(songId);
      candidates.push({
        songId,
        textPath: filePath,
        mediaPath: audio.path,
        mediaKind: 'audio',
        lrcRoot: usage.root,
        audioRoot: audio.root
      });
    }
  }

  // 字幕只在视频根内查找（R3.2）；配对规则由 pairVideoFiles 唯一实现。
  const subtitleCandidates: SubtitleCandidate[] = [];
  for (const usage of rootUsages) {
    if (!usage.asVideo) {
      continue;
    }
    for (const filePath of filesByRoot.get(usage.root) ?? []) {
      const ext = path.extname(filePath).toLowerCase();
      if (!SUBTITLE_EXTENSIONS.has(ext)) {
        continue;
      }
      const subtitleKey = buildRelativeBaseKey(usage.root, filePath, ext);
      const videoKey = normalizeSubtitleLanguageSuffix(subtitleKey);
      if (!videoByBaseKey.has(videoKey)) {
        // 孤儿字幕（无对应视频）→ 丢弃（R3.5）
        continue;
      }
      subtitleCandidates.push({
        path: filePath,
        baseKey: subtitleKey,
        root: usage.root,
        format: ext.slice(1),
        langSuffix: subtitleLanguageSuffix(subtitleKey)
      });
    }
  }

  const videoCandidates: LocalVideoCandidate[] = [...videoByBaseKey.entries()].map(([baseKey, video]) => ({
    ...video,
    baseKey
  }));
  for (const { video, primary, subtitles } of pairVideoFiles(videoCandidates, subtitleCandidates)) {
    // 身份以**视频**为基准：换一份字幕不换 songId（ADR-0027 §1）
    const songId = VIDEO_SONG_ID_PREFIX + normalizeSongId(video.root, video.path);
    if (seenSongIds.has(songId)) {
      console.warn(`[scan] Duplicate songId "${songId}" — keeping first, skipping ${video.path}`);
      continue;
    }
    seenSongIds.add(songId);
    candidates.push({
      songId,
      textPath: primary.path,
      mediaPath: video.path,
      mediaKind: 'video',
      lrcRoot: primary.root,
      audioRoot: video.root,
      subtitleCandidates: subtitles
    });
  }

  candidates.sort((left, right) => left.songId.localeCompare(right.songId));
  return { candidates, unavailableDirs: [...unavailable] };
}

/**
 * 扫描并配对，不做 stat（音频 + 视频条目）。`scanSongFiles` 公共 API 的实现核心：
 * 返回所有可配对条目（容忍不可用根），语义与旧版一致（新增容忍性 + 视频条目）。
 */
export async function walkAndPair(
  audioDirs: string[],
  lyricsDirs: string[],
  videoDirs: string[] = []
): Promise<SongFile[]> {
  const { candidates, unavailableDirs } = await walkAndPairCandidates(
    audioDirs,
    lyricsDirs,
    videoDirs,
    new DriveCircuit()
  );
  if (unavailableDirs.length > 0) {
    console.warn(`[scan] 以下目录本轮不可用：${unavailableDirs.join(', ')}`);
  }
  return candidates.map(({ songId, textPath, mediaPath, mediaKind }) => ({
    songId,
    textPath,
    mediaPath,
    mediaKind
  }));
}

interface StatJob {
  candidateIndex: number;
  /**
   * 文本侧（`.lrc` / 字幕）与媒体侧（音频 / 视频）各一组，语义按 mediaKind 归位。
   *
   * ⚠️ 字段叫 `jobKind` 而不是 `kind`（ADR-0030 §5）：这是**扫描期的文件分类**，
   * 与入库后的媒体身份 `MediaKind`（`'audio' | 'video'`）**不是一回事** —— 取值域重合纯属巧合
   * （本字段额外区分「歌词 vs 字幕」）。两者共用 `kind` 一词会让 `grep kind` 同时命中
   * 两套逻辑，改 `MediaKind` 时容易误伤扫描分支。**不要**把它们合并成一个类型。
   */
  jobKind: 'lrc' | 'subtitle' | 'audio' | 'video';
  filePath: string;
  root: string;
}

type StatJobResult =
  { ok: true; job: StatJob; mtimeMs: number; sizeBytes: number } | { ok: false; job: StatJob; error: Error };

/**
 * 两阶段扫描的完整阶段一：串行遍历 → 配对 → 受限 stat。
 *
 * stat 以单文件为任务粒度进入并发池（默认串行=1，峰值并发 = statConcurrency；
 * U 盘/移动存储保持默认，健康盘可通过 scanConcurrency 调高，ADR-0016）。
 * 任一文件 stat 失败：所属根整体标记不可用，该歌曲本轮跳过
 * （不产出、不参与删除判定——由不可用根豁免兜底，宁漏勿误）。
 * 同一驱动器连续多次失败触发熔断，剩余请求快速失败，不再轰击死盘。
 */
export async function scanLibrary(options: {
  audioDirs: string[];
  lyricsDirs: string[];
  /** 视频根（缺省 `[]`：不扫视频，行为与改动前一致）。 */
  videoDirs?: string[];
  statConcurrency?: number;
  circuit?: DriveCircuit;
}): Promise<ScanOutcome> {
  const statConcurrency = Math.max(1, Math.floor(options.statConcurrency ?? 1));
  const circuit = options.circuit ?? new DriveCircuit();
  const { candidates, unavailableDirs } = await walkAndPairCandidates(
    options.audioDirs,
    options.lyricsDirs,
    options.videoDirs ?? [],
    circuit
  );
  const unavailable = new Set(unavailableDirs);

  const statJobs: StatJob[] = candidates.flatMap((candidate, candidateIndex) => [
    {
      candidateIndex,
      jobKind: candidate.mediaKind === 'video' ? ('subtitle' as const) : ('lrc' as const),
      filePath: candidate.textPath,
      root: candidate.lrcRoot
    },
    {
      candidateIndex,
      jobKind: candidate.mediaKind === 'video' ? ('video' as const) : ('audio' as const),
      filePath: candidate.mediaPath,
      root: candidate.audioRoot
    }
  ]);

  const statResults = await mapWithConcurrency(statJobs, statConcurrency, async (job): Promise<StatJobResult> => {
    if (circuit.isTripped(job.filePath)) {
      return { ok: false, job, error: new Error('drive circuit open') };
    }
    try {
      const stats = await fsPromises.stat(job.filePath);
      circuit.recordSuccess(job.filePath);
      return {
        ok: true,
        job,
        mtimeMs: Math.floor(stats.mtimeMs),
        sizeBytes: Math.max(0, Number(stats.size ?? 0))
      };
    } catch (error) {
      circuit.recordFailure(job.filePath);
      return { ok: false, job, error: error as Error };
    }
  });

  const textStats = new Map<number, { mtimeMs: number; sizeBytes: number }>();
  const mediaStats = new Map<number, { mtimeMs: number; sizeBytes: number }>();
  for (const result of statResults) {
    if (!result.ok) {
      unavailable.add(result.job.root);
      console.warn(
        `[scan] 无法读取文件状态，本轮跳过该根的删除判定：${result.job.filePath}（${result.error.message}）`
      );
      continue;
    }
    if (result.job.jobKind === 'lrc' || result.job.jobKind === 'subtitle') {
      textStats.set(result.job.candidateIndex, { mtimeMs: result.mtimeMs, sizeBytes: result.sizeBytes });
    } else {
      mediaStats.set(result.job.candidateIndex, { mtimeMs: result.mtimeMs, sizeBytes: result.sizeBytes });
    }
  }

  const songs: ScannedSong[] = [];
  /** 存活视频条目 → 其全部字幕源（用于补 stat 落选字幕并写 song_subtitles）。 */
  const survivingVideoSubtitles: Array<{
    songId: string;
    primaryPath: string;
    subtitles: SubtitleCandidate[];
  }> = [];

  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    const text = textStats.get(index);
    const media = mediaStats.get(index);
    if (!text || !media) {
      // 另一半 stat 失败时已把所属根标为不可用；这里跳过该条目即可。
      continue;
    }
    songs.push({
      songId: candidate.songId,
      textPath: candidate.textPath,
      mediaPath: candidate.mediaPath,
      mediaKind: candidate.mediaKind,
      textMtimeMs: text.mtimeMs,
      mediaMtimeMs: media.mtimeMs,
      fileSizeBytes: media.sizeBytes
    });

    if (candidate.mediaKind === 'video' && candidate.subtitleCandidates) {
      survivingVideoSubtitles.push({
        songId: candidate.songId,
        primaryPath: candidate.textPath,
        subtitles: candidate.subtitleCandidates
      });
    }
  }

  const subtitleFiles = await buildSubtitleSources(survivingVideoSubtitles, textStats, candidates, circuit);
  return { songs, unavailableDirs: [...unavailable], unavailableSourceIds: [], circuit, subtitleFiles };
}

/**
 * 组装 `song_subtitles` 的落库数据。
 *
 * 首选字幕的 mtime/size 复用主 stat 的结果；**落选字幕**另做一次探测（纯诊断数据）。
 * 这一轮失败**不**把所属根标为不可用、也不影响条目产出 —— 诊断表的可用性不参与
 * 删除判定与增量判定（宁漏勿误只针对索引数据本身）。
 */
async function buildSubtitleSources(
  videos: Array<{ songId: string; primaryPath: string; subtitles: SubtitleCandidate[] }>,
  textStats: Map<number, { mtimeMs: number; sizeBytes: number }>,
  candidates: PairedCandidate[],
  circuit: DriveCircuit
): Promise<SubtitleFileRecord[]> {
  if (videos.length === 0) {
    return [];
  }

  const primaryStatsBySongId = new Map<string, { mtimeMs: number; sizeBytes: number }>();
  for (let index = 0; index < candidates.length; index += 1) {
    const stats = textStats.get(index);
    if (stats && candidates[index].mediaKind === 'video') {
      primaryStatsBySongId.set(candidates[index].songId, stats);
    }
  }

  const secondaryJobs: Array<{ songId: string; subtitle: SubtitleCandidate }> = [];
  for (const video of videos) {
    for (const subtitle of video.subtitles) {
      if (subtitle.path !== video.primaryPath) {
        secondaryJobs.push({ songId: video.songId, subtitle });
      }
    }
  }

  const secondaryStats = new Map<string, { mtimeMs: number; sizeBytes: number }>();
  if (secondaryJobs.length > 0) {
    const results = await mapWithConcurrency(secondaryJobs, 1, async (job) => {
      if (circuit.isTripped(job.subtitle.path)) {
        return { job, ok: false as const };
      }
      try {
        const stats = await fsPromises.stat(job.subtitle.path);
        return { job, ok: true as const, mtimeMs: Math.floor(stats.mtimeMs), sizeBytes: Math.max(0, stats.size) };
      } catch {
        return { job, ok: false as const };
      }
    });
    for (const result of results) {
      if (result.ok) {
        secondaryStats.set(`${result.job.songId}\u0000${result.job.subtitle.path}`, {
          mtimeMs: result.mtimeMs,
          sizeBytes: result.sizeBytes
        });
      }
    }
  }

  const records: SubtitleFileRecord[] = [];
  for (const video of videos) {
    const primaryStats = primaryStatsBySongId.get(video.songId);
    for (const subtitle of video.subtitles) {
      const isPrimary = subtitle.path === video.primaryPath;
      const stats = isPrimary
        ? (primaryStats ?? { mtimeMs: 0, sizeBytes: 0 })
        : (secondaryStats.get(`${video.songId}\u0000${subtitle.path}`) ?? { mtimeMs: 0, sizeBytes: 0 });
      records.push({
        songId: video.songId,
        subtitlePath: subtitle.path,
        format: subtitle.format,
        langSuffix: subtitle.langSuffix,
        isPrimary,
        mtimeMs: stats.mtimeMs,
        sizeBytes: stats.sizeBytes
      });
    }
  }
  return records;
}
