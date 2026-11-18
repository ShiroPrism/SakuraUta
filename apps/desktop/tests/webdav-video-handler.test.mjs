import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';

import { WebDavError } from '@okashi/indexer';
import { handleVideoFileRequest } from '../src/main/handlers/mediaHandlers.ts';
import { getVideoMimeType } from '../src/main/services/videoResolver.ts';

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

test('WebDAV 视频端点透传 206 / Content-Range / Content-Length', async () => {
  let observedRange;
  await withServer(
    async (req, res) => {
      await handleVideoFileRequest(
        req,
        res,
        async () => ({
          kind: 'webdav',
          connectionId: 'source-aaaa1111',
          remotePath: '/动画/01.mkv',
          sizeBytes: 100
        }),
        getVideoMimeType,
        async (source, range) => {
          observedRange = range;
          assert.equal(source.remotePath, '/动画/01.mkv');
          return {
            status: 206,
            contentRange: 'bytes 10-19/100',
            contentLength: 10,
            acceptRanges: 'bytes',
            body: Readable.from([Buffer.from('0123456789')])
          };
        }
      );
    },
    async (baseUrl) => {
      const response = await fetch(
        `${baseUrl}/api/video-file?songId=video%3Awebdav%3Asource-aaaa1111%3A%E5%8A%A8%E7%94%BB%2F01`,
        {
          headers: { Range: 'bytes=10-19' }
        }
      );
      assert.equal(response.status, 206);
      assert.equal(response.headers.get('content-range'), 'bytes 10-19/100');
      assert.equal(response.headers.get('content-length'), '10');
      assert.equal(response.headers.get('accept-ranges'), 'bytes');
      assert.equal(response.headers.get('content-type'), 'video/x-matroska');
      assert.equal(await response.text(), '0123456789');
      assert.deepEqual(observedRange, { start: 10, end: 19 });
    }
  );
});

test('WebDAV 服务器忽略 Range 时端点明确 502，不伪装可 seek', async () => {
  await withServer(
    async (req, res) => {
      await handleVideoFileRequest(
        req,
        res,
        async () => ({
          kind: 'webdav',
          connectionId: 'source-aaaa1111',
          remotePath: '/动画/01.mkv',
          sizeBytes: 100
        }),
        getVideoMimeType,
        async () => {
          throw new WebDavError('range_ignored', 'server ignored range', 200);
        }
      );
    },
    async (baseUrl) => {
      const response = await fetch(
        `${baseUrl}/api/video-file?songId=video%3Awebdav%3Asource-aaaa1111%3A%E5%8A%A8%E7%94%BB%2F01`,
        {
          headers: { Range: 'bytes=0-' }
        }
      );
      assert.equal(response.status, 502);
      assert.match(await response.text(), /ignored range/i);
    }
  );
});
