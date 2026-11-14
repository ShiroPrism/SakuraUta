/**
 * Romaji (romanized Japanese) conversion utilities.
 *
 * These functions were extracted from apps/desktop/src/main-dev.ts
 * to keep core NLP logic in packages/jp-nlp.
 *
 * Uses wanakana for kana→romaji conversion.
 */

import { toRomaji as wanakanaToRomaji } from 'wanakana';

// Re-export for convenience
export { wanakanaToRomaji as toRomajiFromKana };

/**
 * A token with enough info for furigana/romaji display.
 */
export interface DisplayToken {
  surface: string;
  reading?: string;
}

/**
 * Convert katakana text to hiragana.
 */
export function toHiragana(text: string): string {
  return [...text]
    .map((char) => {
      const code = char.charCodeAt(0);
      if (code >= 0x30a1 && code <= 0x30f6) {
        return String.fromCharCode(code - 0x60);
      }
      return char;
    })
    .join('');
}

const SMALL_KANA_PATTERN = /[ゃゅょぁぃぅぇぉゎゕゖゝゞゟ]/;
const HIRAGANA_PATTERN = /[\u3041-\u309f]/;

/**
 * 文本是否含日文文字（假名 / 汉字）。
 *
 * 滚动歌词的罗马音行只对含日文的行有意义：纯拉丁 / 韩文行走到 wanakana 兜底时会被
 * 原样「转写」回来，表现为开启罗马音后原文被显示两遍（ADR-0033 的双口径不影响本判定）。
 */
const JAPANESE_SCRIPT_PATTERN = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

export function containsJapaneseScript(text: string): boolean {
  return JAPANESE_SCRIPT_PATTERN.test(text);
}

type RomajiUnit = { type: 'kana'; value: string } | { type: 'literal'; value: string };

function splitTextIntoRomajiUnits(text: string): RomajiUnit[] {
  const units: RomajiUnit[] = [];
  let literalBuffer = '';

  const flushLiteralBuffer = () => {
    const trimmed = literalBuffer.trim();
    if (trimmed) {
      units.push({ type: 'literal', value: trimmed });
    }
    literalBuffer = '';
  };

  for (const char of text) {
    if (/\s/u.test(char)) {
      flushLiteralBuffer();
      continue;
    }

    if (HIRAGANA_PATTERN.test(char)) {
      flushLiteralBuffer();

      const last = units[units.length - 1];
      if (SMALL_KANA_PATTERN.test(char) && last?.type === 'kana' && last.value !== 'っ') {
        last.value += char;
        continue;
      }

      units.push({ type: 'kana', value: char });
      continue;
    }

    literalBuffer += char;
  }

  flushLiteralBuffer();
  return units;
}

/**
 * Format a hiragana string as space-segmented romaji.
 * Example: "たべる" → "ta be ru"
 *
 * ⚠️ 这是**逐假名单位**（per-kana-unit）口径，服务**滚动歌词**的罗马音行（"当普通音乐软件
 * 的音调读音看"）。分词面板的句级串走 `buildPerTokenRomajiText`（**按分词**，两条口径
 * 刻意不同源，ADR-0033）。别为了"统一"顺手改本函数。
 */
export function formatKanaAsSpacedRomaji(kanaText: string): string | undefined {
  const normalizedKana = toHiragana(kanaText).trim();
  if (!normalizedKana) {
    return undefined;
  }

  const units = splitTextIntoRomajiUnits(normalizedKana);
  const romajiParts = units
    .map((unit, index) => {
      const chunk = unit.value;
      if (!chunk) {
        return '';
      }

      if (unit.type === 'literal') {
        return chunk;
      }

      if (chunk === 'っ') {
        const nextKana = units.slice(index + 1).find((candidate) => candidate.type === 'kana')?.value;
        const nextRomaji = nextKana ? wanakanaToRomaji(nextKana).trim() : '';
        const consonantCluster = nextRomaji.match(/^[^aeiou]+/i)?.[0] ?? '';
        return consonantCluster ? `'${consonantCluster}` : `'`;
      }

      return wanakanaToRomaji(chunk).trim();
    })
    .filter((part) => part.length > 0);

  return romajiParts.length > 0 ? romajiParts.join(' ') : undefined;
}

/**
 * 逐分词罗马音：每个 token 用**整词**转换（不做逐假名拆分），token 间以单个空格连接。
 * 例：「心配」「し」「て」→ "shinpai shi te"。
 *
 * ⚠️ 与 `formatKanaAsSpacedRomaji` 是**两条刻意不同的口径**（ADR-0033）：
 * 本函数服务分词面板的句级串（分词边界可读），后者服务滚动歌词的罗马音行（逐拍连读）。
 *
 * 无 reading 或非假名 token 的三分处理：
 *  ① 有 reading → 整词转换；
 *  ② 转换结果不含 [A-Za-z0-9]（纯标点等）→ 弃用该结果，退到词形；
 *  ③ 词形也不含 [A-Za-z0-9] → 跳过（不占位、不产生空空格）。
 */
export function buildPerTokenRomajiText(tokens: DisplayToken[]): string | undefined {
  const pieces: string[] = [];
  for (const token of tokens) {
    // ⚠️ 这里**刻意不做** `toHiragana`（与 `formatKanaAsSpacedRomaji` 的第一行相反），两个理由：
    // ① 必须与 token 卡片那行 `toRomajiFromKana(reading)` 逐字一致 —— 那条路径也不做
    //    toHiragana，做了就会让「句级串」与「卡片上的罗马音」在长音符处对不上；
    // ② wanakana 只在**片假名**阶段处理长音（`コーヒー` → `koohii`），先转平假名会退化成
    //    `ko-hi-`（`ー` 在平假名串里 wanakana 只能原样映射成 `-`）。
    const kana = (token.reading ?? token.surface ?? '').trim();
    const converted = kana ? wanakanaToRomaji(kana).trim() : '';
    const piece = /[A-Za-z0-9]/.test(converted) ? converted : (token.surface ?? '').trim();
    if (piece && /[A-Za-z0-9]/.test(piece)) {
      pieces.push(piece);
    }
  }
  return pieces.length > 0 ? pieces.join(' ') : undefined;
}

/**
 * Restore original Latin word spacing from the raw text into the romaji output.
 */
export function restoreLatinSpacingFromRawText(romajiText: string, rawText: string): string {
  const latinPhrases = rawText.match(/[A-Za-z]+(?:\s+[A-Za-z]+)*/g) ?? [];
  if (latinPhrases.length === 0) {
    return romajiText;
  }

  let restored = romajiText;
  for (const phrase of latinPhrases) {
    const compact = phrase.replace(/\s+/g, '');
    if (!compact) {
      continue;
    }

    const escaped = compact.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const compactPattern = new RegExp(escaped, 'gi');
    restored = restored.replace(compactPattern, phrase);
  }

  return restored;
}

/**
 * Build romaji text for a line of Japanese lyrics.
 *
 * Uses token readings when available, falling back to wanakana's toRomaji.
 * This replaces the old kuroshiro-based approach.
 */
export function buildRomajiText(rawText: string, tokens: DisplayToken[]): string | undefined {
  const normalized = rawText.trim();
  if (!normalized) {
    return undefined;
  }

  // Build a hiragana reading from tokens
  const readings = tokens
    .map((token) => {
      const reading = token.reading ? toHiragana(token.reading) : '';
      if (reading) {
        return reading;
      }
      // For tokens without reading (e.g., punctuation), just use the surface
      return token.surface ?? '';
    })
    .join('')
    .trim();

  if (!readings) {
    return undefined;
  }

  const romaji = formatKanaAsSpacedRomaji(readings);
  return romaji ? restoreLatinSpacingFromRawText(romaji, rawText) : undefined;
}
