/**
 * 字幕文件字节 → 文本。
 *
 * 真实 ASS 既有 UTF-8，也有 UTF-16 BOM；旧中文发布组还可能给 GB18030。
 * 解码必须在读文件边界完成，`parseSubtitle` 本身仍只吃字符串。
 */

import { TextDecoder } from 'node:util';

export type SubtitleEncoding = 'utf-8' | 'utf-16le' | 'utf-16be' | 'gb18030';

export interface DecodedSubtitle {
  text: string;
  encoding: SubtitleEncoding;
  /** 严格 UTF-8 失败后走了 GB18030 或 replacement 解码。 */
  usedFallback: boolean;
}

const ASS_STRUCTURE_REGEX = /^\s*\[(?:Script Info|Events|V4\+? Styles)\]/m;

function decode(buffer: Uint8Array, encoding: string, fatal = false): string {
  return new TextDecoder(encoding, { fatal }).decode(buffer);
}

function hasAssStructure(text: string): boolean {
  return ASS_STRUCTURE_REGEX.test(text);
}

export function decodeSubtitleBuffer(buffer: Uint8Array): DecodedSubtitle {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return { text: decode(buffer, 'utf-8'), encoding: 'utf-8', usedFallback: false };
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return { text: decode(buffer, 'utf-16le'), encoding: 'utf-16le', usedFallback: false };
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    return { text: decode(buffer, 'utf-16be'), encoding: 'utf-16be', usedFallback: false };
  }

  try {
    return { text: decode(buffer, 'utf-8', true), encoding: 'utf-8', usedFallback: false };
  } catch {
    const gb18030 = decode(buffer, 'gb18030');
    if (hasAssStructure(gb18030)) {
      return { text: gb18030, encoding: 'gb18030', usedFallback: true };
    }
    return { text: decode(buffer, 'utf-8'), encoding: 'utf-8', usedFallback: true };
  }
}
