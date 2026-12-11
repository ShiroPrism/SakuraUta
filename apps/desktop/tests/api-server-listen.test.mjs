import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

import { FIRST_LAUNCH_PREVIEW_API_PORT, FIRST_LAUNCH_PREVIEW_RENDERER_PORT } from '../src/shared/firstLaunchPreview.ts';
import { isLoopbackHostHeader, listenInProcessApiServer } from '../src/main/server/apiServerListen.ts';

async function listenOnRandomPort(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  return server.address().port;
}

async function closeServer(server) {
  if (!server.listening) {
    return;
  }
  await new Promise((resolve) => server.close(() => resolve()));
}

test('首次启动预览端口与正常桌面端口隔离', () => {
  assert.equal(FIRST_LAUNCH_PREVIEW_API_PORT, 3002);
  assert.equal(FIRST_LAUNCH_PREVIEW_RENDERER_PORT, 5174);
  assert.notEqual(FIRST_LAUNCH_PREVIEW_API_PORT, 3001);
  assert.notEqual(FIRST_LAUNCH_PREVIEW_RENDERER_PORT, 5173);
});

test('listenInProcessApiServer 支持 port=0 动态分配空闲端口', async () => {
  const server = createServer((_req, res) => res.end());
  try {
    const port = await listenInProcessApiServer(server, 0);
    assert.ok(Number.isInteger(port) && port >= 1 && port <= 65535);
    assert.equal(server.listening, true);
  } finally {
    await closeServer(server);
  }
});

test('端口占用时仅在 fallbackToEphemeral=true 且未禁止回退时切到空闲端口', async () => {
  const blocker = createServer((_req, res) => res.end());
  const previewCandidate = createServer((_req, res) => res.end());
  const strictCandidate = createServer((_req, res) => res.end());
  const fallbackCandidate = createServer((_req, res) => res.end());
  const warnings = [];
  const originalConsoleWarn = console.warn;
  console.warn = (message) => warnings.push(String(message));
  try {
    const busyPort = await listenOnRandomPort(blocker);

    await assert.rejects(
      listenInProcessApiServer(previewCandidate, busyPort, { failOnPortInUse: true, fallbackToEphemeral: true }),
      (error) => error?.code === 'EADDRINUSE'
    );
    assert.equal(previewCandidate.listening, false);

    await assert.rejects(listenInProcessApiServer(strictCandidate, busyPort), (error) => error?.code === 'EADDRINUSE');
    assert.equal(strictCandidate.listening, false);

    const resolvedPort = await listenInProcessApiServer(fallbackCandidate, busyPort, { fallbackToEphemeral: true });
    assert.equal(fallbackCandidate.listening, true);
    assert.notEqual(resolvedPort, busyPort);
    assert.ok(resolvedPort >= 1 && resolvedPort <= 65535);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /falling back to an ephemeral port/);
  } finally {
    console.warn = originalConsoleWarn;
    await closeServer(previewCandidate);
    await closeServer(strictCandidate);
    await closeServer(fallbackCandidate);
    await closeServer(blocker);
  }
});

test('isLoopbackHostHeader 只放行本地回环 Host，拦截外域 Host', () => {
  assert.equal(isLoopbackHostHeader(undefined), true);
  assert.equal(isLoopbackHostHeader('127.0.0.1:3001'), true);
  assert.equal(isLoopbackHostHeader('localhost:54321'), true);
  assert.equal(isLoopbackHostHeader('[::1]:3001'), true);
  assert.equal(isLoopbackHostHeader('evil.example.com'), false);
  assert.equal(isLoopbackHostHeader('127.0.0.1.evil.com:3001'), false);
  assert.equal(isLoopbackHostHeader('192.168.1.10:3001'), false);
});
