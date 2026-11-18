/**
 * 词典切换与索引族互斥（ADR-0020 / ADR-0068）：
 * 索引启动前要比较 desired / effective，切换请求若落在该窗口会制造新旧词典混写。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

import { handleTokenizerDictionarySelectRequest } from '../src/main/handlers/tokenizerDictionaryHandlers.ts';

async function withServer(dispatch, run) {
  const server = createServer(dispatch);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(() => resolve()));
  }
}

function makeFixture({ rebuilding = false, indexing = false, indexTaskRunning = indexing } = {}) {
  let selects = 0;
  return {
    get selects() {
      return selects;
    },
    context: {
      getStatus: async () => ({}),
      startDownload: () => ({ started: false }),
      select: async (id) => {
        selects += 1;
        return { ok: true, rebuildRequired: id !== 'ipadic' };
      },
      remove: async () => ({ removed: false }),
      isDownloading: () => false,
      isRebuilding: () => rebuilding,
      isIndexTaskRunning: () => indexTaskRunning,
      isIndexing: () => indexing
    }
  };
}

async function dispatch(req, res, context) {
  if (await handleTokenizerDictionarySelectRequest(req, res, context)) return;
  res.writeHead(404).end(JSON.stringify({ error: 'not found' }));
}

async function select(baseUrl, id) {
  return fetch(`${baseUrl}/api/tokenizer-dictionaries/select`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id })
  });
}

test('索引或重建中拒绝切换词典，且不写 desired', async () => {
  for (const state of [{ rebuilding: true }, { indexing: true }]) {
    const fixture = makeFixture(state);
    await withServer(
      (req, res) => dispatch(req, res, fixture.context),
      async (baseUrl) => {
        const response = await select(baseUrl, 'ipadic-neologd');
        assert.equal(response.status, 409);
        assert.match((await response.json()).error, /正在索引或重建/);
        assert.equal(fixture.selects, 0);
      }
    );
  }
});

test('空闲时切换词典仍走原接口', async () => {
  const fixture = makeFixture();
  await withServer(
    (req, res) => dispatch(req, res, fixture.context),
    async (baseUrl) => {
      const response = await select(baseUrl, 'ipadic-neologd');
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { selected: 'ipadic-neologd', rebuildRequired: true });
      assert.equal(fixture.selects, 1);
    }
  );
});

test('只有后台富化 / 回填在跑时允许切换词典（真正阻塞的是 index 任务）', async () => {
  const fixture = makeFixture({ indexing: true, indexTaskRunning: false });
  await withServer(
    (req, res) => dispatch(req, res, fixture.context),
    async (baseUrl) => {
      const response = await select(baseUrl, 'ipadic-neologd');
      assert.equal(response.status, 200);
      assert.equal(fixture.selects, 1);
    }
  );
});
