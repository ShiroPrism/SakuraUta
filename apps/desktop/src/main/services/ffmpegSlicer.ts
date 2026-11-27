import { execFile } from 'node:child_process';

export interface SliceAudioParams {
  inputPath: string;
  outputPath: string;
  startSec: number;
  durationSec: number;
  volumeGain?: number;
}

export type FfmpegRunner = (file: string, args: readonly string[]) => Promise<void>;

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

/** Slice an audio segment to MP3 using system `ffmpeg`. */
export async function runFfmpegAudioSlice(
  params: SliceAudioParams,
  runner: FfmpegRunner = defaultFfmpegRunner
): Promise<void> {
  const args = buildFfmpegSliceArgs(params);
  try {
    await runner('ffmpeg', args);
  } catch (error) {
    if (isMissingFfmpegError(error)) {
      throw new Error('ffmpeg 未找到，请先安装 ffmpeg 并确保其已添加到系统 PATH', { cause: error });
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
