/**
 * 合成音频磁盘缓存。
 *
 * 文件名 = `sha256(engineKey|speakerId|speed|text).wav` —— 引擎/声线/语速/文本
 * 任一变化天然失键，所以不需要 LRU（单词级 WAV ~40KB，量级可控，design 决策 4）；
 * `clear()` 供设置页「清空合成缓存」按钮。
 *
 * ⚠️ engine 维度口径 = `voicevox:<引擎版本>`（不是角色 UUID）：引擎/core 版本
 * 变化会改变合成结果，必须让缓存失效；两端（CLI 与桌面端）必须经
 * `voicevoxCacheKey()` 构键，不得各拼各的（历史上曾因此分叉，ADR-0037 决策 6）。
 */

import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const DEFAULT_CACHE_DIR = path.join('data', 'tts-cache');

export interface TtsCacheKey {
  /** engine 维度，自由字符串；VOICEVOX 的规范值由 `voicevoxCacheKey()` 产出。 */
  engineKey: string;
  speakerId: number | string;
  speed: number;
  text: string;
}

/**
 * VOICEVOX 缓存键构造 —— CLI 与桌面端共用的唯一口径（ADR-0037 决策 6）。
 *
 * engine 维度 = `voicevox:<引擎版本>`：
 * - 引擎/core 版本变化会改变合成结果，必须让缓存失效 —— 角色 UUID 抓不到
 *   这一点（引擎升级后旧缓存会继续命中，播放的是旧引擎的合成）；
 * - 版本号来自两端已有的 `GET /version` 探测数据，不需要额外网络往返；
 * - 两端共用同一函数 ⇒ 同一段文本在 CLI 与桌面端命中同一份缓存文件。
 */
export function voicevoxCacheKey(options: {
  engineVersion: string;
  speakerId: number | string;
  speed: number;
  text: string;
}): TtsCacheKey {
  return {
    engineKey: `voicevox:${options.engineVersion}`,
    speakerId: options.speakerId,
    speed: options.speed,
    text: options.text
  };
}

export class TtsCache {
  readonly dir: string;

  constructor(options: { dir?: string } = {}) {
    this.dir = options.dir ?? DEFAULT_CACHE_DIR;
  }

  /** 缓存文件名（不含目录）。 */
  fileName(key: TtsCacheKey): string {
    const hash = createHash('sha256')
      .update(`${key.engineKey}|${key.speakerId}|${key.speed}|${key.text}`)
      .digest('hex');
    return `${hash}.wav`;
  }

  filePath(key: TtsCacheKey): string {
    return path.join(this.dir, this.fileName(key));
  }

  /** 命中返回 WAV 字节，未命中返回 null。 */
  async get(key: TtsCacheKey): Promise<Buffer | null> {
    try {
      return await readFile(this.filePath(key));
    } catch {
      return null;
    }
  }

  /** 落盘（先写 .part 再原子改名，避免半成品被当成命中）。返回文件路径。 */
  async set(key: TtsCacheKey, wav: Buffer): Promise<string> {
    await mkdir(this.dir, { recursive: true });
    const dest = this.filePath(key);
    const partial = `${dest}.part`;
    await writeFile(partial, wav);
    await rename(partial, dest);
    return dest;
  }

  /** 清空缓存目录里的 .wav，返回删除数量。 */
  async clear(): Promise<number> {
    let entries: string[];
    try {
      entries = await readdir(this.dir);
    } catch {
      return 0;
    }
    let removed = 0;
    for (const entry of entries) {
      if (entry.endsWith('.wav') || entry.endsWith('.wav.part')) {
        await rm(path.join(this.dir, entry), { force: true });
        removed += 1;
      }
    }
    return removed;
  }
}
