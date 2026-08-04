import type { JpNlpAnalyzer, Token } from "./index.js";
import { tokenizeFallback } from "./index.js";

// sudachi WASM package - the TokenizeMode is a numeric enum (A=0, B=1, C=2)
export const TOKENIZE_MODE_C = 2; // Named entity / longest segmentation

/**
 * Sudachi morpheme as returned by the WASM tokenize function.
 *
 * Note: sudachi WASM returns JSON with snake_case field names.
 */
export interface SudachiMorpheme {
  surface: string;
  /** Katakana pronunciation of the dictionary form. Always katakana for known words. */
  dictionary_form: string;
  /** Reading form (may contain kanji or normalized forms - unreliable for reading display). */
  reading_form: string;
  /** Normalized dictionary form (e.g. for verbs: the dictionary/lemma form). */
  normalized_form: string;
  /** Part-of-speech tags (array of strings, up to 6 levels). */
  poses: string[];
}

/**
 * Convert katakana reading to hiragana.
 */
function katakanaToHiragana(text: string): string {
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

/**
 * Map a Sudachi morpheme to our unified Token format.
 *
 * - `base` uses `normalized_form` (dictionary/lemma form, used for search matching)
 * - `reading` uses `dictionary_form` converted to hiragana (always katakana pronunciation for known words)
 * - `reading_form` is intentionally NOT used because it can contain kanji or normalized forms.
 */
export function mapSudachiMorpheme(morpheme: SudachiMorpheme): Token {
  const surface = morpheme.surface || "";
  const base =
    morpheme.normalized_form && morpheme.normalized_form !== "*"
      ? morpheme.normalized_form
      : surface;
  const pos = (morpheme.poses || [])
    .filter((p) => p && p !== "*")
    .join("-") || "unknown";
  const dictForm =
    morpheme.dictionary_form && morpheme.dictionary_form !== "*"
      ? morpheme.dictionary_form
      : undefined;
  const reading = dictForm ? katakanaToHiragana(dictForm) : undefined;

  return {
    surface,
    base,
    pos,
    reading,
  };
}

/**
 * Sudachi-based Japanese NLP analyzer.
 *
 * Uses the `sudachi` npm package (WASM bindings to sudachi.rs).
 * The dictionary is baked into the WASM binary — no external dict file needed.
 */
export class SudachiJpNlpAnalyzer implements JpNlpAnalyzer {
  private modulePromise: Promise<SudachiModule | null> | null = null;

  private async getModule(): Promise<SudachiModule | null> {
    if (!this.modulePromise) {
      this.modulePromise = this.initModule();
    }
    return this.modulePromise;
  }

  private async initModule(): Promise<SudachiModule | null> {
    try {
      console.log("正在加载 sudachi WASM 模块...");
      const mod = await import("sudachi");
      // Warm up the tokenizer
      mod.tokenize("test", TOKENIZE_MODE_C);
      console.log("sudachi WASM 模块加载完成");
      return mod;
    } catch (error) {
      console.warn("Failed to initialize Sudachi tokenizer:", error);
      return null;
    }
  }

  async analyze(text: string): Promise<Token[]> {
    const cleaned = text.trim();
    if (!cleaned) {
      return [];
    }

    const mod = await this.getModule();
    if (!mod) {
      return tokenizeFallback(text);
    }

    try {
      const resultJson = mod.tokenize(cleaned, TOKENIZE_MODE_C);
      const morphemes = JSON.parse(resultJson) as SudachiMorpheme[];
      const tokens = morphemes
        .map((m) => mapSudachiMorpheme(m))
        .filter((t) => t.surface.trim().length > 0);
      return tokens.length > 0 ? tokens : tokenizeFallback(text);
    } catch {
      return tokenizeFallback(text);
    }
  }

  async analyzeBatch(texts: string[]): Promise<Token[][]> {
    if (texts.length === 0) {
      return [];
    }

    const mod = await this.getModule();
    if (!mod) {
      return texts.map((text) => tokenizeFallback(text));
    }

    return texts.map((text) => {
      const cleaned = text.trim();
      if (!cleaned) {
        return [];
      }

      try {
        const resultJson = mod.tokenize(cleaned, TOKENIZE_MODE_C);
        const morphemes = JSON.parse(resultJson) as SudachiMorpheme[];
        const tokens = morphemes
          .map((m) => mapSudachiMorpheme(m))
          .filter((t) => t.surface.trim().length > 0);
        return tokens.length > 0 ? tokens : tokenizeFallback(text);
      } catch {
        return tokenizeFallback(text);
      }
    });
  }
}

/**
 * Minimal interface for the sudachi WASM module.
 */
export interface SudachiModule {
  tokenize(input: string, mode: number): string;
}
