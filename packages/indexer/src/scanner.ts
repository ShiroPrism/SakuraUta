import fsPromises from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import path from 'node:path';

/**
 * 两阶段扫描的文件系统域（ADR-0016）：只负责「目录遍历 → 配对 → stat」，
 * 不依赖 SQLite / NLP / LRC 解析。索引处理（昂贵阶段）仍在 index.ts。
 *
 * 并发模型：
 * - readdir 严格串行（根与根之间、目录与目录之间均串行，深度优先）；
 * - stat 池上限 statConcurrency，每首配对歌曲产生 lrc/audio 两个独立任务，
 *   峰值文件系统并发 = statConcurrency。
 *
 * 不可用目录（unavailable dirs，借鉴 SPlayer-Next scanner.rs 的「宁漏勿误」语义）：
 * 根目录不可访问、根内任一子目录 readdir 失败、任一配对文件 stat 失败，
 * 都会把所属根整体标记为不可用。调用方据此豁免该根前缀下已有记录的删除判定。
 */

export interface SongFile {
  songId: string;
  lrcPath: string;
  audioPath: string;
}

/** 通过 stat 的配对歌曲（阶段一产物，进入昂贵处理前的完整文件状态）。 */
export interface ScannedSong extends SongFile {
  lrcMtimeMs: number;
  audioMtimeMs: number;
  fileSizeBytes: number;
}

export interface ScanOutcome {
  /** 本轮成功配对且 stat 成功的歌曲（已按 songId 排序）。 */
  songs: ScannedSong[];
  /** 本轮不可用的扫描根（resolved 绝对路径）。这些根下的删除判定应被豁免。 */
  unavailableDirs: string[];
  /** 本轮扫描的驱动器熔断器（run 级）：阶段二（LRC 读取）应继续传入，掉盘后快速失败。 */
  circuit: DriveCircuit;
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
  | { audioDirs: string[]; lyricsDirs: string[] };

const AUDIO_EXTENSIONS = new Set(['.mp3', '.flac', '.wav', '.m4a', '.ogg', '.aac', '.opus']);

function normalizePathKey(filePath: string): string {
  return path.normalize(filePath).normalize('NFC').toLowerCase();
}

/** Normalize the various accepted argument shapes into parallel arrays. */
export function normalizeScanArgs(args: ScanOptions): { audioDirs: string[]; lyricsDirs: string[] } {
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

interface RootUsage {
  root: string;
  asAudio: boolean;
  asLyrics: boolean;
}

/**
 * 解析扫描根并去重：audioDirs / lyricsDirs 各自按序去除精确重复，
 * 再合并成唯一的根集合。同一根既当 audio 又当 lyrics 时只遍历一次。
 */
function resolveRootUsages(audioDirs: string[], lyricsDirs: string[]): RootUsage[] {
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
    const usage = usages.get(root) ?? { root, asAudio: false, asLyrics: false };
    usage.asAudio = true;
    usages.set(root, usage);
  }
  for (const root of dedupe(lyricsDirs)) {
    const usage = usages.get(root) ?? { root, asAudio: false, asLyrics: false };
    usage.asLyrics = true;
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
}

/**
 * 阶段一前半：串行遍历 + 内存配对。容忍不可用根（记录到 unavailableDirs），
 * 绝不因单个根/子目录错误让整轮扫描失败。
 */
async function walkAndPairCandidates(
  audioDirs: string[],
  lyricsDirs: string[],
  circuit: DriveCircuit
): Promise<{ candidates: PairedCandidate[]; unavailableDirs: string[] }> {
  const rootUsages = resolveRootUsages(audioDirs, lyricsDirs);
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
        lrcPath: filePath,
        audioPath: audio.path,
        lrcRoot: usage.root,
        audioRoot: audio.root
      });
    }
  }

  candidates.sort((left, right) => left.songId.localeCompare(right.songId));
  return { candidates, unavailableDirs: [...unavailable] };
}

/**
 * 扫描并配对，不做 stat。`scanSongFiles` 公共 API 的实现核心：
 * 返回所有可配对歌曲（容忍不可用根），语义与旧版一致（新增容忍性）。
 */
export async function walkAndPair(audioDirs: string[], lyricsDirs: string[]): Promise<SongFile[]> {
  const { candidates, unavailableDirs } = await walkAndPairCandidates(audioDirs, lyricsDirs, new DriveCircuit());
  if (unavailableDirs.length > 0) {
    console.warn(`[scan] 以下目录本轮不可用：${unavailableDirs.join(', ')}`);
  }
  return candidates.map(({ songId, lrcPath, audioPath }) => ({ songId, lrcPath, audioPath }));
}

interface StatJob {
  candidateIndex: number;
  kind: 'lrc' | 'audio';
  filePath: string;
  root: string;
}

type StatJobResult =
  | { ok: true; job: StatJob; mtimeMs: number; sizeBytes: number }
  | { ok: false; job: StatJob; error: Error };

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
  statConcurrency?: number;
  circuit?: DriveCircuit;
}): Promise<ScanOutcome> {
  const statConcurrency = Math.max(1, Math.floor(options.statConcurrency ?? 1));
  const circuit = options.circuit ?? new DriveCircuit();
  const { candidates, unavailableDirs } = await walkAndPairCandidates(
    options.audioDirs,
    options.lyricsDirs,
    circuit
  );
  const unavailable = new Set(unavailableDirs);

  const statJobs: StatJob[] = candidates.flatMap((candidate, candidateIndex) => [
    { candidateIndex, kind: 'lrc' as const, filePath: candidate.lrcPath, root: candidate.lrcRoot },
    { candidateIndex, kind: 'audio' as const, filePath: candidate.audioPath, root: candidate.audioRoot }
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

  const lrcStats = new Map<number, { mtimeMs: number }>();
  const audioStats = new Map<number, { mtimeMs: number; sizeBytes: number }>();
  for (const result of statResults) {
    if (!result.ok) {
      unavailable.add(result.job.root);
      console.warn(
        `[scan] 无法读取文件状态，本轮跳过该根的删除判定：${result.job.filePath}（${result.error.message}）`
      );
      continue;
    }
    if (result.job.kind === 'lrc') {
      lrcStats.set(result.job.candidateIndex, { mtimeMs: result.mtimeMs });
    } else {
      audioStats.set(result.job.candidateIndex, { mtimeMs: result.mtimeMs, sizeBytes: result.sizeBytes });
    }
  }

  const songs: ScannedSong[] = [];
  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    const lrc = lrcStats.get(index);
    const audio = audioStats.get(index);
    if (!lrc || !audio) {
      // 另一半 stat 失败时已把所属根标为不可用；这里跳过该歌曲即可。
      continue;
    }
    songs.push({
      songId: candidate.songId,
      lrcPath: candidate.lrcPath,
      audioPath: candidate.audioPath,
      lrcMtimeMs: lrc.mtimeMs,
      audioMtimeMs: audio.mtimeMs,
      fileSizeBytes: audio.sizeBytes
    });
  }

  return { songs, unavailableDirs: [...unavailable], circuit };
}
