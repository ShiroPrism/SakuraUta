/**
 * 索引族任务运行器（ADR-0038 决策 5；族清单 2026-10-04 由四条扩为六条，ADR-0042/0050）。
 *
 * 契约：
 * - 族内**同一时刻至多一个**任务（index / rebuild / backfill-durations / enrich-tokens /
 *   import-online / reproject / word-stats）；⚠️ 本条互斥是**进程内**的（`currentTask` 是模块级变量）。
 *   跨进程那一层（桌面端 vs CLI、多个进程指向同一 dbPath）由 `@okashi/indexer` 的索引库写锁负责，
 *   两层不是冗余（ADR-0038 决策 1 的 2026-10-03 修订注记；事故见 change-log/0.39.2.md）；
 * - `startIndexTask` 返回句柄 `{ runId, kind, startedAt, cancel(), done }`；
 * - 抢占有两种方向（ADR-0042）：
 *   ① `index`/`rebuild`（整表级重写）可抢先 light（backfill/enrich/reproject）与远程重写类
 *      （import-online）；
 *   ② 远程重写类可抢先 light；
 *   其余组合抛错（调用方的状态机本应阻止，属于编程错误）。
 * - `cancel()` = `worker.terminate()`，`done` 以 `{ ok: false, cancelled: true }` 收敛，
 *   不残留 InProgress 状态；被终止的 worker **不会执行它的 finally**，所以 `done` 落地之前
 *   先把本进程自有的索引库写锁强制释放（见 `finish`），否则"取消后立刻重试"要白等心跳陈旧；
 * - worker 事件与消息形状见 `main/workers/indexWorker.ts`（两者成对演进）。
 */
import { Worker } from 'node:worker_threads';
// 只取包内的"释放自有锁"这一个动作：取锁 / 心跳 / 接管判定全在 `@okashi/indexer` 里，
// 桌面端不得再写一份判断分支（implement.md §执行中的硬提醒）。
import { forceReleaseIndexLockForOwnProcess } from '@okashi/indexer';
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
const idleListeners = new Set<() => void>();

/** 当前在跑的索引族任务（无则 null）。 */
export function getCurrentIndexTask(): { kind: IndexWorkerMode; runId: string; startedAt: number } | null {
  return currentTask ? { kind: currentTask.kind, runId: currentTask.runId, startedAt: currentTask.startedAt } : null;
}

/** 订阅索引族任务回到空闲态的通知（用于在任务抢占或收尾期间延迟的后台回写）。 */
export function onIndexTaskIdle(listener: () => void): () => void {
  idleListeners.add(listener);
  return () => {
    idleListeners.delete(listener);
  };
}

function notifyIndexTaskIdle(): void {
  for (const listener of [...idleListeners]) {
    try {
      listener();
    } catch {
      // 单个监听器异常不得影响其它订阅者
    }
  }
}

const LIGHT_KINDS: ReadonlySet<IndexWorkerMode> = new Set([
  'backfill',
  'enrich',
  'reproject',
  'word-stats',
  'check-changes'
]);
/** 「重写级」任务：与 index/rebuild 同类（可抢 light；被 index/rebuild 抢先）。 */
const REMOTE_HEAVY_KINDS: ReadonlySet<IndexWorkerMode> = new Set(['import-online']);

/**
 * 抢占有向（ADR-0042）：见文件头契约。
 * `index`/`rebuild` 是整表级重写，可抢 light + 远程重写类；远程重写类可抢 light；
 * 其余组合不允许（调用方状态机应阻止）。
 */
function canPreempt(next: IndexWorkerMode, current: IndexWorkerMode): boolean {
  if (next === 'index' || next === 'rebuild') {
    return LIGHT_KINDS.has(current) || REMOTE_HEAVY_KINDS.has(current);
  }
  if (REMOTE_HEAVY_KINDS.has(next)) {
    return LIGHT_KINDS.has(current);
  }
  return false;
}

/**
 * 启动一个索引族任务。族内已有任务时按 `canPreempt` 的两种方向抢先（先 cancel 旧的，
 * 等它 settle 再启动）；不允许的组合抛错（调用方的状态机本应阻止，属于编程错误）。
 */
export async function startIndexTask(params: StartIndexTaskParams): Promise<IndexTaskHandle> {
  if (currentTask) {
    const preemptible = canPreempt(params.mode, currentTask.kind);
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
    // design §4.5：取消 = `worker.terminate()` ⇒ worker 里 `withIndexWriteLock` 的 `finally`
    // **不会执行**，索引库写锁会留在原地白等 15 秒心跳陈旧，"取消后立刻重试重建"就会失败。
    // 主线程与 worker **共用同一个 `process.pid`** ⇒ 包内的 `forceRelease` 能认领到它；
    // 若锁其实属于别的进程（例如 CLI 正持有），pid 守卫会拒绝，我们绝不代它删。
    //
    // ⚠️ 顺序刻意是「先释放、后 settle」（implement.md S3 的字面是"done settle 之后"）：
    // 抢占路径 `running.cancel(); await running.done` 之后新任务立刻取锁，而主线程与 worker
    // 同 pid ⇒ 迟到的 unlink 分不出新旧，会把**新任务刚写的锁**删掉，跨进程互斥当场失效。
    // 放在 settle 之前，`await done` 的调用方看到的就是"锁已经没了"。
    // 非取消路径上锁已由 worker 自己的 finally 释放 ⇒ 这里读不到锁文件，是空操作。
    void forceReleaseIndexLockForOwnProcess(requestFields.dbPath)
      .catch(() => undefined)
      .finally(() => {
        settle(result);
        if (currentTask === null) {
          notifyIndexTaskIdle();
        }
      });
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
