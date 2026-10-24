/**
 * 只读词频统计 worker。
 *
 * 与索引族 worker 完全隔离：不取索引库写锁、不参与 `indexTaskRunner` 的互斥。
 * `better-sqlite3` 是同步 API，全库聚合必须离开主进程事件循环。
 */
import { parentPort, workerData } from 'node:worker_threads';
import type { WordStatsResult } from '@okashi/search';
import { openIndexReadOnce } from '../services/indexDb.js';
import { executeWordStatsRead, type WordStatsReadRequest } from '../services/wordStatsRead.js';

export interface WordStatsWorkerRequest extends WordStatsReadRequest {
  requestId: string;
  dbPath: string;
}

export type WordStatsWorkerEvent =
  { type: 'done'; requestId: string; result: WordStatsResult } | { type: 'error'; requestId: string; message: string };

const request = workerData as WordStatsWorkerRequest;

if (!parentPort) {
  throw new Error('wordStatsWorker 必须运行在 worker_thread 中（parentPort 为空）');
}

const port = parentPort;

async function run(): Promise<void> {
  const db = openIndexReadOnce(request.dbPath, { migrateSchema: false });
  try {
    const result = await executeWordStatsRead(db, request.dbPath, request);
    port.postMessage({ type: 'done', requestId: request.requestId, result } satisfies WordStatsWorkerEvent);
  } finally {
    db.close();
  }
}

run().catch((error: unknown) => {
  port.postMessage({
    type: 'error',
    requestId: request.requestId,
    message: error instanceof Error ? error.message : String(error)
  } satisfies WordStatsWorkerEvent);
});
