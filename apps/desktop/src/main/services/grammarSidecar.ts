import { constants as fsConstants } from 'node:fs';
import { lstat, open, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { TextDecoder } from 'node:util';

import {
  buildLrcTextProjection,
  grammarInvalid,
  isRemoteSongId,
  isVideoSongId,
  reanchorGrammarAnalysisAgainstProjection,
  retimeGrammarAnalysisForTimelineEdit,
  validateGrammarAnalysisAgainstProjection,
  validateGrammarAnalysisV2,
  type GrammarAlignment,
  type GrammarAnalysisV2,
  type GrammarSidecarInvalidCode,
  type GrammarSidecarResult,
  type GrammarSourceProjection
} from '@okashi/core';
import { parseLrcWithStats } from '@okashi/lyric-parser';

import { resolveSongMediaKind, resolveTextPath } from './fileResolver.js';

/** Sidecar 是用户生成的文本文件；这两个上限防止单个歌曲请求把主进程内存打满。 */
export const MAX_GRAMMAR_SIDECAR_BYTES = 2 * 1024 * 1024;
export const MAX_GRAMMAR_LRC_BYTES = 4 * 1024 * 1024;
const LEGACY_GRAMMAR_SCHEMA_VERSION = 1;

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

interface GrammarSidecarDocument {
  sidecarPath: string;
  rawText: string;
  analysis: GrammarAnalysisV2;
}

type GrammarSidecarDocumentReadResult =
  | { status: 'ready'; alignment: GrammarAlignment; document: GrammarSidecarDocument }
  | { status: 'missing' }
  | { status: 'invalid'; code: GrammarSidecarInvalidCode }
  | { status: 'unmatched'; expected: string; actual: string };

/**
 * 读取并验证与 LRC 同目录同 basename 的 sidecar 文档。
 *
 * 调用方提供投影，避免读路径与重投影路径各自解析一次 LRC。路径安全、大小、UTF-8、
 * JSON、Schema 与引用校验都只在这里一份。
 */
async function readGrammarSidecarDocument(
  textPath: string,
  projection: GrammarSourceProjection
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
    (parsed as Record<string, unknown>).schemaVersion === LEGACY_GRAMMAR_SCHEMA_VERSION
  ) {
    return { status: 'invalid', code: 'unsupported-schema-version' };
  }

  const schemaResult = validateGrammarAnalysisV2(parsed);
  if (!schemaResult.ok) {
    return { status: 'invalid', code: 'schema-invalid' };
  }

  const projectionResult = await validateGrammarAnalysisAgainstProjection({
    analysis: schemaResult.value,
    projection,
    lrcFile: path.basename(textPath)
  });
  if (projectionResult.status === 'stale') {
    const reanchored = await reanchorGrammarAnalysisAgainstProjection({
      analysis: schemaResult.value,
      projection,
      lrcFile: path.basename(textPath)
    });
    if (reanchored.status === 'ready') {
      return {
        status: 'ready',
        alignment: reanchored.alignment,
        document: {
          sidecarPath,
          rawText: sidecarRead.text,
          analysis: reanchored.analysis
        }
      };
    }
    if (reanchored.status === 'unmatched') {
      return reanchored;
    }
    return { status: 'invalid', code: reanchored.code };
  }
  if (projectionResult.status === 'invalid') {
    return { status: 'invalid', code: projectionResult.code };
  }

  return {
    status: 'ready',
    alignment: 'exact',
    document: {
      sidecarPath,
      rawText: sidecarRead.text,
      analysis: schemaResult.value
    }
  };
}

/**
 * 读取并验证与本地 `.lrc` 同目录同 basename 的语法 sidecar。
 *
 * 文件系统读取、Schema 校验、LRC 投影与引用校验都在本服务内；HTTP handler 只映射状态。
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

  const projection = await buildLrcTextProjection({
    songId,
    lines: parseLrcWithStats(lrcRead.text, songId, { includeTitleLines: true }).lines
  });

  const documentResult = await readGrammarSidecarDocument(textPath, projection);
  switch (documentResult.status) {
    case 'ready':
      return {
        status: 'ready',
        projectionHash: projection.lrcProjectionHash,
        alignment: documentResult.alignment,
        analysis: documentResult.document.analysis
      };
    case 'missing':
      return { status: 'missing', projectionHash: projection.lrcProjectionHash };
    case 'invalid':
      return grammarInvalid(documentResult.code);
    case 'unmatched':
      return documentResult;
  }
}

export type GrammarSidecarRetimeResult =
  | { status: 'retimed'; projectionHash: string }
  | { status: 'skipped'; reason: string }
  | { status: 'failed'; message: string };

/**
 * 源文件时间轴编辑后的 sidecar 时间戳-only 重投影（ADR-0069）。
 *
 * 只有旧 sidecar 对旧投影为 `ready`、且新旧投影只差时间时才写回；任何无法证明只改时间的
 * 情况都返回 `skipped`，让调用方保留旧 JSON，由下次读取按正文重锚。
 */
export async function retimeGrammarSidecarForTimelineEdit(options: {
  textPath: string;
  beforeProjection: GrammarSourceProjection;
  afterProjection: GrammarSourceProjection;
}): Promise<GrammarSidecarRetimeResult> {
  const documentResult = await readGrammarSidecarDocument(options.textPath, options.beforeProjection);
  if (documentResult.status !== 'ready') {
    return {
      status: 'skipped',
      reason: documentResult.status === 'invalid' ? documentResult.code : documentResult.status
    };
  }
  if (documentResult.alignment === 'partial' || !hasFullLineCoverage(documentResult.document.analysis)) {
    return { status: 'skipped', reason: 'partial' };
  }

  const retimed = await retimeGrammarAnalysisForTimelineEdit({
    analysis: documentResult.document.analysis,
    beforeProjection: options.beforeProjection,
    afterProjection: options.afterProjection
  });
  if (retimed.status === 'refused') {
    return { status: 'skipped', reason: retimed.reason };
  }

  const serialized = serializeGrammarSidecar(documentResult.document.rawText, retimed.analysis);
  try {
    await writeFileAtomic(documentResult.document.sidecarPath, serialized);
  } catch (error) {
    return {
      status: 'failed',
      message: error instanceof Error ? error.message : '语法分析文件写入失败'
    };
  }

  const verify = await readGrammarSidecarDocument(options.textPath, options.afterProjection);
  if (verify.status !== 'ready' || verify.alignment !== 'exact') {
    // 极少数情况下序列化后的文件未通过复核：恢复旧字节，宁可保留旧文件也不留半份新内容。
    try {
      await writeFileAtomic(documentResult.document.sidecarPath, documentResult.document.rawText);
    } catch {
      // 恢复失败时保留错误，由调用方展示。
    }
    return { status: 'failed', message: '重投影后的语法分析文件校验失败' };
  }

  return {
    status: 'retimed',
    projectionHash: verify.document.analysis.source.lrcProjectionHash
  };
}

function hasFullLineCoverage(analysis: GrammarAnalysisV2): boolean {
  const covered = new Set(analysis.blocks.flatMap((block) => block.lineIds));
  return analysis.lines.every((line) => covered.has(line.lineId));
}

function detectJsonIndent(rawText: string): string {
  const match = rawText.match(/\n([ \t]+)"/);
  return match?.[1] ?? '  ';
}

function serializeGrammarSidecar(rawText: string, analysis: GrammarAnalysisV2): string {
  const indent = detectJsonIndent(rawText);
  const serialized = JSON.stringify(analysis, null, indent);
  return rawText.endsWith('\n') ? `${serialized}\n` : serialized;
}

async function writeFileAtomic(filePath: string, data: string): Promise<void> {
  const tempPath = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`);
  try {
    await writeFile(tempPath, data, 'utf8');
    await rename(tempPath, filePath);
  } catch (error) {
    await unlink(tempPath).catch(() => undefined);
    throw error;
  }
}
