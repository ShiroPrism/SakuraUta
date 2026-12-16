import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, get as httpGet } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { handleAudioFileRequest } from '../src/main/handlers/mediaHandlers.js';
import { getAudioMimeType } from '../src/main/services/fileResolver.js';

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

test('handleAudioFileRequest（本地音频）：禁用磁盘缓存、分片响应开放 Range 并校验越界 Range', async () => {
  const tempDir = await mkdtemp(path.join(tmpdir(), 'sakurauta-local-audio-'));
  const totalBytes = 3 * 1024 * 1024 + 123;
  const audioFile = path.join(tempDir, 'sample.flac');
  const payload = Buffer.alloc(totalBytes, 0x41);
  payload.write('fLaC', 0, 'ascii');
  payload.write('TAIL', totalBytes - 4, 'ascii');
  await writeFile(audioFile, payload);

  try {
    await withServer(
      async (req, res) => {
        await handleAudioFileRequest(req, res, async () => ({ kind: 'local', path: audioFile }), getAudioMimeType);
      },
      async (baseUrl) => {
        // 1. 开放式 Range: bytes=0- 应按 2 MiB 分片，避免整首大文件长期占满连接池，且禁止缓存
        const openRes = await fetch(`${baseUrl}/api/audio-file?songId=local-1`, {
          headers: { Range: 'bytes=0-' }
        });
        assert.equal(openRes.status, 206);
        assert.equal(openRes.headers.get('cache-control'), 'no-store');
        assert.equal(openRes.headers.get('content-type'), 'audio/flac');
        assert.equal(openRes.headers.get('content-range'), `bytes 0-2097151/${totalBytes}`);
        assert.equal(openRes.headers.get('content-length'), String(2 * 1024 * 1024));
        const openBuf = Buffer.from(await openRes.arrayBuffer());
        assert.equal(openBuf.length, 2 * 1024 * 1024);
        assert.equal(openBuf.subarray(0, 4).toString('ascii'), 'fLaC');

        // 2. 有界 Range: bytes=0-1023 返回精确 1024 字节
        const boundedRes = await fetch(`${baseUrl}/api/audio-file?songId=local-1`, {
          headers: { Range: 'bytes=0-1023' }
        });
        assert.equal(boundedRes.status, 206);
        assert.equal(boundedRes.headers.get('cache-control'), 'no-store');
        assert.equal(boundedRes.headers.get('content-range'), `bytes 0-1023/${totalBytes}`);
        assert.equal(boundedRes.headers.get('content-length'), '1024');
        const boundedBuf = Buffer.from(await boundedRes.arrayBuffer());
        assert.equal(boundedBuf.length, 1024);

        // 3. 无 Range 返回 200 与 no-store
        const fullRes = await fetch(`${baseUrl}/api/audio-file?songId=local-1`);
        assert.equal(fullRes.status, 200);
        assert.equal(fullRes.headers.get('cache-control'), 'no-store');
        assert.equal(fullRes.headers.get('content-length'), String(totalBytes));
        const fullBuf = Buffer.from(await fullRes.arrayBuffer());
        assert.equal(fullBuf.length, totalBytes);
        assert.equal(fullBuf.subarray(totalBytes - 4).toString('ascii'), 'TAIL');

        // 4. 越界 / 非法 Range 返回 416
        const invalidRes = await fetch(`${baseUrl}/api/audio-file?songId=local-1`, {
          headers: { Range: `bytes=${totalBytes}-` }
        });
        assert.equal(invalidRes.status, 416);
        assert.equal(invalidRes.headers.get('cache-control'), 'no-store');
        assert.equal(invalidRes.headers.get('content-range'), `bytes */${totalBytes}`);
        await invalidRes.arrayBuffer();

        const malformedRes = await fetch(`${baseUrl}/api/audio-file?songId=local-1`, {
          headers: { Range: 'bytes=invalid' }
        });
        assert.equal(malformedRes.status, 416);
        assert.equal(malformedRes.headers.get('content-range'), `bytes */${totalBytes}`);
        await malformedRes.arrayBuffer();
      }
    );
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('handleAudioFileRequest（本地音频）：客户端中途断开时安全清理流且不触发未捕获异常', async () => {
  const tempDir = await mkdtemp(path.join(tmpdir(), 'sakurauta-local-abort-'));
  const audioFile = path.join(tempDir, 'abort.flac');
  await writeFile(audioFile, Buffer.alloc(2 * 1024 * 1024, 0x42));

  try {
    await withServer(
      async (req, res) => {
        await handleAudioFileRequest(req, res, async () => ({ kind: 'local', path: audioFile }), getAudioMimeType);
      },
      async (baseUrl) => {
        await new Promise((resolve, reject) => {
          const req = httpGet(`${baseUrl}/api/audio-file?songId=local-abort`, {
            headers: { Range: 'bytes=0-' }
          });
          req.on('response', (res) => {
            assert.equal(res.statusCode, 206);
            res.once('data', () => {
              req.destroy();
              setTimeout(resolve, 30);
            });
          });
          req.on('error', (error) => {
            if (error?.code === 'ECONNRESET') {
              resolve();
              return;
            }
            reject(error);
          });
        });
      }
    );
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});
