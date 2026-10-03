import fs from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { AUDIO_EXTENSIONS } from './naming.js';
import { ImportError } from './types.js';

/**
 * 下载器（design.md §6）：fetch → `<final>.part` → rename。
 *
 * - 先写 `.part`（scanner 与 watcher 都忽略），全部落盘后 rename 成正式名，避免被扫描到半成品；
 * - 不覆盖已存在的正式文件；
 * - 取消（AbortSignal）时删除 `.part`；
 * - 批量下载并发上限默认 2。
 */

export const DEFAULT_DOWNLOAD_CONCURRENCY = 2;

export interface DownloadTask {
  url: string;
  targetPath: string;
}

export interface DownloadOptions {
  fetch?: typeof fetch;
  signal?: AbortSignal;
}

export interface DownloadBatchOptions extends DownloadOptions {
  concurrency?: number;
  onFileDone?: (task: DownloadTask) => void;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.stat(target);
    return true;
  } catch {
    return false;
  }
}

/** 直链扩展名：命中白名单则取用，否则回落 `.mp3`（与 scanner 的 `AUDIO_EXTENSIONS` 对齐）。 */
export function resolveAudioExtension(url: string, fallback = '.mp3'): string {
  try {
    const ext = path.extname(new URL(url).pathname).toLowerCase();
    if (AUDIO_EXTENSIONS.includes(ext)) return ext;
  } catch {
    // 非法 URL → 回落
  }
  return fallback;
}

/** 并发受限的 map（保持输入顺序的返回值；runner 另按完成序自行记录）。 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const size = Math.max(1, Math.min(limit, items.length));

  const runners = Array.from({ length: size }, async () => {
    while (true) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  });

  await Promise.all(runners);
  return results;
}

/** 下载单个文件到目标路径（已存在则直接返回，不覆盖）。 */
export async function downloadFile(task: DownloadTask, options: DownloadOptions = {}): Promise<void> {
  const fetchImpl = options.fetch ?? fetch;
  const signal = options.signal;

  if (signal?.aborted) {
    throw new ImportError('cancelled', '导入已取消');
  }
  if (await pathExists(task.targetPath)) {
    return;
  }

  const partPath = `${task.targetPath}.part`;
  await fs.mkdir(path.dirname(task.targetPath), { recursive: true });

  let handle: FileHandle | undefined;
  try {
    const response = await fetchImpl(task.url, { signal });
    if (!response.ok) {
      throw new ImportError('network', `下载失败：HTTP ${response.status}`);
    }

    handle = await fs.open(partPath, 'w');
    const body = response.body as unknown as AsyncIterable<Uint8Array> | null;
    if (body && typeof (body as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator] === 'function') {
      for await (const chunk of body) {
        await handle.write(chunk);
      }
    } else {
      await handle.write(Buffer.from(await response.arrayBuffer()));
    }
    await handle.close();
    handle = undefined;

    await fs.rename(partPath, task.targetPath);
  } catch (error) {
    if (handle) {
      try {
        await handle.close();
      } catch {
        // 忽略关闭异常，优先保证 .part 被清理
      }
    }
    await fs.rm(partPath, { force: true });

    if (error instanceof ImportError) throw error;
    if (isAbortError(error) || signal?.aborted) {
      throw new ImportError('cancelled', '下载已取消');
    }
    throw new ImportError('network', `下载失败：${messageOf(error)}`);
  }
}

/** 批量下载（并发上限默认 2）。 */
export async function downloadFiles(tasks: DownloadTask[], options: DownloadBatchOptions = {}): Promise<void> {
  const concurrency = options.concurrency ?? DEFAULT_DOWNLOAD_CONCURRENCY;
  await mapWithConcurrency(tasks, concurrency, async (task) => {
    await downloadFile(task, options);
    options.onFileDone?.(task);
  });
}
