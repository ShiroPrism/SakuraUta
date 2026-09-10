import { parentPort, workerData } from 'node:worker_threads';
import { DictionaryImportError, DictionaryStore, importYomitanZip } from '@okashi/dictionary';

/**
 * 词典导入 worker 入口（由 dictionaryService 在主进程外 spawn）。
 *
 * better-sqlite3 是同步 API：在 Electron 主进程里直接导入几十万词条会
 * 阻塞事件循环数秒（HTTP backend / IPC 全部无响应，前端表现为鼠标转圈）。
 * 导入整体挪进本 worker：主进程保持可响应；WAL 模式下主进程的读连接
 * 与 worker 的写连接互不阻塞。
 *
 * 消息协议（parentPort.postMessage）：
 * - 成功：{ ok: true, summary: DictionaryImportSummary }
 * - 失败：{ ok: false, message: string, isImportError: boolean }
 *   （isImportError 标记 DictionaryImportError，主进程据此返回 400 而非 500）
 */

interface DictionaryImportWorkerData {
  zipPath: string;
  dbPath: string;
}

const { zipPath, dbPath } = workerData as DictionaryImportWorkerData;

const store = new DictionaryStore(dbPath);
try {
  const summary = await importYomitanZip({ zipPath, store });
  parentPort?.postMessage({ ok: true, summary });
} catch (error) {
  parentPort?.postMessage({
    ok: false,
    message: error instanceof Error ? error.message : String(error),
    isImportError: error instanceof DictionaryImportError
  });
} finally {
  store.close();
}
