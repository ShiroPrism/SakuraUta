import fsPromises from 'node:fs/promises';

import {
  DriveCircuit,
  normalizeSubtitleLanguageSuffix,
  pairVideoCandidates,
  type LocalSubtitleCandidate,
  type LocalVideoCandidate,
  type PairingSubtitleCandidate,
  type PairingVideoCandidate,
  type ScannedSong,
  type SubtitleFileRecord
} from './scanner.js';
import { cacheRemoteSubtitle } from './webdav/cache.js';
import type { WebDavSubtitleCandidate, WebDavVideoCandidate } from './webdav/types.js';

export interface VideoScanOutcome {
  songs: ScannedSong[];
  subtitleFiles: SubtitleFileRecord[];
  unavailableDirs: string[];
  unavailableMediaSourceIds: string[];
  unavailableTextSourceIds: string[];
}

function isRemoteVideo(candidate: PairingVideoCandidate): candidate is WebDavVideoCandidate {
  return 'entry' in candidate && 'connection' in candidate;
}

function isRemoteSubtitle(candidate: PairingSubtitleCandidate): candidate is WebDavSubtitleCandidate {
  return 'entry' in candidate && 'connection' in candidate;
}

function lastModifiedMs(value: string | null): number {
  if (!value) {
    return 0;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

async function statLocalFile(
  filePath: string,
  root: string,
  circuit: DriveCircuit,
  unavailableDirs: Set<string>,
  markUnavailable = true
): Promise<{ mtimeMs: number; sizeBytes: number } | null> {
  if (circuit.isTripped(filePath)) {
    if (markUnavailable) {
      unavailableDirs.add(root);
    }
    return null;
  }
  try {
    const stats = await fsPromises.stat(filePath);
    circuit.recordSuccess(filePath);
    return { mtimeMs: Math.floor(stats.mtimeMs), sizeBytes: Math.max(0, stats.size) };
  } catch (error) {
    circuit.recordFailure(filePath);
    if (markUnavailable) {
      unavailableDirs.add(root);
    }
    console.warn(
      `[video-scan] 无法读取文件状态${markUnavailable ? '，本轮跳过该根的删除判定' : '（落选字幕，仅诊断）'}：${filePath}（${
        (error as Error).message
      }）`
    );
    return null;
  }
}

export async function scanVideoLibrary(options: {
  localVideos: LocalVideoCandidate[];
  localSubtitles: LocalSubtitleCandidate[];
  remoteVideos: WebDavVideoCandidate[];
  remoteSubtitles: WebDavSubtitleCandidate[];
  cacheDir: string;
  signal?: AbortSignal;
  circuit?: DriveCircuit;
}): Promise<VideoScanOutcome> {
  const circuit = options.circuit ?? new DriveCircuit();
  const unavailableDirs = new Set<string>();
  const unavailableMediaSourceIds = new Set<string>();
  const unavailableTextSourceIds = new Set<string>();
  const songs: ScannedSong[] = [];
  const subtitleFiles: SubtitleFileRecord[] = [];

  const videos: Array<LocalVideoCandidate | WebDavVideoCandidate> = [...options.localVideos, ...options.remoteVideos];
  const subtitles: Array<LocalSubtitleCandidate | WebDavSubtitleCandidate> = [
    ...options.localSubtitles,
    ...options.remoteSubtitles
  ];

  // 与本地扫描的 stat 口径一致：没有字幕的视频、没有对应视频的字幕不进入昂贵阶段。
  const subtitleKeys = new Set(subtitles.map((subtitle) => normalizeSubtitleLanguageSuffix(subtitle.baseKey)));
  const videoKeys = new Set(videos.map((video) => video.baseKey));
  const statVideos = videos.filter((video) => subtitleKeys.has(video.baseKey));
  const statSubtitles = subtitles.filter((subtitle) =>
    videoKeys.has(normalizeSubtitleLanguageSuffix(subtitle.baseKey))
  );

  for (const pair of pairVideoCandidates(statVideos, statSubtitles)) {
    const video = pair.video;
    /** 本地字幕的诊断 stat 缓存：落选字幕也要有 mtime/size，但失败不影响删除豁免。 */
    const localSubtitleStats = new Map<string, { mtimeMs: number; sizeBytes: number } | null>();
    let mediaMtimeMs = video.mtimeMs ?? 0;
    let fileSizeBytes = video.sizeBytes ?? 0;
    let mediaEtag: string | null = null;
    let mediaLastModified: string | null = null;

    if (isRemoteVideo(video)) {
      mediaMtimeMs = lastModifiedMs(video.entry.lastModified);
      fileSizeBytes = Math.max(0, Number(video.entry.sizeBytes ?? 0));
      mediaEtag = video.entry.etag;
      mediaLastModified = video.entry.lastModified;
    } else if (video.mtimeMs === undefined || video.sizeBytes === undefined) {
      const stats = await statLocalFile(video.path, video.root, circuit, unavailableDirs);
      if (!stats) {
        continue;
      }
      mediaMtimeMs = stats.mtimeMs;
      fileSizeBytes = stats.sizeBytes;
    }

    const orderedSubtitles = [pair.primary, ...pair.subtitles.filter((subtitle) => subtitle !== pair.primary)];
    let selected: {
      candidate: LocalSubtitleCandidate | WebDavSubtitleCandidate;
      textPath: string;
      textMtimeMs: number;
      textEtag: string | null;
      textLastModified: string | null;
      textContentHash: string | null;
    } | null = null;

    for (const candidate of orderedSubtitles) {
      // 首选由名字 / 格式 / 语言静态决定（ADR-0027 §4）。本地首选读不到时**不得**改用次选：
      // 那会让条目在本轮换成另一份字幕、下一轮再换回来。跳过条目并由删除豁免保住旧行即可。
      // 远端首选是网络读取，允许降级到下一个候选（design.md §5.5）。
      const isPrimaryCandidate = candidate === pair.primary;
      if (isRemoteSubtitle(candidate)) {
        try {
          const cached = await cacheRemoteSubtitle({
            connection: candidate.connection,
            entry: candidate.entry,
            cacheDir: options.cacheDir,
            ...(options.signal ? { signal: options.signal } : {})
          });
          selected = {
            candidate,
            textPath: cached.textPath,
            textMtimeMs: lastModifiedMs(candidate.entry.lastModified),
            textEtag: candidate.entry.etag,
            textLastModified: candidate.entry.lastModified,
            textContentHash: cached.contentHash
          };
          break;
        } catch (error) {
          unavailableTextSourceIds.add(candidate.connection.id);
          console.warn(
            `[video-scan] ${candidate.connection.id} 字幕读取失败，尝试下一候选：${candidate.path}（${
              error instanceof Error ? error.message : String(error)
            }）`
          );
          continue;
        }
      }

      if (candidate.mtimeMs === undefined || candidate.sizeBytes === undefined) {
        // 只有首选字幕参与删除豁免；落选字幕是诊断数据（ADR-0027 后果 4）。
        const stats = await statLocalFile(candidate.path, candidate.root, circuit, unavailableDirs, isPrimaryCandidate);
        if (!stats) {
          if (isPrimaryCandidate) {
            break;
          }
          continue;
        }
        selected = {
          candidate,
          textPath: candidate.path,
          textMtimeMs: stats.mtimeMs,
          textEtag: null,
          textLastModified: null,
          textContentHash: null
        };
        localSubtitleStats.set(candidate.path, stats);
        break;
      }

      selected = {
        candidate,
        textPath: candidate.path,
        textMtimeMs: candidate.mtimeMs,
        textEtag: null,
        textLastModified: null,
        textContentHash: null
      };
      localSubtitleStats.set(candidate.path, {
        mtimeMs: candidate.mtimeMs ?? 0,
        sizeBytes: candidate.sizeBytes ?? 0
      });
      break;
    }

    if (!selected) {
      continue;
    }

    songs.push({
      songId: video.songId,
      textPath: selected.textPath,
      mediaPath: video.path,
      mediaKind: 'video',
      ...(video.sourceId ? { sourceId: video.sourceId } : {}),
      ...(selected.candidate.sourceId ? { textSourceId: selected.candidate.sourceId } : {}),
      ...(isRemoteSubtitle(selected.candidate) ? { remoteTextPath: selected.candidate.path } : {}),
      textMtimeMs: selected.textMtimeMs,
      mediaMtimeMs,
      fileSizeBytes,
      mediaEtag,
      mediaLastModified,
      textEtag: selected.textEtag,
      textLastModified: selected.textLastModified,
      textContentHash: selected.textContentHash
    });

    for (const subtitle of pair.subtitles) {
      let mtimeMs: number;
      let sizeBytes: number;
      if (isRemoteSubtitle(subtitle)) {
        mtimeMs = lastModifiedMs(subtitle.entry.lastModified);
        sizeBytes = Math.max(0, Number(subtitle.entry.sizeBytes ?? 0));
      } else {
        let stats = localSubtitleStats.get(subtitle.path);
        if (stats === undefined) {
          stats =
            subtitle.mtimeMs !== undefined && subtitle.sizeBytes !== undefined
              ? { mtimeMs: subtitle.mtimeMs, sizeBytes: subtitle.sizeBytes }
              : await statLocalFile(subtitle.path, subtitle.root, circuit, unavailableDirs, false);
          localSubtitleStats.set(subtitle.path, stats);
        }
        mtimeMs = stats?.mtimeMs ?? 0;
        sizeBytes = stats?.sizeBytes ?? 0;
      }
      subtitleFiles.push({
        songId: video.songId,
        subtitlePath: subtitle.path,
        format: subtitle.format,
        langSuffix: subtitle.langSuffix,
        isPrimary: subtitle.path === selected.candidate.path,
        mtimeMs,
        sizeBytes
      });
    }
  }

  songs.sort((left, right) => left.songId.localeCompare(right.songId));
  subtitleFiles.sort((left, right) => {
    const songDiff = left.songId.localeCompare(right.songId);
    return songDiff !== 0
      ? songDiff
      : Number(right.isPrimary) - Number(left.isPrimary) || left.subtitlePath.localeCompare(right.subtitlePath);
  });

  return {
    songs,
    subtitleFiles,
    unavailableDirs: [...unavailableDirs],
    unavailableMediaSourceIds: [...unavailableMediaSourceIds],
    unavailableTextSourceIds: [...unavailableTextSourceIds]
  };
}
