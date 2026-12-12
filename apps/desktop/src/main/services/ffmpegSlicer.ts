import { execFile } from 'node:child_process';

export interface SliceAudioParams {
  inputPath: string;
  outputPath: string;
  startSec: number;
  durationSec: number;
  volumeGain?: number;
  /** 可选自定义 ffmpeg 可执行文件路径；缺省走系统 PATH 中的 `ffmpeg`。 */
  executablePath?: string;
}

export type FfmpegRunner = (file: string, args: readonly string[]) => Promise<void>;
export type FfmpegOutputRunner = (file: string, args: readonly string[]) => Promise<string>;

/** Build CLI arguments matching the legacy fluent-ffmpeg invocation order. */
export function buildFfmpegSliceArgs(params: SliceAudioParams): string[] {
  const args: string[] = [
    '-ss',
    String(params.startSec),
    '-i',
    params.inputPath,
    '-y',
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

function defaultFfmpegRunner(file: string, args: readonly string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true }, (error, _stdout, stderr) => {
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
  return message.includes('ENOENT') || message.includes('spawn') || message.toLowerCase().includes('ffmpeg');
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
      throw new Error('ffmpeg 未找到，请先安装 ffmpeg 并确保其已添加到系统 PATH（或在「设置 → Anki」中一键下载）', {
        cause: error
      });
    }
    const stderr =
      error && typeof error === 'object' && typeof (error as { stderr?: unknown }).stderr === 'string'
        ? (error as { stderr: string }).stderr.trim()
        : '';
    const message = error instanceof Error ? error.message : String(error);
    const detail = stderr || message || '未知错误';
    throw new Error(`音频切片失败: ${detail}`, { cause: error });
  }
}
