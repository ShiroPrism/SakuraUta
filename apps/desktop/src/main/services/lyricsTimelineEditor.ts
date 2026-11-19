import type {
  LyricsMetadataPayload,
  LyricsTimelineEditRequest,
  LyricsTimelineEditResponse,
  LyricsTimelineUndoResponse
} from '@shared/types/lyrics.js';

import { editLyricsFile, undoLyricsFile } from './lyricsTimelineFileEditor.js';
import { LyricsTimelineServiceError } from './lyricsTimelineErrors.js';
import { scheduleAutoIndex } from './libraryIndexer.js';
import { getCurrentDbPath } from './searchRuntime.js';
import { handleLyricsMetadata } from './songLibraryService.js';

async function readMetadataPayload(songId: string): Promise<LyricsMetadataPayload | null> {
  return (await handleLyricsMetadata(songId).catch(() => null)) as LyricsMetadataPayload | null;
}

/**
 * 保存一次本地 LRC 时间轴编辑（ADR-0069）。
 *
 * 文件层在 `lyricsTimelineFileEditor`（可在 Node 下用临时夹具测试）；本层只负责
 * 当前 dbPath、索引排队与 API metadata 组装。
 */
export async function editLyricsTimeline(input: LyricsTimelineEditRequest): Promise<LyricsTimelineEditResponse> {
  const dbPath = getCurrentDbPath();
  if (!dbPath) {
    throw new LyricsTimelineServiceError('not-editable', '当前没有可编辑的本地歌曲', 409);
  }
  const result = await editLyricsFile(dbPath, input);
  scheduleAutoIndex('lyrics-edit', { immediate: true });
  return {
    songId: result.songId,
    sidecar: result.sidecar,
    indexQueued: true,
    undoAvailable: true,
    metadata: await readMetadataPayload(result.songId)
  };
}

/**
 * 撤销当前会话内最近一次保存，并重新排队增量索引。
 */
export async function undoLyricsTimeline(songId: string): Promise<LyricsTimelineUndoResponse> {
  const dbPath = getCurrentDbPath();
  if (!dbPath) {
    throw new LyricsTimelineServiceError('not-editable', '当前没有可编辑的本地歌曲', 409);
  }
  const result = await undoLyricsFile(dbPath, songId);
  scheduleAutoIndex('lyrics-edit-undo', { immediate: true });
  return {
    songId: result.songId,
    indexQueued: true,
    metadata: await readMetadataPayload(result.songId)
  };
}
