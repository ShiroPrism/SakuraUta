import type { ScannedSong, SubtitleFileRecord } from '../scanner.js';
import { scanVideoLibrary } from '../videoScan.js';
import { collectWebDavCandidates } from './candidates.js';
import type { WebDavScanSource } from './types.js';

export interface WebDavVideoScanOutcome {
  songs: ScannedSong[];
  subtitleFiles: SubtitleFileRecord[];
  /** 兼容测试/诊断用的合并集合；产品删除豁免使用分侧字段。 */
  unavailableSourceIds: string[];
}

/**
 * WebDAV-only 扫描薄包装：生产路径由 `SqliteIndexer.runScan` 合并本地/远端候选后
 * 调用 `scanVideoLibrary`；本函数只服务测试与独立诊断，不承载第二套配对逻辑。
 */
export async function scanWebDavVideoSources(options: {
  sources: WebDavScanSource[];
  cacheDir: string;
  concurrency?: number;
  signal?: AbortSignal;
}): Promise<WebDavVideoScanOutcome> {
  const candidates = await collectWebDavCandidates({
    sources: options.sources,
    ...(options.concurrency !== undefined ? { concurrency: options.concurrency } : {}),
    ...(options.signal ? { signal: options.signal } : {})
  });
  const video = await scanVideoLibrary({
    localVideos: [],
    localSubtitles: [],
    remoteVideos: candidates.videos,
    remoteSubtitles: candidates.subtitles,
    cacheDir: options.cacheDir,
    ...(options.signal ? { signal: options.signal } : {})
  });
  return {
    songs: video.songs,
    subtitleFiles: video.subtitleFiles,
    unavailableSourceIds: [
      ...new Set([
        ...candidates.unavailableMediaSourceIds,
        ...candidates.unavailableTextSourceIds,
        ...video.unavailableMediaSourceIds,
        ...video.unavailableTextSourceIds
      ])
    ]
  };
}

export type { WebDavScanSource } from './types.js';
