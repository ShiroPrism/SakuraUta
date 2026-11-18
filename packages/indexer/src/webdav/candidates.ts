import path from 'node:path';

import { buildWebDavVideoSongId } from '@okashi/core';

import {
  buildPairingBaseKey,
  isSubtitleFilePath,
  isVideoFilePath,
  mapWithConcurrency,
  subtitleLanguageSuffix
} from '../scanner.js';
import { WebDavClient, WebDavError, type WebDavEntry } from './client.js';
import type {
  WebDavCandidateOutcome,
  WebDavScanConnection,
  WebDavSubtitleCandidate,
  WebDavVideoCandidate
} from './types.js';

interface RootRecord {
  remotePath: string;
  roles: Set<'video' | 'subtitle'>;
}

function normalizeRootPath(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, '');
  return trimmed.length > 0 ? trimmed : '/';
}

function isRemotePathUnderRoot(filePath: string, root: string): boolean {
  if (root === '/') {
    return filePath !== '/';
  }
  return filePath === root || filePath.startsWith(`${root}/`);
}

function mostSpecificRoot(filePath: string, roots: string[]): string | null {
  let best: string | null = null;
  for (const root of roots) {
    if (!isRemotePathUnderRoot(filePath, root)) {
      continue;
    }
    if (!best || root.length > best.length) {
      best = root;
    }
  }
  return best;
}

function relativeWithoutExtension(filePath: string, root: string): string {
  const relative = root === '/' ? filePath.slice(1) : filePath.slice(root.length).replace(/^\/+/, '');
  const extension = path.posix.extname(relative);
  return relative.slice(0, -extension.length);
}

async function listRootRecursive(input: {
  client: WebDavClient;
  rootPath: string;
  concurrency: number;
  signal?: AbortSignal;
  connectionId: string;
}): Promise<{ files: WebDavEntry[]; ok: boolean }> {
  const { client, rootPath, concurrency, signal, connectionId } = input;
  const visitedDirs = new Set<string>([rootPath]);
  const files = new Map<string, WebDavEntry>();
  let ok = true;
  let frontier = [rootPath];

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
          `[webdav-scan] ${connectionId} 目录不可用，本轮保留该连接既有索引：${directory}（${
            error instanceof Error ? error.message : String(error)
          }）`
        );
        return { directory, entries: [], ok: false as const };
      }
    });

    for (const result of results) {
      if (!result.ok) {
        ok = false;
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
        if (!files.has(entry.path)) {
          files.set(entry.path, entry);
        }
      }
    }
    frontier = next;
  }

  return { files: [...files.values()], ok };
}

export async function collectWebDavCandidates(options: {
  connections: WebDavScanConnection[];
  concurrency?: number;
  signal?: AbortSignal;
  /** 本地显式字幕根数量；远端显式字幕 rank 从这里开始。 */
  subtitleRankOffset?: number;
}): Promise<WebDavCandidateOutcome> {
  const concurrency = Math.max(1, Math.floor(options.concurrency ?? 6));
  const subtitleRankOffset = Math.max(0, Math.floor(options.subtitleRankOffset ?? 0));
  let nextSubtitleRank = subtitleRankOffset;
  const videos: WebDavVideoCandidate[] = [];
  const subtitles: WebDavSubtitleCandidate[] = [];
  const seenVideoSongIds = new Set<string>();
  const unavailableMediaConnectionIds = new Set<string>();
  const unavailableTextConnectionIds = new Set<string>();

  for (const connection of options.connections) {
    const explicitSubtitlePaths = new Set<string>();
    const rootsByPath = new Map<string, RootRecord>();
    for (const root of connection.roots) {
      if (!root.enabled) {
        continue;
      }
      const remotePath = normalizeRootPath(root.remotePath);
      const record = rootsByPath.get(remotePath) ?? { remotePath, roles: new Set() };
      for (const role of root.roles) {
        record.roles.add(role);
      }
      rootsByPath.set(remotePath, record);
    }
    const rootRecords = [...rootsByPath.values()];
    const videoRoots = rootRecords.filter((root) => root.roles.has('video')).map((root) => root.remotePath);
    const subtitleRoots = rootRecords.filter((root) => root.roles.has('subtitle')).map((root) => root.remotePath);
    if (rootRecords.length === 0) {
      continue;
    }

    const client = WebDavClient.fromConnection(connection, connection.password);
    const files = new Map<string, WebDavEntry>();
    for (const root of rootRecords) {
      const result = await listRootRecursive({
        client,
        rootPath: root.remotePath,
        concurrency,
        ...(options.signal ? { signal: options.signal } : {}),
        connectionId: connection.id
      });
      if (!result.ok) {
        if (root.roles.has('video')) {
          unavailableMediaConnectionIds.add(connection.id);
        }
        if (root.roles.has('subtitle')) {
          unavailableTextConnectionIds.add(connection.id);
        }
      }
      for (const entry of result.files) {
        files.set(entry.path, entry);
      }
    }

    for (const entry of files.values()) {
      if (isVideoFilePath(entry.path)) {
        const root = mostSpecificRoot(entry.path, videoRoots);
        if (!root) {
          continue;
        }
        const relative = relativeWithoutExtension(entry.path, root);
        const baseKey = buildPairingBaseKey(relative);
        const remoteExtension = path.posix.extname(entry.path);
        const baseRelativePath = entry.path.slice(0, -remoteExtension.length);
        const songId = buildWebDavVideoSongId(connection.id, baseRelativePath);
        if (seenVideoSongIds.has(songId)) {
          console.warn(`[webdav-scan] ${connection.id} 重复视频 songId，保留首个：${entry.path}`);
          continue;
        }
        seenVideoSongIds.add(songId);
        videos.push({
          songId,
          path: entry.path,
          baseKey,
          root,
          sourceId: connection.id,
          connection,
          entry
        });
        continue;
      }

      if (!isSubtitleFilePath(entry.path) || explicitSubtitlePaths.has(entry.path)) {
        continue;
      }

      const explicitRoot = mostSpecificRoot(entry.path, subtitleRoots);
      if (explicitRoot) {
        const relative = relativeWithoutExtension(entry.path, explicitRoot);
        const baseKey = buildPairingBaseKey(relative);
        subtitles.push({
          path: entry.path,
          baseKey,
          format: path.posix.extname(entry.path).slice(1).toLowerCase(),
          langSuffix: subtitleLanguageSuffix(baseKey),
          root: explicitRoot,
          sourceId: connection.id,
          sourceRank: nextSubtitleRank + subtitleRoots.indexOf(explicitRoot),
          fallbackOnly: false,
          connection,
          entry
        });
        explicitSubtitlePaths.add(entry.path);
        continue;
      }

      const fallbackRoot = mostSpecificRoot(entry.path, videoRoots);
      if (!fallbackRoot) {
        continue;
      }
      const relative = relativeWithoutExtension(entry.path, fallbackRoot);
      const baseKey = buildPairingBaseKey(relative);
      subtitles.push({
        path: entry.path,
        baseKey,
        format: path.posix.extname(entry.path).slice(1).toLowerCase(),
        langSuffix: subtitleLanguageSuffix(baseKey),
        root: fallbackRoot,
        sourceId: connection.id,
        sourceRank: Number.MAX_SAFE_INTEGER,
        fallbackOnly: true,
        connection,
        entry
      });
    }

    // 连接之间必须连续排序：若每个连接都从同一个 offset 起算，不同连接的字幕根会
    // 拿到相同 sourceRank，跨连接优先级会退化成路径字典序。
    nextSubtitleRank += subtitleRoots.length;
  }

  videos.sort((left, right) => left.songId.localeCompare(right.songId));
  subtitles.sort((left, right) => {
    if (left.sourceRank !== right.sourceRank) {
      return left.sourceRank - right.sourceRank;
    }
    return left.path.localeCompare(right.path);
  });

  return {
    videos,
    subtitles,
    unavailableMediaConnectionIds: [...unavailableMediaConnectionIds],
    unavailableTextConnectionIds: [...unavailableTextConnectionIds]
  };
}
