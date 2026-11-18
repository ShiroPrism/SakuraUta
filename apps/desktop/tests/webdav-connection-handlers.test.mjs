import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

import {
  handleWebDavConnectionDeleteRequest,
  handleWebDavConnectionSaveRequest,
  handleWebDavPreflightRequest
} from '../src/main/handlers/webDavHandlers.ts';
import { WebDavConflictError, WebDavValidationError } from '../src/main/services/webDavValidationError.ts';

async function withServer(handler, run) {
  const server = createServer(handler);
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

function baseContext(overrides = {}) {
  return {
    testConnection: async () => ({ ok: true, message: '连接成功' }),
    listDirectory: async () => ({ path: '/', entries: [] }),
    preflight: async (connectionId) => ({
      connectionId,
      status: 'ok',
      message: '连接正常（尚未选择目录）',
      roots: []
    }),
    saveConnection: async (input) => ({
      id: input.id ?? 'connection-aaaa1111',
      label: input.label ?? 'nas.example.test',
      baseUrl: input.baseUrl,
      username: input.username,
      roots: [],
      hasPassword: Boolean(input.password)
    }),
    removeConnection: async () => undefined,
    isIndexBusy: () => false,
    ...overrides
  };
}

async function dispatch(req, res, ctx) {
  if (await handleWebDavConnectionSaveRequest(req, res, ctx)) return;
  if (await handleWebDavConnectionDeleteRequest(req, res, ctx)) return;
  if (await handleWebDavPreflightRequest(req, res, ctx)) return;
  res.writeHead(404).end(JSON.stringify({ error: 'not found' }));
}

test('保存连接端点：零根保存、409 冲突与索引忙、400 校验', async () => {
  let savedInput;
  await withServer(
    (req, res) =>
      dispatch(
        req,
        res,
        baseContext({
          saveConnection: async (input) => {
            savedInput = input;
            return {
              id: 'connection-aaaa1111',
              label: 'NAS',
              baseUrl: input.baseUrl,
              username: input.username,
              roots: [],
              hasPassword: true
            };
          }
        })
      ),
    async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/webdav/connections`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label: 'NAS',
          baseUrl: 'http://nas.example.test/dav',
          username: 'alice',
          password: 'secret'
        })
      });
      assert.equal(response.status, 200);
      const payload = await response.json();
      assert.equal(payload.connection.id, 'connection-aaaa1111');
      assert.deepEqual(payload.connection.roots, []);
      assert.equal(payload.connection.hasPassword, true);
      assert.equal(savedInput.password, 'secret');
    }
  );

  await withServer(
    (req, res) =>
      dispatch(
        req,
        res,
        baseContext({
          saveConnection: async () => {
            throw new WebDavConflictError('已有连接「NAS」使用相同地址与用户名，请直接使用该连接');
          }
        })
      ),
    async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/webdav/connections`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseUrl: 'http://nas.example.test/dav', username: 'alice' })
      });
      assert.equal(response.status, 409);
      assert.match((await response.json()).error, /已有连接/);
    }
  );

  await withServer(
    (req, res) => dispatch(req, res, baseContext({ isIndexBusy: () => true })),
    async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/webdav/connections`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseUrl: 'http://nas.example.test/dav', username: 'alice' })
      });
      assert.equal(response.status, 409);
      assert.match((await response.json()).error, /索引进行中/);
    }
  );

  await withServer(
    (req, res) =>
      dispatch(
        req,
        res,
        baseContext({
          saveConnection: async () => {
            throw new WebDavValidationError('WebDAV URL 无效');
          }
        })
      ),
    async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/webdav/connections`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseUrl: 'not-a-url', username: 'alice' })
      });
      assert.equal(response.status, 400);
      assert.equal((await response.json()).error, 'WebDAV URL 无效');
    }
  );
});

test('删除连接端点：立即删除、缺 id 400、索引忙 409', async () => {
  let removedId = '';
  await withServer(
    (req, res) =>
      dispatch(
        req,
        res,
        baseContext({
          removeConnection: async (connectionId) => {
            removedId = connectionId;
          }
        })
      ),
    async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/webdav/connections?id=connection-aaaa1111`, {
        method: 'DELETE'
      });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { success: true });
      assert.equal(removedId, 'connection-aaaa1111');
    }
  );

  await withServer(
    (req, res) => dispatch(req, res, baseContext()),
    async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/webdav/connections`, { method: 'DELETE' });
      assert.equal(response.status, 400);
    }
  );

  await withServer(
    (req, res) => dispatch(req, res, baseContext({ isIndexBusy: () => true })),
    async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/webdav/connections?id=connection-aaaa1111`, {
        method: 'DELETE'
      });
      assert.equal(response.status, 409);
    }
  );
});

test('连接状态端点按 connectionId 返回分层结果', async () => {
  await withServer(
    (req, res) => dispatch(req, res, baseContext()),
    async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/webdav/preflight`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ connectionId: 'connection-aaaa1111' })
      });
      assert.equal(response.status, 200);
      const payload = await response.json();
      assert.equal(payload.connectionId, 'connection-aaaa1111');
      assert.equal(payload.status, 'ok');
      assert.deepEqual(payload.roots, []);
    }
  );

  await withServer(
    (req, res) => dispatch(req, res, baseContext()),
    async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/webdav/preflight`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceId: 'legacy' })
      });
      assert.equal(response.status, 400);
      assert.match((await response.json()).error, /connectionId/);
    }
  );
});
