/**
 * 索引族任务运行器（ADR-0038 决策 5）。
 *
 * 契约：
 * - 族内**同一时刻至多一个**任务（index / rebuild / backfill-durations / enrich-tokens）；
 * - `startIndexTask` 返回句柄 `{ runId, kind, startedAt, cancel(), done }`；
 * - 新任务为 `index`/`rebuild` 且旧任务为 `backfill`/`enrich` 时，先 cancel 旧任务再启动
 *   —— rebuild 会整表重写，旧富化的结果必然作废（审计 A-09 的并发写窗口由此关闭）；
 * - `cancel()` = `worker.terminate()`，`done` 以 `{ ok: false, cancelled: true }` 收敛，
 *   不残留 InProgress 状态；
 * - worker 事件与消息形状见 `main/workers/indexWorker.ts`（两者成对演进）。
 */
import { Worker } from 'node:worker_threads';
import type {
  IndexTaskProgress,
  IndexTaskSummary,
  IndexWorkerMode,
  IndexWorkerRequest
} from '../workers/indexWorker.js';

// ⚠️ 路径必须是 `./indexWorker.js`（而不是 `../workers/indexWorker.js`）：本模块会被
// 打进 `out/main/main.js`（rollup 单入口 bundle），`import.meta.url` 指向 main.js 所在目录；
// worker 产物由 `electron.vite.config.ts` 的 `indexWorker` 入口输出到同一目录
// （`out/main/indexWorker.js`）。与 `dictionaryService.ts` 的 worker URL 同形。
const WORKER_URL = new URL('./indexWorker.js', import.meta.url);

export type { IndexTaskProgress, IndexTaskSummary, IndexWorkerMode } from '../workers/indexWorker.js';

export interface IndexTaskResult {
  ok: boolean;
  cancelled: boolean;
  summary?: IndexTaskSummary;
  error?: string;
}

export interface IndexTaskHandle {
  runId: string;
  kind: IndexWorkerMode;
  startedAt: number;
  /** 终止在跑任务（worker.terminate）；对已 settle 的句柄是空操作。 */
  cancel(): void;
  done: Promise<IndexTaskResult>;
}

export interface StartIndexTaskParams extends Omit<IndexWorkerRequest, 'runId'> {
  /** 重建进度等：worker 的结构化进度事件原样透传给调用方。 */
  onProgress?: (event: IndexTaskProgress) => void;
}

let currentTask: IndexTaskHandle | null = null;

/** 当前在跑的索引族任务（无则 null）。 */
export function getCurrentIndexTask(): { kind: IndexWorkerMode; runId: string; startedAt: number } | null {
  return currentTask ? { kind: currentTask.kind, runId: currentTask.runId, startedAt: currentTask.startedAt } : null;
}

function isIndexKind(kind: IndexWorkerMode): boolean {
  return kind === 'index' || kind === 'rebuild';
}

/**
 * 启动一个索引族任务。族内已有任务时：
 * - 新任务为 index/rebuild 且旧任务是 backfill/enrich → 先取消旧的，等它 settle 再启动；
 * - 其余组合 → 抛错（调用方的状态机本应阻止，属于编程错误）。
 */
export async function startIndexTask(params: StartIndexTaskParams): Promise<IndexTaskHandle> {
  if (currentTask) {
    const preemptible = isIndexKind(params.mode) && !isIndexKind(currentTask.kind);
    if (!preemptible) {
      throw new Error(`索引族任务已在运行：${currentTask.kind}（同一时刻至多一个）`);
    }
    const running = currentTask;
    running.cancel();
    await running.done.catch(() => undefined);
  }

  const { onProgress, ...requestFields } = params;
  const runId = `${requestFields.mode}-${Date.now().toString(36)}`;
  const worker = new Worker(WORKER_URL, { workerData: { ...requestFields, runId } satisfies IndexWorkerRequest });

  let settled = false;
  let cancelled = false;
  let settle!: (result: IndexTaskResult) => void;
  const done = new Promise<IndexTaskResult>((resolve) => {
    settle = resolve;
  });

  const finish = (result: IndexTaskResult): void => {
    if (settled) {
      return;
    }
    settled = true;
    if (currentTask?.runId === runId) {
      currentTask = null;
    }
    settle(result);
  };

  worker.on('message', (event: IndexTaskProgress | { type: 'done' | 'error'; runId: string }) => {
    if (!event || event.runId !== runId) {
      return;
    }
    if (event.type === 'progress') {
      onProgress?.(event);
      return;
    }
    if (event.type === 'done') {
      finish({ ok: true, cancelled: false, summary: (event as { summary?: IndexTaskSummary }).summary });
      void worker.terminate();
      return;
    }
    finish({ ok: false, cancelled: false, error: (event as { message?: string }).message ?? '索引任务失败' });
    void worker.terminate();
  });

  worker.on('error', (error) => {
    finish({ ok: false, cancelled, error: error.message });
  });

  worker.on('exit', (code) => {
    finish(
      cancelled
        ? { ok: false, cancelled: true }
        : { ok: false, cancelled: false, error: `index worker exited with code ${code}` }
    );
  });

  const handle: IndexTaskHandle = {
    runId,
    kind: requestFields.mode,
    startedAt: Date.now(),
    cancel(): void {
      if (settled) {
        return;
      }
      cancelled = true;
      void worker.terminate();
    },
    done
  };

  currentTask = handle;
  return handle;
}

/** 应用退出时收掉在跑的索引族任务。 */
export async function cancelCurrentIndexTask(): Promise<void> {
  const task = currentTask;
  if (!task) {
    return;
  }
  task.cancel();
  await task.done.catch(() => undefined);
}
