/**
 * Furigana (ruby annotation) HTML generation.
 *
 * These functions were extracted from apps/desktop/src/main-dev.ts.
 * They build <ruby> HTML markup for Japanese text with reading annotations.
 */

import type { DisplayToken } from './romaji.js';
import { toHiragana } from './romaji.js';

/**
 * Check if text contains kanji (Chinese characters used in Japanese).
 */
export function containsKanji(text: string): boolean {
  return /[\p{Script=Han}]/u.test(text);
}

export function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Build HTML with <ruby> annotations for furigana display.
 *
 * Each kanji-containing token gets a <ruby> element showing its reading,
 * while non-kanji tokens are rendered as plain text.
 */
export function buildFuriganaHtml(rawText: string, tokens: DisplayToken[]): string {
  if (!rawText.trim() || tokens.length === 0) {
    return escapeHtml(rawText);
  }

  let cursor = 0;
  let html = '';

  for (const token of tokens) {
    const surface = token.surface;
    if (!surface) {
      continue;
    }

    const at = rawText.indexOf(surface, cursor);
    if (at < 0) {
      continue;
    }

    // Add any text between previous token and this one
    if (at > cursor) {
      html += escapeHtml(rawText.slice(cursor, at));
    }

    const hasKanji = /[\p{Script=Han}]/u.test(surface);
    const readingRaw = token.reading?.trim() ?? '';
    // 只有日语假名读音才走片假名→平假名转换；中文拼音绝不进 toHiragana。
    const reading = readingRaw ? (/[\u3040-\u30FF]/u.test(readingRaw) ? toHiragana(readingRaw) : readingRaw) : '';

    if (hasKanji && reading) {
      html += `<ruby>${escapeHtml(surface)}<rt>${escapeHtml(reading)}</rt></ruby>`;
    } else {
      html += escapeHtml(surface);
    }

    cursor = at + surface.length;
  }

  // Add any remaining text after the last token
  if (cursor < rawText.length) {
    html += escapeHtml(rawText.slice(cursor));
  }

  return html || escapeHtml(rawText);
}
