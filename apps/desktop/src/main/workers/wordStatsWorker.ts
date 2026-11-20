/**
 * 长驻只读词频统计 worker。
 *
 * 与索引族 worker 完全隔离：不取索引库写锁、不参与 `indexTaskRunner` 的互斥。
 * 索引库连接按 dbPath 复用；dbPath 变化时先关闭旧连接。只读连接不设置 journal_mode。
 */
import type Database from 'better-sqlite3';
import { parentPort } from 'node:worker_threads';
import { openIndexReadOnce } from '../services/indexDb.js';
import {
  executeWordStatsRead,
  type WordStatsReadRequest,
  type WordStatsReadResult
} from '../services/wordStatsRead.js';

export interface WordStatsWorkerRequest extends WordStatsReadRequest {
  requestId: string;
  dbPath: string;
}

export type WordStatsWorkerEvent =
  | { type: 'done'; requestId: string; result: WordStatsReadResult }
  | { type: 'error'; requestId: string; message: string; code?: string };

if (!parentPort) {
  throw new Error('wordStatsWorker 必须运行在 worker_thread 中（parentPort 为空）');
}

const port = parentPort;
let db: Database.Database | null = null;
let currentDbPath = '';

function closeDb(): void {
  const current = db;
  db = null;
  currentDbPath = '';
  current?.close();
}

function ensureDb(dbPath: string): Database.Database {
  if (db && currentDbPath === dbPath) {
    return db;
  }

  closeDb();
  const opened = openIndexReadOnce(dbPath, { migrateSchema: false });
  db = opened;
  currentDbPath = dbPath;
  return opened;
}

async function handleRequest(request: WordStatsWorkerRequest): Promise<void> {
  try {
    const result = await executeWordStatsRead(ensureDb(request.dbPath), request.dbPath, request);
    port.postMessage({ type: 'done', requestId: request.requestId, result } satisfies WordStatsWorkerEvent);
  } catch (error: unknown) {
    const code =
      typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string'
        ? (error as { code: string }).code
        : undefined;
    port.postMessage({
      type: 'error',
      requestId: request.requestId,
      message: error instanceof Error ? error.message : String(error),
      ...(code ? { code } : {})
    } satisfies WordStatsWorkerEvent);
  }
}

port.on('message', (request: WordStatsWorkerRequest) => {
  void handleRequest(request);
});

process.once('exit', closeDb);
