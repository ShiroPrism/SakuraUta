/**
 * WorkerAnalyzer 的生命周期与失败边界。
 *
 * 不加载词典、不 spawn 真实 worker：只验证「请求必须有终态」这一契约 ——
 * terminate / 降级 / 超时都必须 reject 在途请求，不能留悬挂 Promise。
 * （实测形态：增量索引收尾 terminate 旧 worker 时，主进程 `/api/song-lines`
 * 逐行 `analyze` 永不返回，歌词面板永久空白。）
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WorkerAnalyzer,
  NLP_ANALYZE_BATCH_BASE_TIMEOUT_MS,
  NLP_ANALYZE_BATCH_PER_LINE_TIMEOUT_MS,
  NLP_ANALYZE_TIMEOUT_MS,
  NLP_WARMUP_TIMEOUT_MS,
  requestTimeoutMs
} from '../src/worker-analyzer.js';

interface PendingProbe {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

const analyzerInternals = (analyzer: WorkerAnalyzer) =>
  analyzer as unknown as {
    worker: unknown;
    pending: Map<number, PendingProbe>;
    sendRequest: (req: unknown) => Promise<unknown>;
    handleResponse: (res: unknown) => void;
  };

test('超时分档：预热 30s / 单行 10s / 批量按行数线性', () => {
  assert.equal(NLP_WARMUP_TIMEOUT_MS, 30_000);
  assert.equal(NLP_ANALYZE_TIMEOUT_MS, 10_000);
  assert.equal(requestTimeoutMs({ id: 1, type: 'warmup' }), 30_000);
  assert.equal(requestTimeoutMs({ id: 2, type: 'analyze', text: 'x', context: null }), 10_000);
  assert.equal(requestTimeoutMs({ id: 3, type: 'analyzeForSearch', text: 'x' }), 10_000);
  assert.equal(
    requestTimeoutMs({ id: 4, type: 'analyzeBatch', texts: new Array(250).fill('x') }),
    NLP_ANALYZE_BATCH_BASE_TIMEOUT_MS + NLP_ANALYZE_BATCH_PER_LINE_TIMEOUT_MS * 250
  );
});

test('worker 未初始化时请求立即失败，不悬挂', async () => {
  const analyzer = new WorkerAnalyzer({ dictDir: '/nonexistent' });
  await assert.rejects(
    analyzerInternals(analyzer).sendRequest({ id: 1, type: 'analyze', text: 'x', context: null }),
    /worker not initialized/
  );
});

test('sendRequest 超时后摘掉登记并 reject，迟到响应被忽略', async (t) => {
  const analyzer = new WorkerAnalyzer({ dictDir: '/nonexistent' });
  const internals = analyzerInternals(analyzer);
  internals.worker = {
    postMessage: () => {
      // 真实 worker 不会回包：模拟「已死但未退出」的挂起。
    },
    terminate: async () => 0
  };

  t.mock.timers.enable({ apis: ['setTimeout'] });
  const request = internals.sendRequest({ id: 42, type: 'analyze', text: 'x', context: null });
  const settled = assert.rejects(request, /analyzer request timed out: analyze/);
  t.mock.timers.tick(NLP_ANALYZE_TIMEOUT_MS);
  await settled;

  assert.equal(internals.pending.size, 0, '超时后不得留在途登记');
  assert.doesNotThrow(() => internals.handleResponse({ id: 42, ok: true, tokens: [] }));
  await analyzer.terminate();
});

test('terminate() 必须 reject 全部在途请求，而不是只清空', async () => {
  const analyzer = new WorkerAnalyzer({ dictDir: '/nonexistent' });
  const internals = analyzerInternals(analyzer);
  const rejections: Error[] = [];
  internals.pending.set(7, {
    resolve: () => {
      assert.fail('在途请求不得被 resolve');
    },
    reject: (error: Error) => {
      rejections.push(error);
    }
  });

  await analyzer.terminate();

  assert.equal(rejections.length, 1);
  assert.match(rejections[0].message, /analyzer terminated/);
  assert.equal(internals.pending.size, 0);
});
