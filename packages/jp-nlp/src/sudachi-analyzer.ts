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
 * sudachi-wasm 每次 tokenize 调用有 ~200-400ms 固定开销（与文本长度几乎无关，
 * 见 ADR-0007）。批量分词把多行歌词用 \n 拼成一次调用摊薄开销：
 * \n 在分词结果中稳定作为独立 token 出现，可据此拆回逐行结果。
 */
export const BATCH_LINE_LIMIT = 1000;

function mapLineMorphemes(morphemes: SudachiMorpheme[], lineCount: number): Token[][] | null {
  const lineTokens: Token[][] = Array.from({ length: lineCount }, () => []);
  let cursor = 0;

  for (const morpheme of morphemes) {
    const surface = morpheme.surface || "";
    if (surface.includes("\n")) {
      // \n 应独立成 token；若与其他字符合并（跨行 token），放弃批量拆分。
      const parts = surface.split("\n");
      if (parts.some((part, partIndex) => part.length > 0 && partIndex < parts.length - 1)) {
        return null;
      }
      if (parts[parts.length - 1].length > 0) {
        return null;
      }
      cursor += parts.length - 1;
      if (cursor >= lineCount) {
        return null;
      }
      continue;
    }

    lineTokens[cursor].push(mapSudachiMorpheme(morpheme));
  }

  if (cursor !== lineCount - 1) {
    return null;
  }
  return lineTokens;
}

/**
 * 批量分词：把 texts 按 BATCH_LINE_LIMIT 分块，每块用 \n 拼接后单次调用
 * tokenize，再拆回逐行 token。校验每行 surface 拼接是否等于原文；
 * 校验失败的行返回 null 占位，由调用方回退单行分词。
 */
export function tokenizeTextsBatched(mod: SudachiModule, texts: string[]): Array<Token[] | null> {
  const results: Array<Token[] | null> = new Array(texts.length).fill(null);
  const chunks: Array<{ indices: number[]; joined: string }> = [];
  let indices: number[] = [];
  let parts: string[] = [];

  const flush = () => {
    if (indices.length > 0) {
      chunks.push({ indices, joined: parts.join("\n") });
      indices = [];
      parts = [];
    }
  };

  for (let i = 0; i < texts.length; i += 1) {
    const cleaned = texts[i].trim();
    if (!cleaned) {
      results[i] = [];
      continue;
    }
    if (indices.length >= BATCH_LINE_LIMIT) {
      flush();
    }
    indices.push(i);
    parts.push(cleaned);
  }
  flush();

  for (const chunk of chunks) {
    let morphemes: SudachiMorpheme[] | null = null;
    try {
      morphemes = JSON.parse(mod.tokenize(chunk.joined, TOKENIZE_MODE_C)) as SudachiMorpheme[];
    } catch {
      morphemes = null;
    }

    const lineTokens = morphemes ? mapLineMorphemes(morphemes, chunk.indices.length) : null;
    const originals = chunk.joined.split("\n");

    for (let line = 0; line < chunk.indices.length; line += 1) {
      const tokens = lineTokens?.[line];
      if (!tokens || tokens.length === 0) {
        continue; // 保持 null，调用方回退单行分词
      }
      const concatenated = tokens.map((token) => token.surface).join("");
      if (concatenated !== (originals[line] ?? "")) {
        continue; // 校验失败，调用方回退单行分词
      }
      results[chunk.indices[line]] = tokens;
    }
  }

  return results;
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

  /**
   * 预加载 WASM 模块（含 164MB 内置词典解码与实例化）。
   * 在重建/批量分词前调用，避免首次 analyze 时承担冷启动延迟。
   */
  async warmup(): Promise<void> {
    await this.getModule();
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

    const batched = tokenizeTextsBatched(mod, texts);
    const results: Token[][] = new Array(texts.length);
    for (let i = 0; i < texts.length; i += 1) {
      const tokens = batched[i];
      if (tokens) {
        results[i] = tokens;
        continue;
      }
      const cleaned = texts[i].trim();
      if (!cleaned) {
        results[i] = [];
        continue;
      }
      // 校验失败/空 token 的行回退单行分词（罕见路径）
      results[i] = await this.analyze(cleaned);
    }
    return results;
  }
}

/**
 * Minimal interface for the sudachi WASM module.
 */
export interface SudachiModule {
  tokenize(input: string, mode: number): string;
}
