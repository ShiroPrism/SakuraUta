/**
 * 词频统计 worker 的短生命周期运行时。
 *
 * 约定：同一时刻至多一个统计请求；新请求先终止旧 worker。统计与索引族互斥、
 * 索引库写锁均无关（只读查询，可随时取消）。
 */
import { Worker } from 'node:worker_threads';
import type { WordStatsOptions, WordStatsResult } from '@okashi/search';
import type { WordStatsScope } from '@shared/types/wordStats.js';
import type { WordStatsWorkerEvent, WordStatsWorkerRequest } from '../workers/wordStatsWorker.js';

const WORKER_URL = new URL('./wordStatsWorker.js', import.meta.url);
const WORD_STATS_TIMEOUT_MS = 30_000;

interface PendingWordStats {
  worker: Worker;
  requestId: string;
  reject: (error: Error) => void;
}

let pending: PendingWordStats | null = null;

export interface RunWordStatsRequest extends WordStatsOptions {
  dbPath: string;
  scope: WordStatsScope;
}

export function runWordStats(input: RunWordStatsRequest): Promise<WordStatsResult> {
  cancelWordStats();

  const requestId = `word-stats-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const request: WordStatsWorkerRequest = {
    requestId,
    dbPath: input.dbPath,
    lang: input.lang ?? 'ja',
    posFilter: input.posFilter ?? 'content',
    scope: input.scope,
    songIds: [...new Set((input.songIds ?? []).map((id) => id.trim()).filter((id) => id.length > 0))],
    limit: input.limit,
    sort: input.sort === 'tokenCount' ? 'tokenCount' : 'songCount'
  };

  return new Promise<WordStatsResult>((resolve, reject) => {
    const worker = new Worker(WORKER_URL, { workerData: request });
    let settled = false;

    const settle = (result: { value: WordStatsResult } | { error: Error }): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);
      if (pending?.requestId === requestId) {
        pending = null;
      }
      if ('error' in result) {
        reject(result.error);
      } else {
        resolve(result.value);
      }
      void worker.terminate();
    };

    const timeout = setTimeout(() => {
      settle({ error: new Error('词频统计请求超时') });
    }, WORD_STATS_TIMEOUT_MS);
    timeout.unref?.();

    pending = {
      worker,
      requestId,
      reject: (error) => settle({ error })
    };

    worker.on('message', (event: WordStatsWorkerEvent) => {
      if (!event || event.requestId !== requestId) {
        return;
      }
      if (event.type === 'done') {
        settle({ value: event.result });
        return;
      }
      settle({ error: new Error(event.message) });
    });

    worker.on('error', (error) => {
      settle({ error });
    });

    worker.on('exit', (code) => {
      settle({
        error: new Error(code === 0 ? '词频统计 worker 在返回结果前退出' : `词频统计 worker 异常退出（code ${code}）`)
      });
    });
  });
}

/** 取消在途统计（切换参数或应用退出）。被取消的请求以错误收敛，调用方按请求序丢弃即可。 */
export function cancelWordStats(): void {
  const current = pending;
  if (!current) {
    return;
  }
  pending = null;
  current.reject(new Error('词频统计请求已被更新请求取代'));
  void current.worker.terminate();
}
