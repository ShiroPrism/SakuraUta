import { createHash } from 'node:crypto';
import { chmod, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { buildLrcTextProjection, isRemoteSongId } from '@okashi/core';
import { applyLrcTimelineEdit, parseLrcWithStats } from '@okashi/lyric-parser';
import type { LyricsTimelineEditRequest, LyricsTimelineSidecarResult } from '@shared/types/lyrics.js';

import { deriveGrammarSidecarPath, retimeGrammarSidecarForTimelineEdit } from './grammarSidecar.js';
import { resolveSongMediaKind, resolveTextPath } from './fileResolver.js';
import { LyricsTimelineServiceError } from './lyricsTimelineErrors.js';

interface TimelineUndoSnapshot {
  songId: string;
  textPath: string;
  oldLrc: Buffer;
  oldSidecar: Buffer | null;
  postSaveFingerprint: string;
  savedAt: number;
}

let lastUndoSnapshot: TimelineUndoSnapshot | null = null;

function computeFingerprint(buffer: Buffer): string {
  return `sha256:${createHash('sha256').update(buffer).digest('hex')}`;
}

async function writeBufferAtomic(filePath: string, data: Buffer, mode?: number): Promise<void> {
  const tempPath = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`);
  try {
    await writeFile(tempPath, data);
    if (mode !== undefined && process.platform !== 'win32') {
      await chmod(tempPath, mode & 0o777).catch(() => undefined);
    }
    await rename(tempPath, filePath);
  } catch (error) {
    await unlink(tempPath).catch(() => undefined);
    throw error;
  }
}

async function requireEditableLrc(dbPath: string, songId: string): Promise<string> {
  if (isRemoteSongId(songId)) {
    throw new LyricsTimelineServiceError('not-editable', '在线歌词没有可写回的源文件', 409);
  }
  if (resolveSongMediaKind(dbPath, songId) === 'video') {
    throw new LyricsTimelineServiceError('not-editable', '视频字幕不参与歌词时间轴编辑', 409);
  }
  const textPath = await resolveTextPath(dbPath, songId);
  if (!textPath || path.extname(textPath).toLowerCase() !== '.lrc') {
    throw new LyricsTimelineServiceError('not-editable', '只有本地 LRC 歌词支持时间轴编辑', 409);
  }
  return textPath;
}

async function readOldSidecar(textPath: string): Promise<Buffer | null> {
  try {
    return await readFile(deriveGrammarSidecarPath(textPath));
  } catch {
    return null;
  }
}

function toSidecarResult(
  result: Awaited<ReturnType<typeof retimeGrammarSidecarForTimelineEdit>>
): LyricsTimelineSidecarResult {
  if (result.status === 'retimed') {
    return { status: 'retimed' };
  }
  if (result.status === 'skipped') {
    return { status: 'skipped', reason: result.reason };
  }
  return { status: 'failed', message: result.message };
}

export interface LyricsFileEditResult {
  songId: string;
  sidecar: LyricsTimelineSidecarResult;
}

/**
 * 本地 LRC 时间轴写入的文件层（ADR-0069）。
 *
 * 不依赖 Electron / searchRuntime：dbPath 由调用方给出；索引与 metadata 组装在
 * `lyricsTimelineEditor` 里。这样本层可用临时夹具在 Node 下直接回归。
 */
export async function editLyricsFile(dbPath: string, input: LyricsTimelineEditRequest): Promise<LyricsFileEditResult> {
  const songId = input.songId.trim();
  if (!dbPath || !songId) {
    throw new LyricsTimelineServiceError('not-editable', '当前没有可编辑的本地歌曲', 409);
  }
  const textPath = await requireEditableLrc(dbPath, songId);

  let oldBuffer: Buffer;
  let oldStat;
  try {
    [oldBuffer, oldStat] = await Promise.all([readFile(textPath), stat(textPath)]);
  } catch {
    throw new LyricsTimelineServiceError('read-failed', '读取歌词源文件失败', 500);
  }

  if (computeFingerprint(oldBuffer) !== input.sourceFingerprint) {
    throw new LyricsTimelineServiceError('conflict', '歌词源文件已被外部修改，请重新加载后再保存', 409);
  }

  const hasGlobalOffset = typeof input.globalDeltaMs === 'number' && input.globalDeltaMs !== 0;
  const hasLineEdits = (input.lineEdits?.length ?? 0) > 0;
  if (!hasGlobalOffset && !hasLineEdits) {
    throw new LyricsTimelineServiceError('empty-edit', '没有可应用的歌词时间轴编辑', 400);
  }

  const newBuffer = applyLrcTimelineEdit(oldBuffer, {
    globalDeltaMs: input.globalDeltaMs,
    lineEdits: input.lineEdits
  });

  const oldText = oldBuffer.toString('utf8');
  const newText = newBuffer.toString('utf8');
  const beforeProjection = await buildLrcTextProjection({
    songId,
    lines: parseLrcWithStats(oldText, songId, { includeTitleLines: true }).lines
  });
  const afterProjection = await buildLrcTextProjection({
    songId,
    lines: parseLrcWithStats(newText, songId, { includeTitleLines: true }).lines
  });

  const oldSidecar = await readOldSidecar(textPath);
  try {
    await writeBufferAtomic(textPath, newBuffer, oldStat.mode);
  } catch {
    throw new LyricsTimelineServiceError('write-failed', '写入歌词源文件失败', 500);
  }

  let sidecar: LyricsTimelineSidecarResult;
  try {
    const retime = await retimeGrammarSidecarForTimelineEdit({
      textPath,
      beforeProjection,
      afterProjection
    });
    sidecar = toSidecarResult(retime);
  } catch (error) {
    sidecar = {
      status: 'failed',
      message: error instanceof Error ? error.message : '段落解析时间轴同步失败'
    };
  }

  lastUndoSnapshot = {
    songId,
    textPath,
    oldLrc: oldBuffer,
    oldSidecar: sidecar.status === 'retimed' ? oldSidecar : null,
    postSaveFingerprint: computeFingerprint(newBuffer),
    savedAt: Date.now()
  };

  return { songId, sidecar };
}

/**
 * 撤销当前会话内最近一次保存。只恢复保存前的 LRC 与（若确实被重投影的）sidecar。
 */
export async function undoLyricsFile(dbPath: string, songId: string): Promise<{ songId: string }> {
  if (!dbPath) {
    throw new LyricsTimelineServiceError('not-editable', '当前没有可编辑的本地歌曲', 409);
  }
  const normalizedSongId = songId.trim();
  const snapshot = lastUndoSnapshot;
  if (!snapshot || snapshot.songId !== normalizedSongId) {
    throw new LyricsTimelineServiceError('undo-unavailable', '没有可撤销的歌词时间轴保存', 409);
  }

  let currentBuffer: Buffer;
  try {
    currentBuffer = await readFile(snapshot.textPath);
  } catch {
    lastUndoSnapshot = null;
    throw new LyricsTimelineServiceError('undo-conflict', '歌词源文件已不可读，无法撤销', 409);
  }
  if (computeFingerprint(currentBuffer) !== snapshot.postSaveFingerprint) {
    lastUndoSnapshot = null;
    throw new LyricsTimelineServiceError('undo-conflict', '歌词源文件在保存后又被修改，无法安全撤销', 409);
  }

  try {
    await writeBufferAtomic(snapshot.textPath, snapshot.oldLrc);
    if (snapshot.oldSidecar) {
      await writeBufferAtomic(deriveGrammarSidecarPath(snapshot.textPath), snapshot.oldSidecar);
    }
  } catch {
    throw new LyricsTimelineServiceError('write-failed', '撤销写入失败', 500);
  }

  lastUndoSnapshot = null;
  return { songId: normalizedSongId };
}

/** 测试/诊断：清空模块级撤销快照。 */
export function clearLyricsTimelineUndoForTests(): void {
  lastUndoSnapshot = null;
}
