import { Worker } from 'node:worker_threads';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { NlpAnalyzer, Token } from './index.js';
import { LinderaAnalyzer, type LinderaAnalyzerOptions, type SearchAnalysis } from './lindera-analyzer.js';
import type { LanguageContext } from './language.js';
import { resolveBundledDictDir, resolveDictDir } from './dict-paths.js';
import type { WorkerRequest, WorkerResponse } from './worker.js';

const DEFAULT_LRU_CAPACITY = 1000;

/** worker 请求超时分档（导出供测试断言）。 */
export const NLP_WARMUP_TIMEOUT_MS = 30_000;
export const NLP_ANALYZE_TIMEOUT_MS = 10_000;
export const NLP_ANALYZE_BATCH_BASE_TIMEOUT_MS = 1_000;
export const NLP_ANALYZE_BATCH_PER_LINE_TIMEOUT_MS = 50;

/**
 * 按请求类型给出超时：词典冷启动最慢；批量富化按行数线性放大。
 *
 * 超时不是「性能优化」而是失败边界：`terminate()` 切走 worker 时若请求永不 settle，
 * 主进程的 `/api/song-lines` 会一直挂着（实测该形态）。
 */
export function requestTimeoutMs(req: WorkerRequest): number {
  switch (req.type) {
    case 'warmup':
      return NLP_WARMUP_TIMEOUT_MS;
    case 'analyzeBatch':
      return NLP_ANALYZE_BATCH_BASE_TIMEOUT_MS + NLP_ANALYZE_BATCH_PER_LINE_TIMEOUT_MS * req.texts.length;
    case 'analyze':
    case 'analyzeForSearch':
    default:
      return NLP_ANALYZE_TIMEOUT_MS;
  }
}

interface PendingRequest {
  resolve: (value: Token[] | Token[][] | SearchAnalysis) => void;
  reject: (error: Error) => void;
}

/**
 * LRU 缓存 key：context 前缀 + 原文（ADR-0010：同一行文本在不同
 * 歌曲主语种下路由可能不同，key 必须带 context 前缀）。
 *
 * forcedLanguage（分词调试页「词典即语种」）也进 key：同一文本先按 zh 缓存、
 * 再按 ja 请求时必须各走各的，否则会串结果。
 */
function cacheKeyFor(cleaned: string, context?: LanguageContext | null): string {
  const forced = context?.forcedLanguage ? `force:${context.forcedLanguage}::` : '';
  const primary = context?.songPrimary ? `${context.songPrimary}::` : '';
  return forced + primary + cleaned;
}

/**
 * LRU cache keyed by context-prefixed text (see cacheKeyFor).
 * FIFO eviction to keep memory bounded.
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
 * Lindera analyzer backed by a worker_threads Worker.
 *
 * 分词跑在单 worker 里：native 调用是同步的，批量富化（数万行）放 worker
 * 可保持主线程事件循环零阻塞；主线程的 analyze() 全部 awaitable。
 * 词典只加载一份（ADR-0002 的单 worker 决策在 native 时代依然成立：
 * 多 worker = N 份词典内存，无并发收益）。
 *
 * worker 不可用时降级为进程内 LinderaAnalyzer，保持包无 Electron 依赖、
 * 可单元测试（AGENTS.md）。
 */
export class WorkerAnalyzer implements NlpAnalyzer {
  private readonly fallback: LinderaAnalyzer;
  private readonly analyzerOptions: LinderaAnalyzerOptions;
  private readonly cache: FifoLruCache;
  private worker: Worker | null = null;
  private workerUrl: URL;
  private readonly workerExecArgv: string[] = [];
  private nextId = 1;
  private readonly pending: Map<number, PendingRequest> = new Map();
  private workerReady: Promise<void> | null = null;
  private useWorker = true;
  private shuttingDown = false;

  constructor(options?: LinderaAnalyzerOptions & { workerPath?: string; lruCapacity?: number }) {
    const { workerPath, lruCapacity, ...analyzerOptions } = options ?? {};
    // 主线程与 worker 必须收到同一组显式路径。worker_threads 虽会继承 env，
    // 但把解析结果固化在 workerData 可避免测试、预览与打包态各自猜测。
    this.analyzerOptions = {
      ...analyzerOptions,
      dictDir: analyzerOptions.dictDir ?? resolveDictDir(),
      bundledDictDir: analyzerOptions.bundledDictDir ?? resolveBundledDictDir()
    };
    this.fallback = new LinderaAnalyzer({ ...this.analyzerOptions, quiet: false });
    this.cache = new FifoLruCache(lruCapacity ?? DEFAULT_LRU_CAPACITY);

    if (workerPath) {
      this.workerUrl = new URL(`file://${workerPath}`);
    } else {
      // Resolve worker relative to this module.
      // When compiled (dist/worker-analyzer.js), use ./worker.js.
      // When running under tsx (src/worker-analyzer.ts), worker_threads 无法加载
      // TS worker（Node 原生 type-stripping 不做 .js→.ts 映射，tsx loader 也
      // 注入不进 worker 线程，见 ADR-0007），因此优先使用编译产物
      // ../dist/worker.js（plain node 直跑）；仅当 dist 不存在时才尝试 tsx 路径。
      const moduleUrl = new URL(import.meta.url);
      const isTypeScript = moduleUrl.pathname.endsWith('.ts');
      if (isTypeScript) {
        const compiledWorker = new URL('../dist/worker.js', import.meta.url);
        if (existsSync(fileURLToPath(compiledWorker))) {
          this.workerUrl = compiledWorker;
        } else {
          this.workerUrl = new URL('./worker.ts', import.meta.url);
          // Register the tsx loader in the worker thread (best effort).
          this.workerExecArgv = ['--import', 'tsx'];
        }
      } else {
        this.workerUrl = new URL('./worker.js', import.meta.url);
      }
    }
  }

  /**
   * Pre-load dictionaries inside the worker. Safe to call multiple times.
   * Await this before heavy batch work to avoid cold-start latency.
   */
  async warmup(): Promise<void> {
    await this.ensureWorker();
    if (!this.useWorker) {
      // 降级后 warmup 不能是 no-op：预加载进程内词典（ADR-0007）。
      await this.fallback.warmup();
    }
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
        this.worker = new Worker(workerPath, {
          execArgv: this.workerExecArgv,
          workerData: this.analyzerOptions
        });
        this.worker.on('message', (res: WorkerResponse) => this.handleResponse(res));
        this.worker.on('error', (err: Error) => this.handleWorkerError(err));
        this.worker.on('exit', (code: number) => {
          if (code !== 0 && !this.shuttingDown) {
            this.degradeToFallback(`worker exited with code ${code}`);
          }
        });

        // Warm up the analyzer inside the worker.
        await this.sendRequest({ id: this.nextId++, type: 'warmup' });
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
      if ('tokens' in res) {
        pending.resolve(res.tokens);
      } else if ('batches' in res) {
        pending.resolve(res.batches);
      } else if ('analysis' in res) {
        pending.resolve(res.analysis);
      } else {
        // warmup response — resolve with empty array (unused)
        pending.resolve([]);
      }
    } else {
      pending.reject(new Error(res.error));
    }
  }

  private handleWorkerError(err: Error): void {
    this.degradeToFallback(err.message);
  }

  private degradeToFallback(reason: string): void {
    if (!this.useWorker) {
      return;
    }
    console.warn(`[nlp] Worker unavailable, degrading to in-process analyzer: ${reason}`);
    this.useWorker = false;
    // worker 已不可用：在途请求必须失败，不能留悬挂 Promise（exit 事件路径同样经过这里）。
    const error = new Error(reason);
    for (const [, pending] of this.pending) {
      pending.reject(error);
    }
    this.pending.clear();
    if (this.worker) {
      this.worker.terminate().catch(() => {
        // ignore termination errors
      });
      this.worker = null;
    }
    this.workerReady = null;
  }

  private sendRequest(req: WorkerRequest): Promise<Token[] | Token[][] | SearchAnalysis> {
    return new Promise((resolve, reject) => {
      if (!this.worker) {
        reject(new Error('worker not initialized'));
        return;
      }
      const timeoutMs = requestTimeoutMs(req);
      const entry: PendingRequest = {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        }
      };
      const timer = setTimeout(() => {
        // 摘掉登记：迟到的响应在 `handleResponse` 找不到 id，直接忽略。
        if (this.pending.get(req.id) === entry) {
          this.pending.delete(req.id);
        }
        reject(new Error(`analyzer request timed out: ${req.type}`));
      }, timeoutMs);
      this.pending.set(req.id, entry);
      this.worker.postMessage(req);
    });
  }

  async analyze(text: string, context?: LanguageContext): Promise<Token[]> {
    const cleaned = text.trim();
    if (!cleaned) {
      return [];
    }

    const cacheKey = cacheKeyFor(cleaned, context);
    const cached = this.cache.get(cacheKey);
    if (cached) {
      return cached;
    }

    let tokens: Token[];
    if (this.useWorker) {
      await this.ensureWorker();
      if (this.useWorker && this.worker) {
        try {
          const result = (await this.sendRequest({
            id: this.nextId++,
            type: 'analyze',
            text: cleaned,
            context: context ?? null
          })) as Token[];
          tokens = result;
        } catch {
          // Worker failed mid-request — fall through to fallback.
          tokens = await this.fallback.analyze(cleaned, context);
        }
      } else {
        tokens = await this.fallback.analyze(cleaned, context);
      }
    } else {
      tokens = await this.fallback.analyze(cleaned, context);
    }

    this.cache.set(cacheKey, tokens);
    return tokens;
  }

  async analyzeBatch(texts: string[], contexts?: Array<LanguageContext | null>): Promise<Token[][]> {
    if (texts.length === 0) {
      return [];
    }

    // Serve as many as possible from cache; collect misses.
    const results: Token[][] = new Array(texts.length);
    const misses: Array<{ index: number; text: string; context?: LanguageContext | null }> = [];
    for (let i = 0; i < texts.length; i += 1) {
      const cleaned = texts[i].trim();
      const context = contexts?.[i] ?? undefined;
      const cached = this.cache.get(cacheKeyFor(cleaned, context));
      if (cached) {
        results[i] = cached;
      } else {
        misses.push({ index: i, text: cleaned, context });
      }
    }

    if (misses.length === 0) {
      return results;
    }

    const missTexts = misses.map((m) => m.text);
    const missContexts = misses.map((m) => m.context ?? null);
    let batches: Token[][];
    if (this.useWorker) {
      await this.ensureWorker();
      if (this.useWorker && this.worker) {
        try {
          batches = (await this.sendRequest({
            id: this.nextId++,
            type: 'analyzeBatch',
            texts: missTexts,
            contexts: missContexts
          })) as Token[][];
        } catch {
          batches = await this.fallback.analyzeBatch(missTexts, missContexts);
        }
      } else {
        batches = await this.fallback.analyzeBatch(missTexts, missContexts);
      }
    } else {
      batches = await this.fallback.analyzeBatch(missTexts, missContexts);
    }

    for (let i = 0; i < misses.length; i += 1) {
      const { index, text, context } = misses[i];
      results[index] = batches[i];
      this.cache.set(cacheKeyFor(text, context), batches[i]);
    }

    return results;
  }

  /**
   * 查询专用双路解析（ADR-0009）：含汉字且路由非 ja 的查询追加 IPADIC 一路。
   * 查询频次低且文本短，不进 LRU 缓存。
   */
  async analyzeForSearch(text: string): Promise<SearchAnalysis> {
    const cleaned = text.trim();
    if (!cleaned) {
      return { routed: [], jaPath: null };
    }

    if (this.useWorker) {
      await this.ensureWorker();
      if (this.useWorker && this.worker) {
        try {
          return (await this.sendRequest({
            id: this.nextId++,
            type: 'analyzeForSearch',
            text: cleaned
          })) as SearchAnalysis;
        } catch {
          return this.fallback.analyzeForSearch(cleaned);
        }
      }
    }
    return this.fallback.analyzeForSearch(cleaned);
  }

  /**
   * Terminate the worker. Safe to call multiple times. Call on app shutdown.
   */
  async terminate(): Promise<void> {
    this.shuttingDown = true;
    if (this.worker) {
      await this.worker.terminate().catch(() => {
        // ignore
      });
      this.worker = null;
    }
    // 「被终止」= 失败：必须先 reject 再清空。只 clear 会让调用方永远等不到 settle
    // （与 `handleWorkerError` / `degradeToFallback` 同一形状）。
    const terminated = new Error('analyzer terminated');
    for (const [, pending] of this.pending) {
      pending.reject(terminated);
    }
    this.pending.clear();
    this.workerReady = null;
  }
}
