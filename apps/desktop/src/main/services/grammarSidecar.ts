import { constants as fsConstants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import path from 'node:path';
import { TextDecoder } from 'node:util';

import {
  MAX_SUTA_BUNDLE_BYTES,
  anchorGrammarAnalysisToLrc,
  buildLrcContentProjection,
  grammarInvalid,
  isRemoteSongId,
  isSutaBundlePath,
  isVideoSongId,
  parseSutaContainer,
  validateGrammarAnalysisV3,
  type GrammarSidecarResult
} from '@okashi/core';
import { parseLrcWithStats } from '@okashi/lyric-parser';

import { resolveSongMediaKind, resolveTextPath } from './fileResolver.js';

/** 单独 `.lrc` 歌词用于计算 contentHash 时的读取上限。 */
export const MAX_GRAMMAR_LRC_BYTES = 4 * 1024 * 1024;
export { MAX_SUTA_BUNDLE_BYTES };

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
    if (options?.rejectSymlink) {
      const pathStat = await lstat(filePath);
      if (pathStat.isSymbolicLink()) {
        return { ok: false, code: 'symlink' };
      }
      if (!pathStat.isFile()) {
        return { ok: false, code: 'unreadable' };
      }
    }
    handle = await open(filePath, fsConstants.O_RDONLY);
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

interface ReadGrammarSidecarOptions {
  dbPath: string;
  songId: string;
  resolveMediaKind?: (dbPath: string, songId: string) => 'audio' | 'video';
  resolveText?: (dbPath: string, songId: string) => Promise<string | null>;
}

/**
 * 从本地 `.suta` 歌词学习包读取、校验并按正文锚定内嵌 Schema v3 语法分析（只读）。
 *
 * ADR-0079 起独立 `.json` Sidecar 已退场：普通 `.lrc` 曲目直接返回 `missing`，不再查找旁侧 `.json`。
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
  if (!textPath) {
    return { status: 'unsupported', reason: 'non-lrc' };
  }

  const ext = path.extname(textPath).toLowerCase();
  if (ext === '.lrc') {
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
    return { status: 'missing', contentHash: projection.contentHash };
  }

  if (!isSutaBundlePath(textPath)) {
    return { status: 'unsupported', reason: 'non-lrc' };
  }

  const bundleRead = await readBoundedUtf8File(textPath, MAX_SUTA_BUNDLE_BYTES, {
    rejectSymlink: true
  });
  if (!bundleRead.ok) {
    return grammarInvalid(
      bundleRead.code === 'too-large'
        ? 'sidecar-too-large'
        : bundleRead.code === 'invalid-utf8'
          ? 'sidecar-invalid-utf8'
          : bundleRead.code === 'symlink'
            ? 'sidecar-symlink'
            : 'sidecar-unreadable'
    );
  }

  const container = parseSutaContainer(bundleRead.text);
  if (!container.ok) {
    return grammarInvalid(container.code);
  }

  const projection = await buildLrcContentProjection(parseLrcWithStats(container.lrcText, songId).lines);
  if (projection.lineCount === 0) {
    return { status: 'missing', contentHash: projection.contentHash };
  }

  const rawGrammar = container.rawGrammar;
  if (
    typeof rawGrammar === 'object' &&
    rawGrammar !== null &&
    !Array.isArray(rawGrammar) &&
    ((rawGrammar as Record<string, unknown>).schemaVersion === 1 ||
      (rawGrammar as Record<string, unknown>).schemaVersion === 2)
  ) {
    return grammarInvalid('unsupported-schema-version');
  }

  const schemaResult = validateGrammarAnalysisV3(rawGrammar);
  if (!schemaResult.ok) {
    return grammarInvalid('schema-invalid');
  }

  const anchored = await anchorGrammarAnalysisToLrc({
    analysis: schemaResult.value,
    projection
  });
  if (anchored.status === 'ready') {
    return {
      status: 'ready',
      contentHash: anchored.contentHash,
      alignment: anchored.alignment,
      matchedLineCount: anchored.matchedLineCount,
      totalLineCount: anchored.totalLineCount,
      unmatchedLineCount: anchored.unmatchedLineCount,
      analysis: anchored.analysis
    };
  }
  if (anchored.status === 'unmatched') {
    return anchored;
  }
  return grammarInvalid(anchored.code);
}
