/**
 * 合成音频磁盘缓存。
 *
 * 文件名 = `sha256(engineKey|voiceId|speed|text).<extension>`
 * 引擎/声线/语速/文本任一变化天然失键，所以不需要 LRU；
 * `clear()` 供设置页「清空合成缓存」按钮。
 *
 * ⚠️ engine 维度口径 = `voicevox:<引擎版本>`（不是角色 UUID）：引擎/core 版本
 * 变化会改变合成结果，必须让缓存失效；两端（CLI 与桌面端）必须经
 * `voicevoxCacheKey()` 构键，不得各拼各的。
 */

import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const DEFAULT_CACHE_DIR = path.join('data', 'tts-cache');

export type TtsCacheExtension = 'wav' | 'mp3';

export interface TtsCacheKey {
  /** engine 维度，自由字符串；VOICEVOX 的规范值由 `voicevoxCacheKey()` 产出。 */
  engineKey: string;
  /** 声音 id（VOICEVOX = style id）。 */
  voiceId: string;
  speed: number;
  text: string;
  extension: TtsCacheExtension;
}

/**
 * VOICEVOX 缓存键构造 —— CLI 与桌面端共用的唯一口径。
 *
 * engine 维度 = `voicevox:<引擎版本>`：引擎/core 版本变化会改变合成结果，
 * 必须让缓存失效；版本号来自已有的 `GET /version` 探测，不新增网络往返。
 */
export function voicevoxCacheKey(options: {
  engineVersion: string;
  voiceId: string;
  speed: number;
  text: string;
}): TtsCacheKey {
  return {
    engineKey: `voicevox:${options.engineVersion}`,
    voiceId: options.voiceId,
    speed: options.speed,
    text: options.text,
    extension: 'wav'
  };
}

/**
 * edge-tts 缓存键：`edge:v1` 是协议/声音集合的版本位；端点行为变化时 bump。
 * 输出始终是 MP3。
 */
export function edgeCacheKey(options: { voiceId: string; speed: number; text: string }): TtsCacheKey {
  return {
    engineKey: 'edge:v1',
    voiceId: options.voiceId,
    speed: options.speed,
    text: options.text,
    extension: 'mp3'
  };
}

export class TtsCache {
  readonly dir: string;

  constructor(options: { dir?: string } = {}) {
    this.dir = options.dir ?? DEFAULT_CACHE_DIR;
  }

  /** 缓存文件名（不含目录）。 */
  fileName(key: TtsCacheKey): string {
    const hash = createHash('sha256').update(`${key.engineKey}|${key.voiceId}|${key.speed}|${key.text}`).digest('hex');
    return `${hash}.${key.extension}`;
  }

  filePath(key: TtsCacheKey): string {
    return path.join(this.dir, this.fileName(key));
  }

  /** 命中返回音频字节，未命中返回 null。 */
  async get(key: TtsCacheKey): Promise<Buffer | null> {
    try {
      return await readFile(this.filePath(key));
    } catch {
      return null;
    }
  }

  /** 落盘（先写 .part 再原子改名，避免半成品被当成命中）。返回文件路径。 */
  async set(key: TtsCacheKey, data: Buffer): Promise<string> {
    await mkdir(this.dir, { recursive: true });
    const dest = this.filePath(key);
    const partial = `${dest}.part`;
    await writeFile(partial, data);
    await rename(partial, dest);
    return dest;
  }

  /** 清空缓存目录里的音频与半成品，返回删除数量。 */
  async clear(): Promise<number> {
    let entries: string[];
    try {
      entries = await readdir(this.dir);
    } catch {
      return 0;
    }
    let removed = 0;
    for (const entry of entries) {
      if (/\.(wav|mp3)(\.part)?$/.test(entry)) {
        await rm(path.join(this.dir, entry), { force: true });
        removed += 1;
      }
    }
    return removed;
  }
}
