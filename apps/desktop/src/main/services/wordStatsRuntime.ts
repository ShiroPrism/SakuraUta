/**
 * 词频统计的长驻只读运行时。
 *
 * 约定：
 * - 单例 worker；worker 内按 dbPath 复用只读连接，dbPath 变化时重开。
 * - 单在途 + 单排队；新请求只覆盖排队项，当前请求继续跑，完成后自动发最新排队项。
 * - worker 消息按 requestId 归属；迟到结果丢弃。
 * - 30s 超时终止 worker；应用退出由 `cancelWordStats()` 终止。
 *
 * 统计与索引族写锁无关：这里是只读查询，不取锁、不参与索引任务互斥。
 */
import { Worker } from 'node:worker_threads';
import type { WordStatsScope } from '@shared/types/wordStats.js';
import type { WordStatsReadRequest, WordStatsReadResult } from './wordStatsRead.js';
import type { WordStatsWorkerEvent, WordStatsWorkerRequest } from '../workers/wordStatsWorker.js';

const WORKER_URL = new URL('./wordStatsWorker.js', import.meta.url);
const WORD_STATS_TIMEOUT_MS = 30_000;

export type RunWordStatsRequest = Omit<WordStatsReadRequest, 'songIds'> & {
  songIds?: string[];
  dbPath: string;
  scope: WordStatsScope;
};

interface ActiveRequest {
  requestId: string;
  resolve: (result: WordStatsReadResult) => void;
  reject: (error: Error) => void;
  timeout: NodeJS.Timeout;
}

interface QueuedRequest {
  request: WordStatsWorkerRequest;
  resolve: (result: WordStatsReadResult) => void;
  reject: (error: Error) => void;
}

let worker: Worker | null = null;
let active: ActiveRequest | null = null;
let queued: QueuedRequest | null = null;

function rejectAll(error: Error, terminate: boolean): void {
  const currentWorker = worker;
  worker = null;

  const currentActive = active;
  active = null;
  if (currentActive) {
    clearTimeout(currentActive.timeout);
    currentActive.reject(error);
  }

  const currentQueued = queued;
  queued = null;
  currentQueued?.reject(error);

  if (terminate) {
    void currentWorker?.terminate();
  }
}

function dispatchQueued(): void {
  if (active || !queued) {
    return;
  }

  const current = queued;
  queued = null;
  const target = worker ?? createWorker();
  const requestId = current.request.requestId;

  const timeout = setTimeout(() => {
    if (active?.requestId === requestId) {
      rejectAll(new Error('词频统计请求超时'), true);
    }
  }, WORD_STATS_TIMEOUT_MS);
  timeout.unref?.();

  active = {
    requestId,
    resolve: current.resolve,
    reject: current.reject,
    timeout
  };

  try {
    target.postMessage(current.request);
  } catch (error) {
    rejectAll(error instanceof Error ? error : new Error(String(error)), true);
  }
}

function createWorker(): Worker {
  const created = new Worker(WORKER_URL);
  worker = created;

  created.on('message', (event: WordStatsWorkerEvent) => {
    if (!event || !active || event.requestId !== active.requestId) {
      return;
    }
    const current = active;
    active = null;
    clearTimeout(current.timeout);

    if (event.type === 'done') {
      current.resolve(event.result);
    } else {
      current.reject(toWordStatsRuntimeError(event));
    }
    dispatchQueued();
  });

  created.on('error', (error) => {
    if (worker !== created) {
      return;
    }
    rejectAll(error, true);
  });

  created.on('exit', (code) => {
    if (worker !== created) {
      return;
    }
    rejectAll(
      new Error(code === 0 ? '词频统计 worker 在返回结果前退出' : `词频统计 worker 异常退出（code ${code}）`),
      false
    );
  });

  return created;
}

/** 把 worker 的结构化错误还原成带 code 的 Error；not_ready 依赖这一步穿过线程边界。 */
export function toWordStatsRuntimeError(event: { message: string; code?: string }): Error {
  const error = new Error(event.message);
  if (event.code) {
    Object.assign(error, { code: event.code });
  }
  return error;
}

/** 构造传入词频只读 worker 的消息载荷；所有查询过滤选项（含 `excludeRemote`）均须显式透传。 */
export function buildWordStatsWorkerRequest(requestId: string, input: RunWordStatsRequest): WordStatsWorkerRequest {
  return {
    requestId,
    dbPath: input.dbPath,
    lang: input.lang ?? 'ja',
    posFilter: input.posFilter ?? 'content',
    scope: input.scope,
    songIds: [...new Set((input.songIds ?? []).map((id) => id.trim()).filter((id) => id.length > 0))],
    excludeRemote: Boolean(input.excludeRemote),
    limit: input.limit,
    offset: input.offset,
    sort: input.sort,
    initial: input.initial,
    singleOnly: Boolean(input.singleOnly)
  };
}

/**
 * 发起统计请求。
 *
 * 同一时刻只允许一个在途请求；若已有在途，则只保留最新一个排队请求。被覆盖的
 * 排队 promise 以错误收敛，renderer 的请求序号守卫会把它丢弃。
 */
export function runWordStats(input: RunWordStatsRequest): Promise<WordStatsReadResult> {
  const requestId = `word-stats-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const request = buildWordStatsWorkerRequest(requestId, input);

  return new Promise<WordStatsReadResult>((resolve, reject) => {
    if (active) {
      queued?.reject(new Error('词频统计请求已被更新请求取代'));
      queued = { request, resolve, reject };
      return;
    }

    queued = { request, resolve, reject };
    dispatchQueued();
  });
}

/** 取消在途与排队请求；应用退出时终止 worker。 */
export function cancelWordStats(): void {
  if (!worker && !active && !queued) {
    return;
  }
  rejectAll(new Error('词频统计请求已取消'), true);
}
