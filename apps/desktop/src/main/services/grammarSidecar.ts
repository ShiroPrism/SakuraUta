import { constants as fsConstants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import path from 'node:path';
import { TextDecoder } from 'node:util';

import {
  anchorGrammarAnalysisToLrc,
  buildLrcContentProjection,
  grammarInvalid,
  isRemoteSongId,
  isVideoSongId,
  validateGrammarAnalysisV3,
  type GrammarAlignment,
  type GrammarContentProjection,
  type GrammarSidecarInvalidCode,
  type GrammarSidecarResult,
  type HydratedGrammarAnalysisV3
} from '@okashi/core';
import { parseLrcWithStats } from '@okashi/lyric-parser';

import { resolveSongMediaKind, resolveTextPath } from './fileResolver.js';

/** Sidecar 是用户生成的文本文件；这两个上限防止单个歌曲请求把主进程内存打满。 */
export const MAX_GRAMMAR_SIDECAR_BYTES = 2 * 1024 * 1024;
export const MAX_GRAMMAR_LRC_BYTES = 4 * 1024 * 1024;

const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true });

function stripUtf8Bom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

async function readBoundedUtf8File(
  filePath: string,
  maxBytes: number,
  options?: { rejectSymlink?: boolean }
): Promise<{ ok: true; text: string } | { ok: false; code: 'too-large' | 'invalid-utf8' | 'unreadable' | 'symlink' }> {
  let handle;
  try {
    handle = await open(filePath, fsConstants.O_RDONLY);
    if (options?.rejectSymlink) {
      const pathStat = await lstat(filePath);
      if (pathStat.isSymbolicLink()) {
        return { ok: false, code: 'symlink' };
      }
    }
    const fileStat = await handle.stat();
    if (!fileStat.isFile()) {
      return { ok: false, code: 'unreadable' };
    }
    if (fileStat.size > maxBytes) {
      return { ok: false, code: 'too-large' };
    }

    const buffer = Buffer.allocUnsafe(fileStat.size);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (bytesRead === 0) {
        break;
      }
      offset += bytesRead;
    }

    // 文件在 stat 与 read 之间增长时不允许读到一个被截断的前缀。
    if (offset === buffer.length) {
      const extra = Buffer.allocUnsafe(1);
      const { bytesRead } = await handle.read(extra, 0, 1, offset);
      if (bytesRead > 0) {
        return { ok: false, code: 'too-large' };
      }
    }

    try {
      return { ok: true, text: stripUtf8Bom(UTF8_DECODER.decode(buffer.subarray(0, offset))) };
    } catch {
      return { ok: false, code: 'invalid-utf8' };
    }
  } catch {
    return { ok: false, code: 'unreadable' };
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

export function deriveGrammarSidecarPath(textPath: string): string {
  const extension = path.extname(textPath);
  return path.join(path.dirname(textPath), `${path.basename(textPath, extension)}.json`);
}

function samePath(left: string, right: string): boolean {
  const normalize = (value: string): string => {
    const resolved = path.resolve(value);
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  return normalize(left) === normalize(right);
}

interface ReadGrammarSidecarOptions {
  dbPath: string;
  songId: string;
  resolveMediaKind?: (dbPath: string, songId: string) => 'audio' | 'video';
  resolveText?: (dbPath: string, songId: string) => Promise<string | null>;
}

type GrammarSidecarDocumentReadResult =
  | {
      status: 'ready';
      alignment: GrammarAlignment;
      contentHash: string;
      matchedLineCount: number;
      totalLineCount: number;
      unmatchedLineCount: number;
      analysis: HydratedGrammarAnalysisV3;
    }
  | { status: 'missing' }
  | { status: 'invalid'; code: GrammarSidecarInvalidCode }
  | { status: 'unmatched'; expected: string; actual: string };

/**
 * 只读读取、校验并锚定与 LRC 同目录同 basename 的 Schema v3 sidecar 文档。
 *
 * 桌面端严禁写回 sidecar 文件；时间轴始终仅按正文在内存中注入。
 */
async function readGrammarSidecarDocument(
  textPath: string,
  projection: GrammarContentProjection
): Promise<GrammarSidecarDocumentReadResult> {
  const sidecarPath = deriveGrammarSidecarPath(textPath);
  let sidecarStat;
  try {
    sidecarStat = await lstat(sidecarPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { status: 'missing' };
    }
    return { status: 'invalid', code: 'sidecar-unreadable' };
  }

  if (sidecarStat.isSymbolicLink()) {
    return { status: 'invalid', code: 'sidecar-symlink' };
  }
  if (!sidecarStat.isFile()) {
    return { status: 'invalid', code: 'sidecar-unreadable' };
  }

  try {
    const textRealPath = await realpath(textPath);
    const sidecarRealPath = await realpath(sidecarPath);
    if (!samePath(path.dirname(sidecarRealPath), path.dirname(textRealPath))) {
      return { status: 'invalid', code: 'sidecar-escaped' };
    }
  } catch {
    return { status: 'invalid', code: 'sidecar-unreadable' };
  }

  const sidecarRead = await readBoundedUtf8File(sidecarPath, MAX_GRAMMAR_SIDECAR_BYTES, {
    rejectSymlink: true
  });
  if (!sidecarRead.ok) {
    return {
      status: 'invalid',
      code:
        sidecarRead.code === 'too-large'
          ? 'sidecar-too-large'
          : sidecarRead.code === 'invalid-utf8'
            ? 'sidecar-invalid-utf8'
            : sidecarRead.code === 'symlink'
              ? 'sidecar-symlink'
              : 'sidecar-unreadable'
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(sidecarRead.text);
  } catch {
    return { status: 'invalid', code: 'json-parse' };
  }

  if (
    typeof parsed === 'object' &&
    parsed !== null &&
    !Array.isArray(parsed) &&
    ((parsed as Record<string, unknown>).schemaVersion === 1 || (parsed as Record<string, unknown>).schemaVersion === 2)
  ) {
    return { status: 'invalid', code: 'unsupported-schema-version' };
  }

  const schemaResult = validateGrammarAnalysisV3(parsed);
  if (!schemaResult.ok) {
    return { status: 'invalid', code: 'schema-invalid' };
  }

  const anchored = await anchorGrammarAnalysisToLrc({
    analysis: schemaResult.value,
    projection
  });
  if (anchored.status === 'ready') {
    return {
      status: 'ready',
      alignment: anchored.alignment,
      contentHash: anchored.contentHash,
      matchedLineCount: anchored.matchedLineCount,
      totalLineCount: anchored.totalLineCount,
      unmatchedLineCount: anchored.unmatchedLineCount,
      analysis: anchored.analysis
    };
  }
  if (anchored.status === 'unmatched') {
    return anchored;
  }
  return { status: 'invalid', code: anchored.code };
}

/**
 * 读取并验证与本地 `.lrc` 同目录同 basename 的语法 sidecar（只读）。
 *
 * 文件系统读取、Schema v3 校验、LRC 纯正文投影与锚定都在本服务内；HTTP handler 只映射状态。
 */
export async function readGrammarSidecar(options: ReadGrammarSidecarOptions): Promise<GrammarSidecarResult> {
  const { dbPath, songId } = options;
  if (isRemoteSongId(songId)) {
    return { status: 'unsupported', reason: 'remote' };
  }
  if (isVideoSongId(songId)) {
    return { status: 'unsupported', reason: 'video' };
  }
  if (!dbPath || !songId.trim()) {
    return { status: 'unsupported', reason: 'non-lrc' };
  }

  const resolveMediaKind = options.resolveMediaKind ?? resolveSongMediaKind;
  const resolveText = options.resolveText ?? resolveTextPath;
  if (resolveMediaKind(dbPath, songId) === 'video') {
    return { status: 'unsupported', reason: 'video' };
  }

  const textPath = await resolveText(dbPath, songId);
  if (!textPath || path.extname(textPath).toLowerCase() !== '.lrc') {
    return { status: 'unsupported', reason: 'non-lrc' };
  }

  const lrcRead = await readBoundedUtf8File(textPath, MAX_GRAMMAR_LRC_BYTES);
  if (!lrcRead.ok) {
    return grammarInvalid(
      lrcRead.code === 'too-large'
        ? 'lrc-too-large'
        : lrcRead.code === 'invalid-utf8'
          ? 'lrc-invalid-utf8'
          : 'lrc-unreadable'
    );
  }

  const projection = await buildLrcContentProjection(parseLrcWithStats(lrcRead.text, songId).lines);
  if (projection.lineCount === 0) {
    return { status: 'missing', contentHash: projection.contentHash };
  }

  const documentResult = await readGrammarSidecarDocument(textPath, projection);
  switch (documentResult.status) {
    case 'ready':
      return {
        status: 'ready',
        contentHash: documentResult.contentHash,
        alignment: documentResult.alignment,
        matchedLineCount: documentResult.matchedLineCount,
        totalLineCount: documentResult.totalLineCount,
        unmatchedLineCount: documentResult.unmatchedLineCount,
        analysis: documentResult.analysis
      };
    case 'missing':
      return { status: 'missing', contentHash: projection.contentHash };
    case 'invalid':
      return grammarInvalid(documentResult.code);
    case 'unmatched':
      return documentResult;
  }
}
