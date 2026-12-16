/**
 * 远程音频缓存与封面缓存（ADR-0042 决策 6）——**播放体验设施，不是曲库**。
 *
 * 纪律：
 * - 目录在 `data/cache/` 下（`<库目录>/cache/remote-audio` 与 `.../covers`）：不在扫描根内；
 *   且缓存文件没有 `.lrc`，即使被扫描根覆盖也不满足入库配对（双保险）；
 * - 音频缓存 = **独立后台抓取**（`.part` → rename 原子完成），不阻塞播放、不做播放 tee；
 * - 稳定 key（`sha1` 派生）、in-flight 去重、并发上限 2、启动清孤儿（`.part`/无主文件/失效行）、
 *   内容校验（Content-Type 白名单 / 首字节 / 大小上限）、2 GB 上限 + 按最后访问 LRU 淘汰、
 *   **pin 保护正在播放的资源**；
 * - 失败只记日志：缓存是增强，不得影响播放主链路（用户可见的失败一律来自播放解析/上游）。
 */

import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, statSync, utimesSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';

/** 音频缓存总上限（常量、不进设置页，ADR-0042 决策 6）。 */
export const REMOTE_AUDIO_CACHE_LIMIT_BYTES = 2 * 1024 ** 3;
/** 单文件上限：超过直接放弃缓存（防异常大响应撑爆目录）。 */
const MAX_SINGLE_AUDIO_BYTES = 80 * 1024 * 1024;
const MAX_SINGLE_COVER_BYTES = 20 * 1024 * 1024;
/** 抓取并发上限（与 SPlayer-Next 同量级）。 */
const MAX_CONCURRENCY = 2;

export type RemoteCacheState = 'none' | 'caching' | 'cached';

interface CacheMeta {
  key: string;
  /** 音频缓存才有（孤儿清理的判据）。 */
  songId?: string;
  contentType: string;
  size: number;
  createdAt: number;
}

interface DownloadOptions {
  acceptContentType: RegExp;
  maxBytes: number;
  fetchFn?: typeof fetch;
}

export interface CustomAudioCachePayload {
  contentType: string;
  writeToPart: (partPath: string, maxBytes: number) => Promise<number>;
}

const inflightAudio = new Map<string, Promise<void>>();
const pinnedSongIds = new Set<string>();

let activeDownloads = 0;
const waiters: Array<() => void> = [];

async function acquireSlot(): Promise<void> {
  if (activeDownloads < MAX_CONCURRENCY) {
    activeDownloads += 1;
    return;
  }
  await new Promise<void>((resolve) => waiters.push(resolve));
}

function releaseSlot(): void {
  activeDownloads -= 1;
  const next = waiters.shift();
  if (next) {
    activeDownloads += 1;
    next();
  }
}

function cacheDir(dbPath: string, kind: 'remote-audio' | 'covers'): string {
  return path.join(path.dirname(dbPath), 'cache', kind);
}

function audioKey(songId: string): string {
  return createHash('sha1').update(`audio:${songId}`).digest('hex').slice(0, 16);
}

function coverKey(ref: string): string {
  return createHash('sha1').update(`cover:${ref}`).digest('hex').slice(0, 16);
}

function readMeta(metaPath: string): CacheMeta | null {
  try {
    const parsed = JSON.parse(readFileSync(metaPath, 'utf8')) as CacheMeta;
    return parsed && typeof parsed.key === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

function audioPaths(dbPath: string, songId: string): { file: string; metaPath: string } {
  const dir = cacheDir(dbPath, 'remote-audio');
  const key = audioKey(songId);
  return { file: path.join(dir, `${key}.bin`), metaPath: path.join(dir, `${key}.meta.json`) };
}

/** 已完成的音频缓存（含内容类型）；未命中返回 null。`touch` 控制是否刷新 LRU 时间。 */
export function getCachedAudio(
  dbPath: string,
  songId: string,
  options: { touch?: boolean } = {}
): { file: string; contentType: string } | null {
  const { file, metaPath } = audioPaths(dbPath, songId);
  const meta = readMeta(metaPath);
  if (!meta || !existsSync(file)) {
    return null;
  }
  if (options.touch !== false) {
    try {
      utimesSync(file, new Date(), new Date());
    } catch {
      // touch 失败不影响命中
    }
  }
  return { file, contentType: meta.contentType || 'application/octet-stream' };
}

/** 缓存状态（歌单详情列）：cached = 已有完整文件；caching = 抓取中；none = 未缓存。 */
export function getCacheState(dbPath: string, songId: string): RemoteCacheState {
  // 状态检查**不 touch**：否则每次列详情都会把全部行的"最后使用"刷成现在，LRU 失效。
  if (getCachedAudio(dbPath, songId, { touch: false })) {
    return 'cached';
  }
  return inflightAudio.has(songId) ? 'caching' : 'none';
}

export function getCacheStates(dbPath: string, songIds: string[]): Map<string, RemoteCacheState> {
  const result = new Map<string, RemoteCacheState>();
  for (const songId of songIds) {
    result.set(songId, getCacheState(dbPath, songId));
  }
  return result;
}

/** pin / unpin：正在播放（从缓存文件流式）的曲目在 LRU 淘汰中受保护。 */
export function pinSong(songId: string): void {
  pinnedSongIds.add(songId);
}

export function unpinSong(songId: string): void {
  pinnedSongIds.delete(songId);
}

async function downloadToFile(
  url: string,
  file: string,
  metaPath: string,
  metaBase: CacheMeta,
  options: DownloadOptions
): Promise<void> {
  const fetchImpl = options.fetchFn ?? fetch;
  const response = await fetchImpl(url, { redirect: 'follow' });
  if (!response.ok || !response.body) {
    throw new Error(`HTTP ${response.status}`);
  }
  const contentType = response.headers.get('content-type') ?? '';
  if (!options.acceptContentType.test(contentType)) {
    throw new Error(`内容类型不在白名单（${contentType || 'unknown'}）`);
  }
  const declaredLength = Number(response.headers.get('content-length') ?? '0');
  if (declaredLength > options.maxBytes) {
    throw new Error(`超出单文件上限（${declaredLength} bytes）`);
  }

  const partPath = `${file}.part`;
  await fs.mkdir(path.dirname(file), { recursive: true });
  const handle = await fs.open(partPath, 'w');
  let size = 0;
  let firstByteChecked = false;
  try {
    for await (const chunk of Readable.fromWeb(response.body as unknown as NodeWebReadableStream<Uint8Array>)) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (!firstByteChecked && buffer.length > 0) {
        const first = String.fromCharCode(buffer[0]);
        if (first === '<' || first === '{' || first === '[') {
          throw new Error('首字节校验失败（疑似错误页/JSON 错误体）');
        }
        firstByteChecked = true;
      }
      size += buffer.length;
      if (size > options.maxBytes) {
        throw new Error(`超出单文件上限（>${options.maxBytes} bytes）`);
      }
      await handle.write(buffer);
    }
    if (size === 0) {
      throw new Error('空响应');
    }
    await handle.close();
    // 原子完成：写完 → rename → 落 meta（meta 最后写，读到 meta 即视为完整）。
    await fs.rename(partPath, file);
    const meta: CacheMeta = { ...metaBase, contentType, size, createdAt: Date.now() };
    await fs.writeFile(metaPath, JSON.stringify(meta), 'utf8');
  } catch (error) {
    await handle.close().catch(() => undefined);
    await fs.rm(partPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * 确保某曲目的音频已缓存（in-flight 去重；失败只记日志——缓存是增强，不影响播放）。
 * 播放开始时调用（fire-and-forget）。
 */
export function ensureCachedAudio(dbPath: string, songId: string, resolveUrl: () => Promise<string>): Promise<void> {
  if (getCachedAudio(dbPath, songId)) {
    return Promise.resolve();
  }
  const existing = inflightAudio.get(songId);
  if (existing) {
    return existing;
  }

  const task = (async () => {
    await acquireSlot();
    try {
      const url = await resolveUrl();
      const { file, metaPath } = audioPaths(dbPath, songId);
      await downloadToFile(
        url,
        file,
        metaPath,
        { key: audioKey(songId), songId, contentType: '', size: 0, createdAt: Date.now() },
        { acceptContentType: /^audio\//, maxBytes: MAX_SINGLE_AUDIO_BYTES }
      );
      await evictIfNeeded(dbPath);
    } finally {
      releaseSlot();
      inflightAudio.delete(songId);
    }
  })();

  inflightAudio.set(songId, task);
  task.catch((error) => {
    console.error(`[remote-cache] ${songId} 缓存失败：${error instanceof Error ? error.message : String(error)}`);
  });
  return task.catch(() => undefined);
}

/**
 * 使用自定义抓取器将远程音频写入播放缓存（供 YouTube 分段/SABR 复用同一 2 GB LRU 管线，ADR-0077）。
 */
export function ensureCachedAudioWithFetcher(
  dbPath: string,
  cacheKey: string,
  resolvePayload: () => Promise<CustomAudioCachePayload>
): Promise<void> {
  if (getCachedAudio(dbPath, cacheKey)) {
    return Promise.resolve();
  }
  const existing = inflightAudio.get(cacheKey);
  if (existing) {
    return existing;
  }

  const task = (async () => {
    await acquireSlot();
    try {
      if (getCachedAudio(dbPath, cacheKey)) {
        return;
      }
      const { file, metaPath } = audioPaths(dbPath, cacheKey);
      const partPath = `${file}.part`;
      await fs.mkdir(path.dirname(file), { recursive: true });
      try {
        const payload = await resolvePayload();
        const contentType = payload.contentType || 'application/octet-stream';
        if (!/^audio\//.test(contentType)) {
          throw new Error(`内容类型不在白名单（${contentType}）`);
        }
        const size = await payload.writeToPart(partPath, MAX_SINGLE_AUDIO_BYTES);
        if (size <= 0) {
          throw new Error('空响应');
        }
        if (size > MAX_SINGLE_AUDIO_BYTES) {
          throw new Error(`超出单文件上限（>${MAX_SINGLE_AUDIO_BYTES} bytes）`);
        }
        // 首字节防 HTML/JSON 错误页校验
        const probeHandle = await fs.open(partPath, 'r');
        try {
          const probe = Buffer.allocUnsafe(1);
          const { bytesRead } = await probeHandle.read(probe, 0, 1, 0);
          if (bytesRead > 0) {
            const first = String.fromCharCode(probe[0]);
            if (first === '<' || first === '{' || first === '[') {
              throw new Error('首字节校验失败（疑似错误页/JSON 错误体）');
            }
          }
        } finally {
          await probeHandle.close().catch(() => undefined);
        }
        await fs.rename(partPath, file);
        const meta: CacheMeta = {
          key: audioKey(cacheKey),
          songId: cacheKey,
          contentType,
          size,
          createdAt: Date.now()
        };
        await fs.writeFile(metaPath, JSON.stringify(meta), 'utf8');
        await evictIfNeeded(dbPath);
      } catch (error) {
        await fs.rm(partPath, { force: true }).catch(() => undefined);
        throw error;
      }
    } finally {
      releaseSlot();
      inflightAudio.delete(cacheKey);
    }
  })();

  inflightAudio.set(cacheKey, task);
  task.catch((error) => {
    console.error(`[remote-cache] ${cacheKey} 缓存失败：${error instanceof Error ? error.message : String(error)}`);
  });
  return task.catch(() => undefined);
}

/**
 * 打开已缓存的音频流（支持 Range，与 `/api/audio-file` 同形制）；
 * 未命中返回 null。命中会 touch（LRU）。
 */
export function openCachedAudio(
  dbPath: string,
  songId: string,
  rangeHeader?: string
): { status: number; headers: Record<string, string>; body: Readable } | null {
  const hit = getCachedAudio(dbPath, songId);
  if (!hit) {
    return null;
  }
  const totalSize = statSync(hit.file).size;

  if (rangeHeader) {
    const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
    if (!match || (!match[1] && !match[2])) {
      return {
        status: 416,
        headers: { 'Content-Range': `bytes */${totalSize}` },
        body: Readable.from([])
      };
    }
    let start: number;
    let end: number;
    if (!match[1]) {
      const suffixLength = Number(match[2]);
      start = Math.max(0, totalSize - suffixLength);
      end = totalSize - 1;
    } else {
      start = Number(match[1]);
      end = match[2] ? Math.min(Number(match[2]), totalSize - 1) : totalSize - 1;
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= totalSize) {
      return {
        status: 416,
        headers: { 'Content-Range': `bytes */${totalSize}` },
        body: Readable.from([])
      };
    }
    const chunkSize = end - start + 1;
    return {
      status: 206,
      headers: {
        'Content-Range': `bytes ${start}-${end}/${totalSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(chunkSize),
        'Content-Type': hit.contentType,
        'Cache-Control': 'no-store'
      },
      body: createReadStream(hit.file, { start, end })
    };
  }

  return {
    status: 200,
    headers: {
      'Content-Length': String(totalSize),
      'Content-Type': hit.contentType,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store'
    },
    body: createReadStream(hit.file)
  };
}

/** 同步命中封面缓存并刷新 LRU 时间；未命中返回 null。 */
export function getCachedCover(dbPath: string, ref: string): { file: string; contentType: string } | null {
  const dir = cacheDir(dbPath, 'covers');
  const key = coverKey(ref);
  const file = path.join(dir, `${key}.bin`);
  const metaPath = path.join(dir, `${key}.meta.json`);

  const meta = readMeta(metaPath);
  if (!meta || !existsSync(file)) {
    return null;
  }
  try {
    utimesSync(file, new Date(), new Date());
  } catch {
    // ignore
  }
  return { file, contentType: meta.contentType || 'image/jpeg' };
}

/** 封面缓存：命中直接返回文件；未命中下载（失败返回 null）。 */
export async function ensureCachedCover(
  dbPath: string,
  ref: string,
  url: string,
  fetchFn?: typeof fetch
): Promise<{ file: string; contentType: string } | null> {
  const hit = getCachedCover(dbPath, ref);
  if (hit) {
    return hit;
  }

  const dir = cacheDir(dbPath, 'covers');
  const key = coverKey(ref);
  const file = path.join(dir, `${key}.bin`);
  const metaPath = path.join(dir, `${key}.meta.json`);

  try {
    await downloadToFile(
      url,
      file,
      metaPath,
      { key, contentType: '', size: 0, createdAt: Date.now() },
      { acceptContentType: /^image\//, maxBytes: MAX_SINGLE_COVER_BYTES, fetchFn }
    );
    return { file, contentType: readMeta(metaPath)?.contentType ?? 'image/jpeg' };
  } catch (error) {
    console.error(`[remote-cache] 封面缓存失败：${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

/** LRU 淘汰：总量超上限时按文件 mtime（最后使用）从旧到新删，跳过 pinned（在播曲目）。 */
async function evictIfNeeded(dbPath: string): Promise<void> {
  const dir = cacheDir(dbPath, 'remote-audio');
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return;
  }
  const items: Array<{ key: string; file: string; size: number; mtimeMs: number }> = [];
  let total = 0;
  for (const name of names) {
    if (!name.endsWith('.bin')) {
      continue;
    }
    const file = path.join(dir, name);
    try {
      const stat = statSync(file);
      items.push({ key: name.slice(0, -'.bin'.length), file, size: stat.size, mtimeMs: stat.mtimeMs });
      total += stat.size;
    } catch {
      // 已被并发删除等：忽略
    }
  }
  if (total <= REMOTE_AUDIO_CACHE_LIMIT_BYTES) {
    return;
  }

  const pinnedKeys = new Set([...pinnedSongIds].map((songId) => audioKey(songId)));
  items.sort((left, right) => left.mtimeMs - right.mtimeMs);
  for (const item of items) {
    if (total <= REMOTE_AUDIO_CACHE_LIMIT_BYTES) {
      break;
    }
    if (pinnedKeys.has(item.key)) {
      continue;
    }
    await fs.rm(item.file, { force: true });
    await fs.rm(path.join(dir, `${item.key}.meta.json`), { force: true });
    total -= item.size;
  }
}

/**
 * 启动清理（应用启动时调用一次）：删 `.part` 残留；删「meta 与文件不齐」的条目；
 * 删曲目已不存在的孤儿音频（`loadKnownSongIds` 返回 `null` = 无法判定（远程表未建）→ 跳过孤儿判定）；
 * 最后跑一次上限淘汰。
 */
export async function runMaintenance(dbPath: string, loadKnownSongIds: () => string[] | null): Promise<void> {
  const dir = cacheDir(dbPath, 'remote-audio');
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return;
  }

  const known = loadKnownSongIds();
  const knownSet = known ? new Set(known) : null;

  for (const name of names) {
    if (name.endsWith('.part')) {
      await fs.rm(path.join(dir, name), { force: true }).catch(() => undefined);
      continue;
    }
    if (name.endsWith('.bin')) {
      // 缺 meta 的裸文件（写入中断在 rename 与 meta 之间）→ 删。
      const key = name.slice(0, -'.bin'.length);
      if (!existsSync(path.join(dir, `${key}.meta.json`))) {
        await fs.rm(path.join(dir, name), { force: true }).catch(() => undefined);
      }
      continue;
    }
    if (!name.endsWith('.meta.json')) {
      continue;
    }
    const key = name.slice(0, -'.meta.json'.length);
    const file = path.join(dir, `${key}.bin`);
    const meta = readMeta(path.join(dir, name));
    if (!meta || !existsSync(file)) {
      await fs.rm(file, { force: true }).catch(() => undefined);
      await fs.rm(path.join(dir, name), { force: true }).catch(() => undefined);
      continue;
    }
    if (knownSet && meta.songId && !knownSet.has(meta.songId)) {
      await fs.rm(file, { force: true }).catch(() => undefined);
      await fs.rm(path.join(dir, name), { force: true }).catch(() => undefined);
    }
  }

  await evictIfNeeded(dbPath);

  // 封面目录：清 `.part`；超过 90 天未用的条目一并清（封面按 URL 内容寻址，没有孤儿判据）。
  const coverDir = cacheDir(dbPath, 'covers');
  const coverExpiryMs = Date.now() - 90 * 24 * 60 * 60 * 1000;
  try {
    const coverNames = await fs.readdir(coverDir);
    for (const name of coverNames) {
      const full = path.join(coverDir, name);
      if (name.endsWith('.part')) {
        await fs.rm(full, { force: true }).catch(() => undefined);
        continue;
      }
      try {
        if (statSync(full).mtimeMs < coverExpiryMs) {
          await fs.rm(full, { force: true }).catch(() => undefined);
        }
      } catch {
        // 已被并发删除等：忽略
      }
    }
  } catch {
    // 目录不存在 = 没有封面缓存
  }
}
