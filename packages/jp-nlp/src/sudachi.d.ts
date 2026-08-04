/**
 * Type declaration for the sudachi WASM package.
 *
 * The `sudachi` npm package (sudachi-wasm) provides a WebAssembly-based
 * Japanese morphological analyzer with a baked-in Sudachi dictionary.
 */
declare module "sudachi" {
  /**
   * Tokenization mode enumeration.
   * A = 0: Shortest segmentation (UniDic-like)
   * B = 1: Medium segmentation
   * C = 2: Longest segmentation (named entity)
   */
  export enum TokenizeMode {
    A = 0,
    B = 1,
    C = 2,
  }

  /**
   * Tokenize Japanese text and return JSON string of morpheme array.
   * @param input Japanese text to tokenize
   * @param mode Split mode: TokenizeMode.A (short), .B (medium), .C (long)
   * @returns JSON string of Morpheme[]
   */
  export function tokenize(input: string, mode: number): string;

  /** WebAssembly initialization input */
  export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

  /** WebAssembly module exports */
  export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly tokenize: (a: number, b: number, c: number, d: number) => void;
    readonly __wbindgen_add_to_stack_pointer: (a: number) => number;
    readonly __wbindgen_malloc: (a: number, b: number, c: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number) => number;
    readonly __wbindgen_free: (a: number, b: number) => void;
  }

  /** Initialize the WASM module */
  export default function init(module_or_path?: InitInput | Promise<InitInput>): Promise<InitOutput>;
}
