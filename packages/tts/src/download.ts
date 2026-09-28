/**
 * 通用流式下载工具（sha256 边下边算 + 进度回报 + 磁盘空间探测）。
 *
 * 结构与 `packages/jp-nlp/src/dict-install.ts` 的下载段同构，但刻意**不 import 它**：
 * jp-nlp 的解压/缓存目录是词典专用资产，为复用制造包间耦合得不偿失（任务硬约束）。
 * 差别：这里的 fetch 可注入（单测不打真网络），且不绑定词典 catalog。
 */

import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { statfs } from 'node:fs/promises';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import type { FetchLike } from './types.js';

/** 目标盘可用字节数（取不到时返回 null，调用方跳过空间校验）。 */
export async function availableBytes(targetPath: string): Promise<number | null> {
  try {
    const info = await statfs(targetPath);
    return Number(info.bavail) * Number(info.bsize);
  } catch {
    return null;
  }
}

/** 流式计算文件 sha256（VVM 单文件 60–130MB，不整读进内存）。 */
export async function sha256File(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  // 直接 for-await 读流：之前用 `pipeline(readStream, async function* …)`，
  // 末段是生成器而非 sink，产出的 chunk 无人消费 → 背压把管道永远挂起
  // （实机盘点 model/ 时整体卡死，以 unsettled await 收场）。
  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk as Buffer);
  }
  return hash.digest('hex');
}

export interface DownloadToFileOptions {
  url: string;
  destPath: string;
  fetch?: FetchLike;
  /** 每个分片回调（receivedBytes, totalBytes）；totalBytes 未知时为 0。 */
  onChunk?: (receivedBytes: number, totalBytes: number) => void;
}

/**
 * 流式下载并**同时**计算 sha256 与回报进度。
 * 用 `Readable.fromWeb` + `Transform` + `pipeline` 透传背压，避免大文件顶爆内存。
 */
export async function downloadToFile(options: DownloadToFileOptions): Promise<{ sha256: string; totalBytes: number }> {
  const fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
  const response = await fetchImpl(options.url, {
    headers: { 'User-Agent': 'okashi-tts' },
    redirect: 'follow'
  });
  if (!response.ok || !response.body) {
    throw new Error(`下载失败：HTTP ${response.status} ${response.statusText}（${options.url}）`);
  }

  const totalBytes = Number.parseInt(response.headers.get('content-length') ?? '', 10) || 0;
  const hash = createHash('sha256');
  let receivedBytes = 0;

  const meter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      hash.update(chunk);
      receivedBytes += chunk.length;
      options.onChunk?.(receivedBytes, totalBytes);
      callback(null, chunk);
    }
  });

  await pipeline(
    Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]),
    meter,
    createWriteStream(options.destPath)
  );

  return { sha256: hash.digest('hex'), totalBytes };
}
