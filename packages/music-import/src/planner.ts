import fs from 'node:fs';
import path from 'node:path';
import { AUDIO_EXTENSIONS, buildPlaylistDirName, buildTrackBase, numberedBase } from './naming.js';
import { PLATFORM_LABELS } from './types.js';
import type { RemotePlaylist, RemoteTrack } from './types.js';

/**
 * 目标路径计算 + 已存在跳过判定 + 批内重名序号（design.md §6）。
 *
 * 相对路径：`导入/<平台展示名> - <歌单名>/<歌手 - 标题>`；
 * 音频写 `<audioRoot>/<相对路径>.<ext>`，歌词写 `<lyricsRoot>/<相对路径>.lrc`。
 * 音频扩展名由直链决定（规划期未知），故「已存在」按白名单扩展名逐一探测。
 */

export const IMPORT_DIR_NAME = '导入';

export interface PlanEntry {
  track: RemoteTrack;
  /** `导入/<平台展示名> - <歌单名>`（POSIX 分隔）。 */
  relativeDir: string;
  /** `<歌手> - <标题>`（含批内重名序号，不含扩展名）。 */
  fileBase: string;
  /** 音频相对根路径（无扩展名）。 */
  audioRelativeBase: string;
  /** 歌词相对根路径（含 `.lrc`）。 */
  lyricsRelative: string;
  /** 目标音频绝对路径基（无扩展名，调用方按直链扩展名补全）。 */
  audioTargetBase: string;
  /** 目标歌词绝对路径。 */
  lyricsTarget: string;
  action: 'import' | 'skip';
}

export interface PlanOptions {
  /** 注入存在性探测（测试用）；默认 `fs.existsSync`。 */
  exists?: (absolutePath: string) => boolean;
}

/** 目标音频（白名单任意扩展名）是否已存在。 */
export function audioExists(
  audioTargetBase: string,
  exists: (absolutePath: string) => boolean = fs.existsSync
): boolean {
  return AUDIO_EXTENSIONS.some((ext) => exists(`${audioTargetBase}${ext}`));
}

/** 计算整张歌单的导入计划（同平台同 id 只处理一次；同名加 ` (2)`/` (3)`…）。 */
export function planImport(
  playlist: RemotePlaylist,
  audioRoot: string,
  lyricsRoot: string,
  options: PlanOptions = {}
): PlanEntry[] {
  const exists = options.exists ?? fs.existsSync;
  const dirName = buildPlaylistDirName(PLATFORM_LABELS[playlist.platform], playlist.name);
  const relativeDir = `${IMPORT_DIR_NAME}/${dirName}`;
  const usedNames = new Set<string>();
  const seenTracks = new Set<string>();
  const entries: PlanEntry[] = [];

  for (const track of playlist.tracks) {
    const trackKey = `${track.platform}:${track.id}`;
    if (seenTracks.has(trackKey)) continue;
    seenTracks.add(trackKey);

    const base = buildTrackBase(track.artists, track.title);
    let fileBase = base;
    let nameKey = base.toLowerCase();
    for (let n = 2; usedNames.has(nameKey); n += 1) {
      fileBase = numberedBase(base, n);
      nameKey = fileBase.toLowerCase();
    }
    usedNames.add(nameKey);

    const audioTargetBase = path.join(audioRoot, IMPORT_DIR_NAME, dirName, fileBase);
    const lyricsTarget = path.join(lyricsRoot, IMPORT_DIR_NAME, dirName, `${fileBase}.lrc`);

    entries.push({
      track,
      relativeDir,
      fileBase,
      audioRelativeBase: `${relativeDir}/${fileBase}`,
      lyricsRelative: `${relativeDir}/${fileBase}.lrc`,
      audioTargetBase,
      lyricsTarget,
      action: audioExists(audioTargetBase, exists) ? 'skip' : 'import'
    });
  }

  return entries;
}
