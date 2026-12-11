import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

import { FIRST_LAUNCH_PREVIEW_API_PORT, FIRST_LAUNCH_PREVIEW_RENDERER_PORT } from '../src/shared/firstLaunchPreview.ts';
import { listenInProcessApiServer } from '../src/main/server/apiServerListen.ts';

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

test('预览 API 遇到端口占用必须拒绝，正常 API 保留窗口可用降级', async () => {
  const blocker = createServer((_req, res) => res.end());
  const previewCandidate = createServer((_req, res) => res.end());
  const normalCandidate = createServer((_req, res) => res.end());
  const errors = [];
  const originalConsoleError = console.error;
  console.error = (message) => errors.push(String(message));
  try {
    const busyPort = await listenOnRandomPort(blocker);

    await assert.rejects(
      listenInProcessApiServer(previewCandidate, busyPort, true),
      (error) => error?.code === 'EADDRINUSE'
    );
    assert.equal(previewCandidate.listening, false);

    await listenInProcessApiServer(normalCandidate, busyPort, false);
    assert.equal(normalCandidate.listening, false);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /window will still open/);
  } finally {
    console.error = originalConsoleError;
    await closeServer(previewCandidate);
    await closeServer(normalCandidate);
    await closeServer(blocker);
  }
});
