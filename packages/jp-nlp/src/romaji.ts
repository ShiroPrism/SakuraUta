/**
 * Romaji (romanized Japanese) conversion utilities.
 *
 * These functions were extracted from apps/desktop/src/main-dev.ts
 * to keep core NLP logic in packages/jp-nlp.
 *
 * Uses wanakana for kana→romaji conversion.
 */

import { toRomaji as wanakanaToRomaji } from "wanakana";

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
    .join("");
}

const SMALL_KANA_PATTERN = /[ゃゅょぁぃぅぇぉゎゕゖゝゞゟ]/;
const HIRAGANA_PATTERN = /[\u3041-\u309f]/;

type RomajiUnit =
  | { type: "kana"; value: string }
  | { type: "literal"; value: string };

function splitTextIntoRomajiUnits(text: string): RomajiUnit[] {
  const units: RomajiUnit[] = [];
  let literalBuffer = "";

  const flushLiteralBuffer = () => {
    const trimmed = literalBuffer.trim();
    if (trimmed) {
      units.push({ type: "literal", value: trimmed });
    }
    literalBuffer = "";
  };

  for (const char of text) {
    if (/\s/u.test(char)) {
      flushLiteralBuffer();
      continue;
    }

    if (HIRAGANA_PATTERN.test(char)) {
      flushLiteralBuffer();

      const last = units[units.length - 1];
      if (
        SMALL_KANA_PATTERN.test(char) &&
        last?.type === "kana" &&
        last.value !== "っ"
      ) {
        last.value += char;
        continue;
      }

      units.push({ type: "kana", value: char });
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
        return "";
      }

      if (unit.type === "literal") {
        return chunk;
      }

      if (chunk === "っ") {
        const nextKana = units
          .slice(index + 1)
          .find((candidate) => candidate.type === "kana")?.value;
        const nextRomaji = nextKana ? wanakanaToRomaji(nextKana).trim() : "";
        const consonantCluster =
          nextRomaji.match(/^[^aeiou]+/i)?.[0] ?? "";
        return consonantCluster ? `'${consonantCluster}` : `'`;
      }

      return wanakanaToRomaji(chunk).trim();
    })
    .filter((part) => part.length > 0);

  return romajiParts.length > 0 ? romajiParts.join(" ") : undefined;
}

/**
 * Restore original Latin word spacing from the raw text into the romaji output.
 */
export function restoreLatinSpacingFromRawText(
  romajiText: string,
  rawText: string
): string {
  const latinPhrases = rawText.match(/[A-Za-z]+(?:\s+[A-Za-z]+)*/g) ?? [];
  if (latinPhrases.length === 0) {
    return romajiText;
  }

  let restored = romajiText;
  for (const phrase of latinPhrases) {
    const compact = phrase.replace(/\s+/g, "");
    if (!compact) {
      continue;
    }

    const escaped = compact.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const compactPattern = new RegExp(escaped, "gi");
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
export function buildRomajiText(
  rawText: string,
  tokens: DisplayToken[]
): string | undefined {
  const normalized = rawText.trim();
  if (!normalized) {
    return undefined;
  }

  // Build a hiragana reading from tokens
  const readings = tokens
    .map((token) => {
      const reading = token.reading ? toHiragana(token.reading) : "";
      if (reading) {
        return reading;
      }
      // For tokens without reading (e.g., punctuation), just use the surface
      return token.surface ?? "";
    })
    .join("")
    .trim();

  if (!readings) {
    return undefined;
  }

  const romaji = formatKanaAsSpacedRomaji(readings);
  return romaji ? restoreLatinSpacingFromRawText(romaji, rawText) : undefined;
}
