import { createHash } from 'node:crypto';
import { chmod, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  formatCanonicalNeteaseSongUrl,
  formatCanonicalYoutubeUrl,
  isAudioLyricSourcePath,
  isRemoteSongId,
  isSutaBundlePath,
  normalizeNeteaseSongId,
  parseSutaContainer,
  serializeSutaBundle
} from '@okashi/core';
import { applyLrcTimelineEdit, normalizeYoutubeVideoId } from '@okashi/lyric-parser';
import type { LyricsAudioSourcesEditRequest, LyricsTimelineEditRequest } from '@shared/types/lyrics.js';

import { resolveAudioSource, resolveSongMediaKind, resolveTextPath } from './fileResolver.js';
import { LyricsTimelineServiceError } from './lyricsTimelineErrors.js';

interface TimelineUndoSnapshot {
  songId: string;
  textPath: string;
  oldLrc: Buffer;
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
  if (!textPath || !isAudioLyricSourcePath(textPath)) {
    throw new LyricsTimelineServiceError('not-editable', '只有本地 LRC 或 .suta 歌词学习包支持时间轴编辑', 409);
  }
  return textPath;
}

export interface LyricsFileEditResult {
  songId: string;
}

/**
 * 本地 LRC / `.suta` 学习包时间轴写入的文件层（ADR-0069 / ADR-0078 / ADR-0079）。
 * `.suta` 场景只原子更新内嵌 `lrc` 行数组，原封不动保留 `grammar`。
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

  let newBuffer: Buffer;
  if (isSutaBundlePath(textPath)) {
    let rawText: string;
    try {
      rawText = new TextDecoder('utf-8', { fatal: true }).decode(oldBuffer);
    } catch {
      throw new LyricsTimelineServiceError('read-failed', '读取 .suta 歌词学习包失败', 500);
    }
    const container = parseSutaContainer(rawText);
    if (!container.ok) {
      throw new LyricsTimelineServiceError('read-failed', '读取 .suta 歌词学习包失败', 500);
    }
    const rawAudioSources = container.rawAudioSources;
    const lrcBuffer = Buffer.from(container.lrcLines.join('\n'), 'utf8');
    const editedLrcBuffer = applyLrcTimelineEdit(lrcBuffer, {
      globalDeltaMs: input.globalDeltaMs,
      lineEdits: input.lineEdits
    });
    const editedLines = editedLrcBuffer.toString('utf8').split('\n');
    newBuffer = Buffer.from(
      serializeSutaBundle({
        ...(rawAudioSources ? { audioSources: rawAudioSources } : {}),
        lrc: editedLines,
        grammar: container.rawGrammar
      }),
      'utf8'
    );
  } else {
    newBuffer = applyLrcTimelineEdit(oldBuffer, {
      globalDeltaMs: input.globalDeltaMs,
      lineEdits: input.lineEdits
    });
  }

  try {
    await writeBufferAtomic(textPath, newBuffer, oldStat.mode);
  } catch {
    throw new LyricsTimelineServiceError('write-failed', '写入歌词源文件失败', 500);
  }

  lastUndoSnapshot = {
    songId,
    textPath,
    oldLrc: oldBuffer,
    postSaveFingerprint: computeFingerprint(newBuffer),
    savedAt: Date.now()
  };

  return { songId };
}

function normalizeSourceEntries(
  raw: readonly string[],
  normalize: (value: string) => string | null,
  format: (id: string) => string,
  label: string
): string[] {
  const out: string[] = [];
  for (const entry of raw) {
    const trimmed = entry.trim();
    if (!trimmed) {
      continue;
    }
    const id = normalize(trimmed);
    if (!id) {
      throw new LyricsTimelineServiceError('invalid-source', `无效的${label}链接：${trimmed}`, 400);
    }
    const canonical = format(id);
    if (!out.includes(canonical)) {
      out.push(canonical);
    }
  }
  return out;
}

/**
 * 编辑 `.suta` 学习包的 `audioSources` 外链（网易云 / YouTube）。
 * 只原子改写顶层 `audioSources`，原样保留 `lrc` 与 `grammar`；其它平台键原样保留。
 */
export async function editSutaAudioSources(
  dbPath: string,
  input: LyricsAudioSourcesEditRequest
): Promise<LyricsFileEditResult> {
  const songId = input.songId.trim();
  if (!dbPath || !songId) {
    throw new LyricsTimelineServiceError('not-editable', '当前没有可编辑的本地歌曲', 409);
  }
  const textPath = await requireEditableLrc(dbPath, songId);
  if (!isSutaBundlePath(textPath)) {
    throw new LyricsTimelineServiceError('not-editable', '只有 .suta 歌词学习包支持编辑外链', 409);
  }

  const netease = normalizeSourceEntries(
    input.netease,
    normalizeNeteaseSongId,
    formatCanonicalNeteaseSongUrl,
    '网易云'
  );
  const youtube = normalizeSourceEntries(input.youtube, normalizeYoutubeVideoId, formatCanonicalYoutubeUrl, 'YouTube');

  // 无本地音频的外链曲目必须至少保留一个有效外链，否则扫描会把它当孤儿歌词丢弃。
  const audio = await resolveAudioSource(dbPath, songId);
  if (audio?.kind === 'external' && netease.length === 0 && youtube.length === 0) {
    throw new LyricsTimelineServiceError('invalid-source', '该曲目没有本地音频，至少需要保留一个外链', 400);
  }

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

  let rawText: string;
  try {
    rawText = new TextDecoder('utf-8', { fatal: true }).decode(oldBuffer);
  } catch {
    throw new LyricsTimelineServiceError('read-failed', '读取 .suta 歌词学习包失败', 500);
  }
  const container = parseSutaContainer(rawText);
  if (!container.ok) {
    throw new LyricsTimelineServiceError('read-failed', '读取 .suta 歌词学习包失败', 500);
  }

  const nextSources: Record<string, string[]> = { ...(container.rawAudioSources ?? {}) };
  delete nextSources.netease;
  delete nextSources.youtube;
  const ordered: Record<string, string[]> = {
    ...(netease.length > 0 ? { netease } : {}),
    ...(youtube.length > 0 ? { youtube } : {}),
    ...nextSources
  };

  const newBuffer = Buffer.from(
    serializeSutaBundle({
      ...(Object.keys(ordered).length > 0 ? { audioSources: ordered } : {}),
      lrc: container.lrcLines,
      grammar: container.rawGrammar
    }),
    'utf8'
  );

  try {
    await writeBufferAtomic(textPath, newBuffer, oldStat.mode);
  } catch {
    throw new LyricsTimelineServiceError('write-failed', '写入歌词源文件失败', 500);
  }
  // 外链保存不进入时间轴撤销栈：旧快照的指纹已失效，必须丢弃以免误撤销。
  lastUndoSnapshot = null;
  return { songId };
}

/**
 * 撤销当前会话内最近一次 LRC 时间轴保存。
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
