import { parentPort, workerData, type MessagePort } from "node:worker_threads";
import { LinderaAnalyzer, type LinderaAnalyzerOptions, type SearchAnalysis } from "./lindera-analyzer.js";
import { tokenizeFallback, type Token } from "./index.js";
import type { LanguageContext } from "./language.js";

/**
 * Worker request protocol — sent from WorkerAnalyzer (main thread).
 */
export type WorkerRequest =
  | { id: number; type: "warmup" }
  | { id: number; type: "analyze"; text: string; context?: LanguageContext | null }
  | { id: number; type: "analyzeBatch"; texts: string[]; contexts?: Array<LanguageContext | null> }
  | { id: number; type: "analyzeForSearch"; text: string };

/**
 * Worker response protocol — sent back to WorkerAnalyzer.
 */
export type WorkerResponse =
  | { id: number; ok: true; tokens: Token[] }
  | { id: number; ok: true; batches: Token[][] }
  | { id: number; ok: true; warmed: true }
  | { id: number; ok: true; analysis: SearchAnalysis }
  | { id: number; ok: false; error: string };

/**
 * Lindera native 绑定在 worker 线程中加载（napi-rs .node 与
 * worker_threads 兼容）。词典路径等选项经 workerData 传入，
 * 避免 worker 内重复解析环境变量差异。
 */
const analyzer = new LinderaAnalyzer((workerData ?? {}) as LinderaAnalyzerOptions & { quiet?: boolean });

async function handleRequest(req: WorkerRequest): Promise<WorkerResponse> {
  switch (req.type) {
    case "warmup": {
      await analyzer.warmup();
      return { id: req.id, ok: true, warmed: true };
    }
    case "analyze": {
      try {
        const tokens = await analyzer.analyze(req.text, req.context ?? undefined);
        return { id: req.id, ok: true, tokens };
      } catch {
        return { id: req.id, ok: true, tokens: tokenizeFallback(req.text, req.context ?? undefined) };
      }
    }
    case "analyzeBatch": {
      if (req.texts.length === 0) {
        return { id: req.id, ok: true, batches: [] };
      }
      try {
        const batches = await analyzer.analyzeBatch(req.texts, req.contexts);
        return { id: req.id, ok: true, batches };
      } catch {
        return {
          id: req.id,
          ok: true,
          batches: req.texts.map((text, index) => tokenizeFallback(text, req.contexts?.[index] ?? undefined))
        };
      }
    }
    case "analyzeForSearch": {
      try {
        const analysis = await analyzer.analyzeForSearch(req.text);
        return { id: req.id, ok: true, analysis };
      } catch {
        return { id: req.id, ok: true, analysis: { routed: tokenizeFallback(req.text), jaPath: null } };
      }
    }
    default: {
      return { id: (req as WorkerRequest).id, ok: false, error: `Unknown request type` };
    }
  }
}

/**
 * Entry point — wires the parent port message handler.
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
