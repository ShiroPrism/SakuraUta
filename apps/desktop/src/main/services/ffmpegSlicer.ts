import { execFile } from 'node:child_process';
import { rm, stat } from 'node:fs/promises';

export interface SliceAudioParams {
  inputPath: string;
  outputPath: string;
  startSec: number;
  durationSec: number;
  volumeGain?: number;
  /** 可选自定义 ffmpeg 可执行文件路径；缺省走系统 PATH 中的 `ffmpeg`。 */
  executablePath?: string;
}

export interface ExtractVideoStillParams {
  inputPath: string;
  outputPath: string;
  timeSec: number;
  /** 可选自定义 ffmpeg 可执行文件路径；缺省走系统 PATH 中的 `ffmpeg`。 */
  executablePath?: string;
}

export interface FfmpegRunOptions {
  timeoutMs?: number;
}

export type FfmpegRunner = (file: string, args: readonly string[], options?: FfmpegRunOptions) => Promise<void>;
export type FfmpegOutputRunner = (file: string, args: readonly string[]) => Promise<string>;

const VIDEO_STILL_MAX_DIMENSION = 1280;
const VIDEO_STILL_JPEG_QUALITY = '2';
const VIDEO_STILL_TIMEOUT_MS = 15_000;
const VIDEO_STILL_SCALE_FILTER = `scale='min(${VIDEO_STILL_MAX_DIMENSION},iw)':'min(${VIDEO_STILL_MAX_DIMENSION},ih)':force_original_aspect_ratio=decrease`;
const FFMPEG_MISSING_MESSAGE =
  'ffmpeg 未找到，请先安装 ffmpeg 并确保其已添加到系统 PATH（或在「设置 → Anki」中一键下载）';
const VIDEO_STILL_NO_OUTPUT_MESSAGE = '视频截图失败: 所选时间点没有可用的画面，请确认视频可播放且时间点在视频范围内';
const VIDEO_STILL_TIMEOUT_MESSAGE = '视频截图失败: FFmpeg 取帧超时，请稍后重试或更换视频';

/** Slice the audio stream from either an audio file or a video container. */
export function buildFfmpegSliceArgs(params: SliceAudioParams): string[] {
  const args: string[] = [
    '-ss',
    String(params.startSec),
    '-i',
    params.inputPath,
    '-y',
    '-vn',
    '-acodec',
    'libmp3lame',
    '-b:a',
    '192k'
  ];

  if (params.volumeGain !== undefined && Number.isFinite(params.volumeGain) && params.volumeGain !== 1) {
    args.push('-filter:a', `volume=${params.volumeGain}`);
  }

  args.push('-t', String(params.durationSec), params.outputPath);
  return args;
}

/** 构建从真实视频轨提取单帧 JPEG 的参数；跳过封面图、音频与字幕，并限制输出尺寸与时长。 */
export function buildFfmpegVideoStillArgs(params: ExtractVideoStillParams): string[] {
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-nostdin',
    '-ss',
    String(params.timeSec),
    '-i',
    params.inputPath,
    '-map',
    '0:V:0',
    '-an',
    '-sn',
    '-dn',
    '-frames:v',
    '1',
    '-vf',
    VIDEO_STILL_SCALE_FILTER,
    '-c:v',
    'mjpeg',
    '-q:v',
    VIDEO_STILL_JPEG_QUALITY,
    '-update',
    '1',
    '-f',
    'image2',
    '-y',
    params.outputPath
  ];
}

function defaultFfmpegRunner(file: string, args: readonly string[], options?: FfmpegRunOptions): Promise<void> {
  return new Promise((resolve, reject) => {
    const execOptions =
      options?.timeoutMs !== undefined
        ? { windowsHide: true, timeout: options.timeoutMs, killSignal: 'SIGKILL' as const }
        : { windowsHide: true };
    execFile(file, args, execOptions, (error, _stdout, stderr) => {
      if (!error) {
        resolve();
        return;
      }
      const errWithStderr = error as NodeJS.ErrnoException & { stderr?: string };
      if (!errWithStderr.stderr && stderr) {
        errWithStderr.stderr = stderr;
      }
      reject(errWithStderr);
    });
  });
}

function defaultFfmpegOutputRunner(file: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, timeout: 5000 }, (error, stdout, stderr) => {
      if (!error) {
        resolve(stdout);
        return;
      }
      const errWithStderr = error as NodeJS.ErrnoException & { stderr?: string };
      if (!errWithStderr.stderr && stderr) {
        errWithStderr.stderr = stderr;
      }
      reject(errWithStderr);
    });
  });
}

/** 从 `ffmpeg -version` 输出的首行解析版本号。 */
export function parseFfmpegVersionOutput(stdout: string): string | null {
  const firstLine = stdout.split(/\r?\n/, 1)[0]?.trim() ?? '';
  if (!firstLine) {
    return null;
  }
  const match = firstLine.match(/ffmpeg version\s+([^\s]+)/i);
  return match?.[1] ?? firstLine;
}

/** 探测指定 ffmpeg 可执行文件是否可用并返回版本字符串；不可用返回 null。 */
export async function probeFfmpegVersion(
  executable = 'ffmpeg',
  runner: FfmpegOutputRunner = defaultFfmpegOutputRunner
): Promise<string | null> {
  try {
    const stdout = await runner(executable, ['-version']);
    return parseFfmpegVersionOutput(stdout);
  } catch {
    return null;
  }
}

function isMissingFfmpegError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const errno = error as NodeJS.ErrnoException;
  if (errno.code === 'ENOENT') {
    return true;
  }
  const message = typeof errno.message === 'string' ? errno.message : '';
  return message.includes('ENOENT');
}

function isFfmpegTimeoutError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const errno = error as NodeJS.ErrnoException & { killed?: boolean };
  return errno.code === 'ETIMEDOUT' || errno.killed === true;
}

function getFfmpegErrorDetail(error: unknown): string {
  const stderr =
    error && typeof error === 'object' && typeof (error as { stderr?: unknown }).stderr === 'string'
      ? (error as { stderr: string }).stderr.trim()
      : '';
  const message = error instanceof Error ? error.message : String(error);
  return stderr || message || '未知错误';
}

/** Slice an audio segment to MP3 using `executablePath` (defaulting to system `ffmpeg`). */
export async function runFfmpegAudioSlice(
  params: SliceAudioParams,
  runner: FfmpegRunner = defaultFfmpegRunner
): Promise<void> {
  const args = buildFfmpegSliceArgs(params);
  const executable = params.executablePath?.trim() || 'ffmpeg';
  try {
    await runner(executable, args);
  } catch (error) {
    if (isMissingFfmpegError(error)) {
      throw new Error(FFMPEG_MISSING_MESSAGE, {
        cause: error
      });
    }
    throw new Error(`音频切片失败: ${getFfmpegErrorDetail(error)}`, { cause: error });
  }
}

async function hasNonEmptyOutputFile(outputPath: string): Promise<boolean> {
  try {
    const output = await stat(outputPath);
    return output.isFile() && output.size > 0;
  } catch {
    return false;
  }
}

/** 在已确定的 `timeSec` 处提取单帧 JPEG，输出文件缺失或为空时返回可行动错误。 */
export async function runFfmpegVideoStill(
  params: ExtractVideoStillParams,
  runner: FfmpegRunner = defaultFfmpegRunner
): Promise<void> {
  if (!Number.isFinite(params.timeSec) || params.timeSec < 0) {
    throw new Error(`视频截图失败: 取帧时间无效（${String(params.timeSec)}）`);
  }

  const args = buildFfmpegVideoStillArgs(params);
  const executable = params.executablePath?.trim() || 'ffmpeg';

  try {
    await rm(params.outputPath, { force: true });
  } catch (error) {
    throw new Error(`视频截图失败: 无法准备截图输出（${getFfmpegErrorDetail(error)}）`, { cause: error });
  }

  try {
    await runner(executable, args, { timeoutMs: VIDEO_STILL_TIMEOUT_MS });
  } catch (error) {
    if (isFfmpegTimeoutError(error)) {
      throw new Error(VIDEO_STILL_TIMEOUT_MESSAGE, { cause: error });
    }
    if (isMissingFfmpegError(error)) {
      throw new Error(FFMPEG_MISSING_MESSAGE, { cause: error });
    }
    throw new Error(`视频截图失败: ${getFfmpegErrorDetail(error)}`, { cause: error });
  }

  if (!(await hasNonEmptyOutputFile(params.outputPath))) {
    throw new Error(VIDEO_STILL_NO_OUTPUT_MESSAGE);
  }
}
