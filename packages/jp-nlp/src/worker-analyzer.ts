import { Worker } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import path from "node:path";
import type { JpNlpAnalyzer, Token } from "./index.js";
import { SudachiJpNlpAnalyzer } from "./sudachi-analyzer.js";
import type { WorkerRequest, WorkerResponse } from "./worker.js";

const DEFAULT_LRU_CAPACITY = 1000;

interface PendingRequest {
  resolve: (value: Token[] | Token[][]) => void;
  reject: (error: Error) => void;
}

/**
 * LRU cache keyed by raw text. FIFO eviction to keep memory bounded.
 * Repeat playback of the same song hits the cache and skips the worker round-trip.
 */
class FifoLruCache {
  private readonly capacity: number;
  private readonly map: Map<string, Token[]> = new Map();

  constructor(capacity: number) {
    this.capacity = Math.max(1, Math.floor(capacity));
  }

  get(key: string): Token[] | undefined {
    const value = this.map.get(key);
    if (value !== undefined) {
      // Refresh recency by re-inserting.
      this.map.delete(key);
      this.map.set(key, value);
    }
    return value;
  }

  set(key: string, value: Token[]): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.capacity) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey);
      }
    }
    this.map.set(key, value);
  }
}

/**
 * Sudachi analyzer backed by a worker_threads Worker.
 *
 * The WASM tokenizer runs in a single worker (WASM itself is single-threaded;
 * multiple workers would each load the 164MB dictionary with no parallelism gain).
 * The main thread is never blocked — all tokenize calls become awaitable.
 *
 * Falls back to the in-process SudachiJpNlpAnalyzer (with setImmediate yields) if
 * the worker cannot be spawned. This keeps the package Electron-free and
 * unit-testable per AGENTS.md.
 */
export class WorkerSudachiAnalyzer implements JpNlpAnalyzer {
  private readonly fallback: SudachiJpNlpAnalyzer;
  private readonly cache: FifoLruCache;
  private worker: Worker | null = null;
  private workerUrl: URL;
  private readonly workerExecArgv: string[] = [];
  private nextId = 1;
  private readonly pending: Map<number, PendingRequest> = new Map();
  private workerReady: Promise<void> | null = null;
  private useWorker = true;

  constructor(options?: { workerPath?: string; lruCapacity?: number }) {
    this.fallback = new SudachiJpNlpAnalyzer();
    this.cache = new FifoLruCache(options?.lruCapacity ?? DEFAULT_LRU_CAPACITY);

    if (options?.workerPath) {
      this.workerUrl = new URL(`file://${options.workerPath}`);
    } else {
      // Resolve worker relative to this module.
      // When compiled (dist/worker-analyzer.js), use ./worker.js.
      // When running under tsx (src/worker-analyzer.ts), use ./worker.ts
      //   with the tsx loader in execArgv so the worker can interpret TS.
      const moduleUrl = new URL(import.meta.url);
      const isTypeScript = moduleUrl.pathname.endsWith(".ts");
      const workerFile = isTypeScript ? "./worker.ts" : "./worker.js";
      this.workerUrl = new URL(workerFile, import.meta.url);
      if (isTypeScript) {
        // Register the tsx loader in the worker thread.
        this.workerExecArgv = ["--import", "tsx"];
      }
    }
  }

  /**
   * Pre-load the WASM module inside the worker. Safe to call multiple times.
   * Await this before the first analyze() to avoid cold-start latency on the
   * first song.
   */
  async warmup(): Promise<void> {
    await this.ensureWorker();
  }

  private async ensureWorker(): Promise<void> {
    if (!this.useWorker) {
      return;
    }
    if (this.workerReady) {
      return this.workerReady;
    }

    this.workerReady = (async () => {
      try {
        const workerPath = fileURLToPath(this.workerUrl);
        this.worker = new Worker(workerPath, { execArgv: this.workerExecArgv });
        this.worker.on("message", (res: WorkerResponse) => this.handleResponse(res));
        this.worker.on("error", (err: Error) => this.handleWorkerError(err));
        this.worker.on("exit", (code: number) => {
          if (code !== 0) {
            this.degradeToFallback(`worker exited with code ${code}`);
          }
        });

        // Warm up the WASM module inside the worker.
        await this.sendRequest({ id: this.nextId++, type: "warmup" });
      } catch (err) {
        this.degradeToFallback(err instanceof Error ? err.message : String(err));
      }
    })();

    return this.workerReady;
  }

  private handleResponse(res: WorkerResponse): void {
    const pending = this.pending.get(res.id);
    if (!pending) {
      return;
    }
    this.pending.delete(res.id);

    if (res.ok) {
      if ("tokens" in res) {
        pending.resolve(res.tokens);
      } else if ("batches" in res) {
        pending.resolve(res.batches);
      } else {
        // warmup response — resolve with empty array (unused)
        pending.resolve([]);
      }
    } else {
      pending.reject(new Error(res.error));
    }
  }

  private handleWorkerError(err: Error): void {
    // Reject all pending requests and degrade.
    for (const [, pending] of this.pending) {
      pending.reject(err);
    }
    this.pending.clear();
    this.degradeToFallback(err.message);
  }

  private degradeToFallback(reason: string): void {
    if (!this.useWorker) {
      return;
    }
    console.warn(`[jp-nlp] Worker unavailable, degrading to in-process analyzer: ${reason}`);
    this.useWorker = false;
    if (this.worker) {
      this.worker.terminate().catch(() => {
        // ignore termination errors
      });
      this.worker = null;
    }
    this.workerReady = null;
  }

  private sendRequest(req: WorkerRequest): Promise<Token[] | Token[][]> {
    return new Promise((resolve, reject) => {
      if (!this.worker) {
        reject(new Error("worker not initialized"));
        return;
      }
      this.pending.set(req.id, { resolve, reject });
      this.worker.postMessage(req);
    });
  }

  async analyze(text: string): Promise<Token[]> {
    const cleaned = text.trim();
    if (!cleaned) {
      return [];
    }

    const cached = this.cache.get(cleaned);
    if (cached) {
      return cached;
    }

    let tokens: Token[];
    if (this.useWorker) {
      await this.ensureWorker();
      if (this.useWorker && this.worker) {
        try {
          const result = (await this.sendRequest({ id: this.nextId++, type: "analyze", text: cleaned })) as Token[];
          tokens = result;
        } catch {
          // Worker failed mid-request — fall through to fallback.
          tokens = await this.fallback.analyze(cleaned);
        }
      } else {
        tokens = await this.fallbackYielding(cleaned);
      }
    } else {
      tokens = await this.fallbackYielding(cleaned);
    }

    this.cache.set(cleaned, tokens);
    return tokens;
  }

  async analyzeBatch(texts: string[]): Promise<Token[][]> {
    if (texts.length === 0) {
      return [];
    }

    // Serve as many as possible from cache; collect misses.
    const results: Token[][] = new Array(texts.length);
    const misses: Array<{ index: number; text: string }> = [];
    for (let i = 0; i < texts.length; i += 1) {
      const cleaned = texts[i].trim();
      const cached = this.cache.get(cleaned);
      if (cached) {
        results[i] = cached;
      } else {
        misses.push({ index: i, text: cleaned });
      }
    }

    if (misses.length === 0) {
      return results;
    }

    const missTexts = misses.map((m) => m.text);
    let batches: Token[][];
    if (this.useWorker) {
      await this.ensureWorker();
      if (this.useWorker && this.worker) {
        try {
          batches = (await this.sendRequest({ id: this.nextId++, type: "analyzeBatch", texts: missTexts })) as Token[][];
        } catch {
          batches = await this.fallback.analyzeBatch(missTexts);
        }
      } else {
        batches = await this.fallbackBatchYielding(missTexts);
      }
    } else {
      batches = await this.fallbackBatchYielding(missTexts);
    }

    for (let i = 0; i < misses.length; i += 1) {
      const { index, text } = misses[i];
      results[index] = batches[i];
      this.cache.set(text, batches[i]);
    }

    return results;
  }

  /**
   * Fallback: in-process sync tokenize, but yield to the event loop between
   * calls so the main thread is not fully blocked during batch indexing.
   */
  private async fallbackYielding(text: string): Promise<Token[]> {
    return this.fallback.analyze(text);
  }

  private async fallbackBatchYielding(texts: string[]): Promise<Token[][]> {
    const out: Token[][] = [];
    for (let i = 0; i < texts.length; i += 1) {
      out.push(await this.fallback.analyze(texts[i]));
      // Yield every 8 lines so progress callbacks and IPC can interleave.
      if ((i + 1) % 8 === 0) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    }
    return out;
  }

  /**
   * Terminate the worker. Safe to call multiple times. Call on app shutdown.
   */
  async terminate(): Promise<void> {
    if (this.worker) {
      await this.worker.terminate().catch(() => {
        // ignore
      });
      this.worker = null;
    }
    this.pending.clear();
    this.workerReady = null;
  }
}
