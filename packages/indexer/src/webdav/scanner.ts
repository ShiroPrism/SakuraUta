import { createHash } from 'node:crypto';
import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  buildWebDavVideoSongId,
  normalizeWebDavRemotePath,
  type WebDavSource,
  type WebDavSourceRoot
} from '@okashi/core';

import {
  buildPairingBaseKey,
  isSubtitleFilePath,
  isVideoFilePath,
  mapWithConcurrency,
  pairVideoFiles,
  subtitleLanguageSuffix,
  type ScannedSong,
  type SubtitleFileRecord,
  type SubtitlePairingFile,
  type VideoPairingFile
} from '../scanner.js';
import { WebDavClient, WebDavError, type WebDavEntry } from './client.js';

export interface WebDavScanSource extends WebDavSource {
  password?: string;
}

export interface WebDavVideoScanOutcome {
  songs: ScannedSong[];
  subtitleFiles: SubtitleFileRecord[];
  unavailableSourceIds: string[];
}

interface RemoteFile {
  entry: WebDavEntry;
  relativePath: string;
  baseKey: string;
}

interface RemoteVideoCandidate extends VideoPairingFile {
  file: RemoteFile;
}

interface RemoteSubtitleCandidate extends SubtitlePairingFile {
  file: RemoteFile;
}

async function cachePrimarySubtitle(input: {
  sourceId: string;
  entry: WebDavEntry;
  client: WebDavClient;
  cacheDir: string;
  signal?: AbortSignal;
}): Promise<{ textPath: string; contentHash: string }> {
  const { sourceId, entry, client, cacheDir, signal } = input;
  const extension = path.posix.extname(entry.path).toLowerCase() || '.txt';
  const validator = [entry.etag ?? '', entry.lastModified ?? '', entry.sizeBytes ?? ''].join('\0');
  const sourceCacheDir = path.join(cacheDir, sourceId);
  await mkdir(sourceCacheDir, { recursive: true });
  const hasValidator = validator.replaceAll('\0', '').length > 0;
  const validatorKey = hasValidator
    ? createHash('sha256').update(sourceId).update('\0').update(entry.path).update('\0').update(validator).digest('hex')
    : null;

  if (validatorKey) {
    const cachedPath = path.join(sourceCacheDir, `${validatorKey}${extension}`);
    try {
      await access(cachedPath);
      const contentHash = createHash('sha256')
        .update(await readFile(cachedPath))
        .digest('hex');
      return { textPath: cachedPath, contentHash };
    } catch {
      // cache miss
    }
  }

  const text = await client.readText(entry.path, signal ? { signal } : {});
  const contentHash = createHash('sha256').update(text).digest('hex');
  const cacheKey =
    validatorKey ??
    createHash('sha256')
      .update(sourceId)
      .update('\0')
      .update(entry.path)
      .update('\0')
      .update(contentHash)
      .digest('hex');
  const textPath = path.join(sourceCacheDir, `${cacheKey}${extension}`);
  const temporaryPath = `${textPath}.${process.pid}.${Date.now()}.part`;
  await writeFile(temporaryPath, text, 'utf8');
  await rename(temporaryPath, textPath);
  return { textPath, contentHash };
}

function lastModifiedMs(value: string | null): number {
  if (!value) {
    return 0;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

async function listSourceFiles(input: {
  source: WebDavScanSource;
  roots: WebDavSourceRoot[];
  client: WebDavClient;
  concurrency: number;
  signal?: AbortSignal;
  onUnavailable: () => void;
}): Promise<RemoteFile[]> {
  const { source, roots, client, concurrency, signal, onUnavailable } = input;
  const visitedDirs = new Set<string>();
  const files = new Map<string, RemoteFile>();

  for (const root of roots) {
    const rootPath = normalizeWebDavRemotePath(root.remotePath);
    if (visitedDirs.has(rootPath)) {
      continue;
    }
    visitedDirs.add(rootPath);
    let frontier: string[] = [rootPath];
    while (frontier.length > 0) {
      const next: string[] = [];
      const results = await mapWithConcurrency(frontier, concurrency, async (directory) => {
        try {
          return { directory, entries: await client.list(directory, signal ? { signal } : {}), ok: true as const };
        } catch (error) {
          if (error instanceof WebDavError && error.code === 'cancelled') {
            throw error;
          }
          console.warn(
            `[webdav-scan] ${source.id} 目录不可用，本轮保留该来源既有索引：${directory}（${
              error instanceof Error ? error.message : String(error)
            }）`
          );
          return { directory, entries: [], ok: false as const };
        }
      });
      for (const result of results) {
        if (!result.ok) {
          onUnavailable();
          continue;
        }
        for (const entry of result.entries) {
          if (entry.isDirectory) {
            if (!visitedDirs.has(entry.path)) {
              visitedDirs.add(entry.path);
              next.push(entry.path);
            }
            continue;
          }
          if (files.has(entry.path)) {
            continue;
          }
          if (rootPath !== '/' && !entry.path.startsWith(`${rootPath}/`)) {
            onUnavailable();
            console.warn(`[webdav-scan] ${source.id} 返回了根目录外路径，本轮跳过：${entry.path}`);
            continue;
          }
          const relativePath = entry.path.slice(rootPath.length).replace(/^\/+/, '');
          if (!relativePath) {
            continue;
          }
          const extension = path.posix.extname(entry.path);
          const relativeWithoutExtension = relativePath.slice(0, -extension.length);
          files.set(entry.path, {
            entry,
            relativePath,
            baseKey: buildPairingBaseKey(relativeWithoutExtension)
          });
        }
      }
      frontier = next;
    }
  }
  return [...files.values()];
}

export async function scanWebDavVideoSources(options: {
  sources: WebDavScanSource[];
  cacheDir: string;
  concurrency?: number;
  signal?: AbortSignal;
}): Promise<WebDavVideoScanOutcome> {
  const songs: ScannedSong[] = [];
  const subtitleFiles: SubtitleFileRecord[] = [];
  const unavailableSourceIds = new Set<string>();
  const concurrency = Math.max(1, Math.floor(options.concurrency ?? 6));

  for (const source of options.sources) {
    const roots = source.roots.filter((root) => root.enabled);
    if (roots.length === 0) {
      continue;
    }
    const client = WebDavClient.fromSource(source, source.password);
    const files = await listSourceFiles({
      source,
      roots,
      client,
      concurrency,
      signal: options.signal,
      onUnavailable: () => unavailableSourceIds.add(source.id)
    });
    const videoCandidates: RemoteVideoCandidate[] = [];
    const subtitleCandidates: RemoteSubtitleCandidate[] = [];
    for (const file of files) {
      if (isVideoFilePath(file.entry.path)) {
        videoCandidates.push({ file, path: file.entry.path, baseKey: file.baseKey });
      } else if (isSubtitleFilePath(file.entry.path)) {
        subtitleCandidates.push({
          file,
          path: file.entry.path,
          baseKey: file.baseKey,
          format: path.posix.extname(file.entry.path).slice(1).toLowerCase(),
          langSuffix: subtitleLanguageSuffix(file.baseKey)
        });
      }
    }

    const paired = pairVideoFiles(videoCandidates, subtitleCandidates).sort((left, right) =>
      left.video.path.localeCompare(right.video.path)
    );
    for (const pair of paired) {
      let cached: { textPath: string; contentHash: string };
      try {
        cached = await cachePrimarySubtitle({
          sourceId: source.id,
          entry: { ...pair.primary.file.entry, path: pair.primary.path },
          client,
          cacheDir: options.cacheDir,
          signal: options.signal
        });
      } catch (error) {
        if (error instanceof WebDavError && error.code === 'cancelled') {
          throw error;
        }
        unavailableSourceIds.add(source.id);
        console.warn(
          `[webdav-scan] ${source.id} 字幕读取失败，本轮跳过该条目：${pair.primary.path}（${
            error instanceof Error ? error.message : String(error)
          }）`
        );
        continue;
      }

      const extension = path.posix.extname(pair.video.path);
      const sourceRelativeWithoutExtension = pair.video.path.slice(0, -extension.length);
      const songId = buildWebDavVideoSongId(source.id, sourceRelativeWithoutExtension);
      const mediaMtime = lastModifiedMs(pair.video.file.entry.lastModified);
      const textMtime = lastModifiedMs(pair.primary.file.entry.lastModified);
      songs.push({
        songId,
        textPath: cached.textPath,
        mediaPath: pair.video.path,
        mediaKind: 'video',
        sourceId: source.id,
        remoteTextPath: pair.primary.path,
        textMtimeMs: textMtime,
        mediaMtimeMs: mediaMtime,
        fileSizeBytes: pair.video.file.entry.sizeBytes ?? 0,
        mediaEtag: pair.video.file.entry.etag,
        mediaLastModified: pair.video.file.entry.lastModified,
        textEtag: pair.primary.file.entry.etag,
        textLastModified: pair.primary.file.entry.lastModified,
        textContentHash: cached.contentHash
      });
      for (const subtitle of pair.subtitles) {
        subtitleFiles.push({
          songId,
          subtitlePath: subtitle.path,
          format: subtitle.format,
          langSuffix: subtitle.langSuffix,
          isPrimary: subtitle.path === pair.primary.path,
          mtimeMs: lastModifiedMs(subtitle.file.entry.lastModified),
          sizeBytes: subtitle.file.entry.sizeBytes ?? 0
        });
      }
    }
  }

  songs.sort((left, right) => left.songId.localeCompare(right.songId));
  return { songs, subtitleFiles, unavailableSourceIds: [...unavailableSourceIds] };
}
