/**
 * Anki 音频切片所需的 `ffmpeg` 资产管理与按需下载服务。
 *
 * 探测顺序：系统 `PATH` 中的 `ffmpeg` → 应用数据目录 `data/bin/ffmpeg[.exe]`。
 * 只要任一可用，切片时就直接传入对应可执行路径，无需用户手动配置环境变量。
 *
 * 注意：`no-child-process` 架构门禁只放行 `ffmpegSlicer.ts`，本模块通过
 * `probeFfmpegVersion` 探测可执行文件，不直接引入 `node:child_process`。
 */

import { createWriteStream, existsSync } from 'node:fs';
import { chmod, mkdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';

import type { FfmpegRemoveResponse, FfmpegSource, FfmpegStatus } from '@shared/types/anki.js';
import { probeFfmpegVersion } from './ffmpegSlicer.js';
import { findWorkspaceRoot } from './workspaceConfig.js';

export const FFMPEG_RELEASE_TAG = 'b6.1.1';

const FFMPEG_ASSETS: Readonly<Record<string, string>> = {
  'win32-x64': `https://github.com/eugeneware/ffmpeg-static/releases/download/${FFMPEG_RELEASE_TAG}/ffmpeg-win32-x64.gz`,
  'win32-ia32': `https://github.com/eugeneware/ffmpeg-static/releases/download/${FFMPEG_RELEASE_TAG}/ffmpeg-win32-ia32.gz`,
  'darwin-arm64': `https://github.com/eugeneware/ffmpeg-static/releases/download/${FFMPEG_RELEASE_TAG}/ffmpeg-darwin-arm64.gz`,
  'darwin-x64': `https://github.com/eugeneware/ffmpeg-static/releases/download/${FFMPEG_RELEASE_TAG}/ffmpeg-darwin-x64.gz`,
  'linux-x64': `https://github.com/eugeneware/ffmpeg-static/releases/download/${FFMPEG_RELEASE_TAG}/ffmpeg-linux-x64.gz`,
  'linux-arm64': `https://github.com/eugeneware/ffmpeg-static/releases/download/${FFMPEG_RELEASE_TAG}/ffmpeg-linux-arm64.gz`
};

interface FfmpegDownloadState {
  running: boolean;
  percent: number | null;
  receivedBytes: number;
  totalBytes: number;
  error: string | null;
}

const downloadState: FfmpegDownloadState = {
  running: false,
  percent: null,
  receivedBytes: 0,
  totalBytes: 0,
  error: null
};

export interface FfmpegAssetOptions {
  workspaceRoot?: string;
  probeVersion?: (executable: string) => Promise<string | null>;
  platform?: NodeJS.Platform;
  arch?: string;
}

export interface FfmpegDownloadOptions extends FfmpegAssetOptions {
  fetchImpl?: typeof fetch;
}

export function getFfmpegDownloadUrl(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch
): string | null {
  return FFMPEG_ASSETS[`${platform}-${arch}`] ?? null;
}

export function getManagedFfmpegFilename(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
}

export async function getManagedFfmpegPath(
  workspaceRoot?: string,
  platform: NodeJS.Platform = process.platform
): Promise<string> {
  const root = workspaceRoot ?? (await findWorkspaceRoot(process.cwd()));
  return path.resolve(root, 'data', 'bin', getManagedFfmpegFilename(platform));
}

export function isFfmpegDownloading(): boolean {
  return downloadState.running;
}

export function _resetFfmpegDownloadStateForTest(): void {
  downloadState.running = false;
  downloadState.percent = null;
  downloadState.receivedBytes = 0;
  downloadState.totalBytes = 0;
  downloadState.error = null;
}

/** 桌面端优先走 Electron `net.fetch`（自动继承系统代理），纯 Node 单测回退全局 `fetch`。 */
function resolveDesktopFetch(): typeof fetch {
  if (!process.versions.electron) {
    return fetch;
  }
  return async (input, init) => {
    try {
      const { app, net } = await import('electron');
      if (!app.isReady()) {
        await app.whenReady();
      }
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const response = await net.fetch(url, init as Parameters<typeof net.fetch>[1]);
      return response as unknown as Response;
    } catch {
      return fetch(input, init);
    }
  };
}

/**
 * 解析切片使用的 ffmpeg 可执行路径：
 * 1. 系统 `PATH` 中的 `ffmpeg` 可执行时优先返回 `'ffmpeg'`；
 * 2. 否则若应用目录 `data/bin/ffmpeg[.exe]` 存在，返回其绝对路径；
 * 3. 均不存在时回退 `'ffmpeg'`，由 `runFfmpegAudioSlice` 给出明确提示。
 */
export async function resolveFfmpegExecutable(options?: FfmpegAssetOptions): Promise<string> {
  const probe = options?.probeVersion ?? probeFfmpegVersion;
  const systemVersion = await probe('ffmpeg');
  if (systemVersion !== null) {
    return 'ffmpeg';
  }
  const managedPath = await getManagedFfmpegPath(options?.workspaceRoot, options?.platform);
  if (existsSync(managedPath)) {
    return managedPath;
  }
  return 'ffmpeg';
}

export async function getFfmpegStatus(options?: FfmpegAssetOptions): Promise<FfmpegStatus> {
  const probe = options?.probeVersion ?? probeFfmpegVersion;
  const platform = options?.platform ?? process.platform;
  const arch = options?.arch ?? process.arch;
  const managedPath = await getManagedFfmpegPath(options?.workspaceRoot, platform);
  const managedInstalled = existsSync(managedPath);

  const systemVersion = await probe('ffmpeg');
  let source: FfmpegSource = 'missing';
  let version: string | null = null;

  if (systemVersion !== null) {
    source = 'system';
    version = systemVersion;
  } else if (managedInstalled) {
    const managedVersion = await probe(managedPath);
    if (managedVersion !== null) {
      source = 'managed';
      version = managedVersion;
    }
  }

  return {
    source,
    available: source !== 'missing',
    version,
    managedInstalled,
    managedPath,
    downloadSupported: getFfmpegDownloadUrl(platform, arch) !== null,
    downloading: downloadState.running,
    progressPercent: downloadState.percent,
    receivedBytes: downloadState.receivedBytes,
    totalBytes: downloadState.totalBytes,
    error: downloadState.error
  };
}

export async function downloadManagedFfmpeg(options?: FfmpegDownloadOptions): Promise<void> {
  const platform = options?.platform ?? process.platform;
  const arch = options?.arch ?? process.arch;
  const downloadUrl = getFfmpegDownloadUrl(platform, arch);
  if (!downloadUrl) {
    const unsupportedMsg = `当前平台（${platform}-${arch}）暂不支持自动下载 ffmpeg`;
    downloadState.error = unsupportedMsg;
    throw new Error(unsupportedMsg);
  }

  const probe = options?.probeVersion ?? probeFfmpegVersion;
  const fetchImpl = options?.fetchImpl ?? resolveDesktopFetch();
  const managedPath = await getManagedFfmpegPath(options?.workspaceRoot, platform);
  const binDir = path.dirname(managedPath);
  const tmpPath = path.join(binDir, `.ffmpeg.download.${Date.now()}.tmp`);

  downloadState.running = true;
  downloadState.percent = 0;
  downloadState.receivedBytes = 0;
  downloadState.totalBytes = 0;
  downloadState.error = null;

  try {
    await mkdir(binDir, { recursive: true });

    const response = await fetchImpl(downloadUrl);
    if (!response.ok || !response.body) {
      throw new Error(`下载 ffmpeg 失败：HTTP ${response.status}`);
    }

    const rawLength = response.headers.get('content-length');
    const parsedLength = rawLength ? Number.parseInt(rawLength, 10) : 0;
    const totalBytes = Number.isFinite(parsedLength) && parsedLength > 0 ? parsedLength : 0;
    downloadState.totalBytes = totalBytes;
    downloadState.percent = totalBytes > 0 ? 0 : null;

    let receivedBytes = 0;
    const progressTransform = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        receivedBytes += chunk.length;
        downloadState.receivedBytes = receivedBytes;
        downloadState.percent = totalBytes > 0 ? Math.min(100, Math.round((receivedBytes / totalBytes) * 100)) : null;
        callback(null, chunk);
      }
    });

    await pipeline(
      Readable.fromWeb(response.body as never),
      progressTransform,
      createGunzip(),
      createWriteStream(tmpPath)
    );

    if (platform !== 'win32') {
      await chmod(tmpPath, 0o755);
    }

    const version = await probe(tmpPath);
    if (!version) {
      throw new Error('下载的 ffmpeg 无法正常运行，请重试');
    }

    if (platform === 'win32' && existsSync(managedPath)) {
      await rm(managedPath, { force: true });
    }
    await rename(tmpPath, managedPath);
  } catch (error) {
    await rm(tmpPath, { force: true }).catch(() => {});
    const message = error instanceof Error ? error.message : String(error);
    downloadState.error = message;
    throw error;
  } finally {
    downloadState.running = false;
  }
}

export function startFfmpegDownload(
  options?: FfmpegDownloadOptions
): { started: true } | { started: false; reason: 'already_downloading' | 'unsupported_platform' } {
  if (downloadState.running) {
    return { started: false, reason: 'already_downloading' };
  }
  const platform = options?.platform ?? process.platform;
  const arch = options?.arch ?? process.arch;
  if (!getFfmpegDownloadUrl(platform, arch)) {
    return { started: false, reason: 'unsupported_platform' };
  }
  void downloadManagedFfmpeg(options).catch((error) => {
    console.error('[ffmpegAssets] download failed:', error instanceof Error ? error.message : error);
  });
  return { started: true };
}

export async function removeManagedFfmpeg(options?: FfmpegAssetOptions): Promise<FfmpegRemoveResponse> {
  if (downloadState.running) {
    throw new Error('正在下载 ffmpeg，请稍后再删除');
  }
  const platform = options?.platform ?? process.platform;
  const managedPath = await getManagedFfmpegPath(options?.workspaceRoot, platform);
  await rm(managedPath, { force: true });
  downloadState.error = null;
  return { removed: true };
}
