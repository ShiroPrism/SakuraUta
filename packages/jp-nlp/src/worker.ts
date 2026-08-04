import { parentPort, type MessagePort } from "node:worker_threads";
import {
  mapSudachiMorpheme,
  tokenizeTextsBatched,
  TOKENIZE_MODE_C,
  type SudachiModule,
  type SudachiMorpheme,
} from "./sudachi-analyzer.js";
import { tokenizeFallback, type Token } from "./index.js";

/**
 * Worker request protocol — sent from WorkerSudachiAnalyzer (main thread).
 */
export type WorkerRequest =
  | { id: number; type: "warmup" }
  | { id: number; type: "analyze"; text: string }
  | { id: number; type: "analyzeBatch"; texts: string[] };

/**
 * Worker response protocol — sent back to WorkerSudachiAnalyzer.
 */
export type WorkerResponse =
  | { id: number; ok: true; tokens: Token[] }
  | { id: number; ok: true; batches: Token[][] }
  | { id: number; ok: true; warmed: true }
  | { id: number; ok: false; error: string };

let modulePromise: Promise<SudachiModule | null> | null = null;

async function getModule(): Promise<SudachiModule | null> {
  if (!modulePromise) {
    modulePromise = (async () => {
      try {
        const mod = await import("sudachi");
        // Warm up the tokenizer so the dictionary is loaded once.
        mod.tokenize("test", TOKENIZE_MODE_C);
        return mod as unknown as SudachiModule;
      } catch (error) {
        console.warn("[jp-nlp worker] Failed to initialize Sudachi tokenizer:", error);
        return null;
      }
    })();
  }
  return modulePromise;
}

function tokenizeText(mod: SudachiModule, text: string): Token[] {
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
}

async function handleRequest(req: WorkerRequest): Promise<WorkerResponse> {
  const mod = await getModule();

  switch (req.type) {
    case "warmup": {
      await getModule();
      return { id: req.id, ok: true, warmed: true };
    }
    case "analyze": {
      if (!mod) {
        return { id: req.id, ok: true, tokens: tokenizeFallback(req.text) };
      }
      return { id: req.id, ok: true, tokens: tokenizeText(mod, req.text) };
    }
    case "analyzeBatch": {
      if (req.texts.length === 0) {
        return { id: req.id, ok: true, batches: [] };
      }
      if (!mod) {
        return { id: req.id, ok: true, batches: req.texts.map((t) => tokenizeFallback(t)) };
      }
      const batched = tokenizeTextsBatched(mod, req.texts);
      const batches = batched.map((tokens, index) => {
        if (tokens) {
          return tokens;
        }
        const cleaned = req.texts[index].trim();
        return cleaned ? tokenizeText(mod, cleaned) : [];
      });
      return { id: req.id, ok: true, batches };
    }
    default: {
      return { id: (req as WorkerRequest).id, ok: false, error: `Unknown request type` };
    }
  }
}

/**
 * Entry point — wires the parent port message handler.
 *
 * Supports two invocation styles:
 * 1. Standard `new Worker(workerUrl)` — parentPort is set globally.
 * 2. MessageChannel-style — a port is passed via workerData.
 */
function attach(port: MessagePort): void {
  port.on("message", async (req: WorkerRequest) => {
    try {
      const res = await handleRequest(req);
      port.postMessage(res);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      port.postMessage({ id: req?.id ?? -1, ok: false, error: message } satisfies WorkerResponse);
    }
  });
}

if (parentPort) {
  attach(parentPort);
}
