import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, get as httpGet } from 'node:http';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import Database from 'better-sqlite3';

import { externalAudioCacheKey, serializeSutaBundle, youtubeAudioCacheKey } from '@okashi/core';
import {
  handleAudioErrorRequest,
  handleAudioFileRequest,
  handleCoverFileRequest
} from '../src/main/handlers/mediaHandlers.js';
import {
  clearPathCaches,
  getAudioMimeType,
  getImageMimeType,
  listExternalAudioCacheKeys,
  resolveAudioPath,
  resolveAudioSource,
  resolveCoverSource
} from '../src/main/services/fileResolver.js';
import { closeIndexReadDbs } from '../src/main/services/indexDb.js';
import {
  ensureCachedAudioWithFetcher,
  getCachedAudio,
  openCachedAudio,
  runMaintenance
} from '../src/main/services/remoteAudioCacheService.js';
import { RemoteMediaError } from '../src/main/services/remoteMediaError.js';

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

test('handleAudioFileRequest：多平台外链音源透传 200 与 206 Range 流，并透传 RemoteMediaError 状态码', async () => {
  let observedRange;
  let nextMode = 'ok-200';

  await withServer(
    async (req, res) => {
      await handleAudioFileRequest(
        req,
        res,
        async () => ({
          kind: 'external',
          sources: { netease: ['2139365702'], youtube: ['dQw4w9WgXcQ'] },
          textPath: 'F:/fake/a.suta'
        }),
        getAudioMimeType,
        async (_songId, sources, rangeHeader) => {
          assert.deepEqual(sources, { netease: ['2139365702'], youtube: ['dQw4w9WgXcQ'] });
          observedRange = rangeHeader;
          if (nextMode === 'login') {
            throw new RemoteMediaError('youtube_login_required', 'YouTube 要求验证登录');
          }
          if (nextMode === 'unplayable') {
            throw new RemoteMediaError('youtube_unplayable', '该 YouTube 视频不可播放');
          }
          if (nextMode === 'sandbox') {
            throw new RemoteMediaError('sandbox_unavailable', 'YouTube 沙箱不可用');
          }
          if (rangeHeader) {
            return {
              status: 206,
              headers: {
                'Accept-Ranges': 'bytes',
                'Content-Range': 'bytes 2-5/10',
                'Content-Length': '4',
                'Content-Type': 'audio/webm'
              },
              body: Readable.from([Buffer.from('2345')]),
              abort: () => undefined
            };
          }
          return {
            status: 200,
            headers: {
              'Accept-Ranges': 'bytes',
              'Content-Length': '10',
              'Content-Type': 'audio/webm'
            },
            body: Readable.from([Buffer.from('0123456789')]),
            abort: () => undefined
          };
        }
      );
    },
    async (baseUrl) => {
      const fullRes = await fetch(`${baseUrl}/api/audio-file?songId=YT-Test`);
      assert.equal(fullRes.status, 200);
      assert.equal(fullRes.headers.get('content-type'), 'audio/webm');
      assert.equal(fullRes.headers.get('accept-ranges'), 'bytes');
      assert.equal(await fullRes.text(), '0123456789');

      nextMode = 'ok-206';
      const rangeRes = await fetch(`${baseUrl}/api/audio-file?songId=YT-Test`, {
        headers: { Range: 'bytes=2-5' }
      });
      assert.equal(rangeRes.status, 206);
      assert.equal(observedRange, 'bytes=2-5');
      assert.equal(rangeRes.headers.get('content-range'), 'bytes 2-5/10');
      assert.equal(rangeRes.headers.get('content-length'), '4');
      assert.equal(await rangeRes.text(), '2345');

      nextMode = 'login';
      const loginRes = await fetch(`${baseUrl}/api/audio-file?songId=YT-Test`);
      assert.equal(loginRes.status, 403);
      assert.match((await loginRes.json()).error, /登录/);

      nextMode = 'unplayable';
      const unplayableRes = await fetch(`${baseUrl}/api/audio-file?songId=YT-Test`);
      assert.equal(unplayableRes.status, 404);
      assert.match((await unplayableRes.json()).error, /不可播放/);

      nextMode = 'sandbox';
      const sandboxRes = await fetch(`${baseUrl}/api/audio-file?songId=YT-Test`);
      assert.equal(sandboxRes.status, 503);
      assert.match((await sandboxRes.json()).error, /沙箱/);
    }
  );
});

test('handleCoverFileRequest：外链封面流与 404 处理', async () => {
  let thumbAvailable = true;
  await withServer(
    async (req, res) => {
      await handleCoverFileRequest(
        req,
        res,
        async () => ({ kind: 'external-cover', sources: { netease: [], youtube: ['dQw4w9WgXcQ'] } }),
        getImageMimeType,
        async (sources) => {
          assert.deepEqual(sources, { netease: [], youtube: ['dQw4w9WgXcQ'] });
          if (!thumbAvailable) {
            return null;
          }
          return {
            contentType: 'image/jpeg',
            contentLength: 4,
            body: Readable.from([Buffer.from('JPEG')]),
            abort: () => undefined
          };
        }
      );
    },
    async (baseUrl) => {
      const hitRes = await fetch(`${baseUrl}/api/cover-file?songId=YT-Test`);
      assert.equal(hitRes.status, 200);
      assert.equal(hitRes.headers.get('content-type'), 'image/jpeg');
      assert.equal(hitRes.headers.get('content-length'), '4');
      assert.equal(await hitRes.text(), 'JPEG');

      thumbAvailable = false;
      const missRes = await fetch(`${baseUrl}/api/cover-file?songId=YT-Test`);
      assert.equal(missRes.status, 404);
    }
  );
});

test('fileResolver：多平台外链条目正确解析音源与缓存键', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-ext-resolver-'));
  const dbPath = path.join(dir, 'index.sqlite');
  const sutaPath = path.join(dir, 'Artist - Multi Song.suta');
  await writeFile(
    sutaPath,
    serializeSutaBundle({
      audioSources: {
        netease: ['https://music.163.com/song?id=2139365702'],
        youtube: ['https://youtu.be/dQw4w9WgXcQ']
      },
      lrc: ['[00:01.00]君の夢'],
      grammar: { schemaVersion: 4 }
    }),
    'utf8'
  );

  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE song_state (
      song_id TEXT PRIMARY KEY,
      media_path TEXT NOT NULL,
      text_path TEXT NOT NULL,
      media_kind TEXT NOT NULL DEFAULT 'audio',
      source_id TEXT DEFAULT NULL,
      duration_sec REAL DEFAULT 0
    );
  `);
  db.prepare(
    `INSERT INTO song_state (song_id, media_path, text_path, media_kind, source_id, duration_sec)
     VALUES (?, ?, ?, 'audio', 'external:multi', 213)`
  ).run('Artist - Multi Song', 'netease:2139365702;youtube:dQw4w9WgXcQ', sutaPath);
  db.close();

  try {
    clearPathCaches();
    const resolved = await resolveAudioSource(dbPath, 'Artist - Multi Song');
    assert.deepEqual(resolved, {
      kind: 'external',
      sources: { netease: ['2139365702'], youtube: ['dQw4w9WgXcQ'] },
      textPath: sutaPath
    });
    assert.equal(await resolveAudioPath(dbPath, 'Artist - Multi Song'), null);
    assert.deepEqual(listExternalAudioCacheKeys(dbPath), [
      externalAudioCacheKey('Artist - Multi Song', 'netease', '2139365702'),
      externalAudioCacheKey('Artist - Multi Song', 'youtube', 'dQw4w9WgXcQ')
    ]);
  } finally {
    closeIndexReadDbs();
    clearPathCaches();
    await rm(dir, { recursive: true, force: true });
  }
});

test('remoteAudioCacheService：ensureCachedAudioWithFetcher 原子落盘、首字节拒绝错误页、runMaintenance 保留外链缓存 key', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-yt-cache-'));
  const dbPath = path.join(dir, 'index.sqlite');
  await mkdir(path.join(dir, 'cache', 'remote-audio'), { recursive: true });

  const keepKey = youtubeAudioCacheKey('Artist - YT Track', 'dQw4w9WgXcQ');
  const orphanKey = youtubeAudioCacheKey('Artist - Removed Track', 'abcdefghijk');
  const badKey = youtubeAudioCacheKey('Artist - Bad HTML', '12345678901');

  try {
    await ensureCachedAudioWithFetcher(dbPath, keepKey, async () => ({
      contentType: 'audio/webm',
      writeToPart: async (partPath) => {
        const bytes = Buffer.from('OggS-fake-opus-stream');
        await writeFile(partPath, bytes);
        return bytes.length;
      }
    }));

    const cached = getCachedAudio(dbPath, keepKey);
    assert.ok(cached, '合法音频流应完成 .part -> .bin 落盘');
    assert.equal(cached.contentType, 'audio/webm');

    const fullOpen = openCachedAudio(dbPath, keepKey);
    assert.equal(fullOpen?.status, 200);
    fullOpen?.body.destroy();

    const rangeOpen = openCachedAudio(dbPath, keepKey, 'bytes=0-3');
    assert.equal(rangeOpen?.status, 206);
    assert.equal(rangeOpen?.headers['Content-Range'], 'bytes 0-3/21');
    const chunks = [];
    for await (const chunk of rangeOpen.body) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    assert.equal(Buffer.concat(chunks).toString('utf8'), 'OggS');

    // 首字节为 `<` / `{` 时应被拒绝（内部记错并清理 .part，不落盘 .bin）
    await ensureCachedAudioWithFetcher(dbPath, badKey, async () => ({
      contentType: 'audio/webm',
      writeToPart: async (partPath) => {
        const bytes = Buffer.from('<!doctype html><html>blocked</html>');
        await writeFile(partPath, bytes);
        return bytes.length;
      }
    }));
    assert.equal(getCachedAudio(dbPath, badKey), null);

    // 写入孤儿外链缓存条目，验证 runMaintenance 与 null 保护
    await ensureCachedAudioWithFetcher(dbPath, orphanKey, async () => ({
      contentType: 'audio/mp4',
      writeToPart: async (partPath) => {
        const bytes = Buffer.from('\x00\x00\x00\x18ftypmp42');
        await writeFile(partPath, bytes);
        return bytes.length;
      }
    }));
    const orphanFile = getCachedAudio(dbPath, orphanKey)?.file;
    assert.ok(orphanFile && existsSync(orphanFile));

    // null = 跳过孤儿清理
    await runMaintenance(dbPath, () => null);
    assert.equal(existsSync(cached.file), true);
    assert.equal(existsSync(orphanFile), true);

    // 仅传入 keepKey → orphanKey 被清、keepKey 保留
    await runMaintenance(dbPath, () => [keepKey]);
    assert.equal(existsSync(cached.file), true);
    assert.equal(existsSync(orphanFile), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('resolveCoverSource + handleCoverFileRequest：同名本地封面优先，目录 folder.jpg 仅作离线兜底而不遮蔽外链专辑封面', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-ext-cover-'));
  const dbPath = path.join(dir, 'index.sqlite');
  const sutaPath = path.join(dir, 'Artist - YT Cover Track.suta');
  const folderCoverPath = path.join(dir, 'folder.jpg');
  const stemCoverPath = path.join(dir, 'Artist - YT Cover Track.jpg');
  await writeFile(
    sutaPath,
    serializeSutaBundle({
      audioSources: { youtube: ['Ci_zad39Uhw'] },
      lrc: ['[00:01.00]test'],
      grammar: { schemaVersion: 4 }
    }),
    'utf8'
  );
  await writeFile(folderCoverPath, Buffer.from('FOLDER-JPG'));

  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE song_state (
      song_id TEXT PRIMARY KEY,
      media_path TEXT NOT NULL,
      text_path TEXT NOT NULL,
      media_kind TEXT NOT NULL DEFAULT 'audio',
      source_id TEXT DEFAULT NULL
    );
  `);
  db.prepare(
    `INSERT INTO song_state (song_id, media_path, text_path, media_kind, source_id)
     VALUES (?, ?, ?, 'audio', 'external:youtube')`
  ).run('Artist - YT Cover Track', 'youtube:Ci_zad39Uhw', sutaPath);
  db.close();

  try {
    clearPathCaches();
    // 仅有目录级 folder.jpg 时，应优先走外链封面并保留 folder.jpg 作 fallbackPath
    const withFolderOnly = await resolveCoverSource(dbPath, 'Artist - YT Cover Track');
    assert.deepEqual(withFolderOnly, {
      kind: 'external-cover',
      sources: { netease: [], youtube: ['Ci_zad39Uhw'] },
      fallbackPath: folderCoverPath
    });

    // handleCoverFileRequest 在远端返回 null 时回落到本地 fallbackPath，否则返 404
    await withServer(
      async (req, res) => {
        await handleCoverFileRequest(
          req,
          res,
          async (requestedId) =>
            requestedId === 'no-fallback'
              ? { kind: 'external-cover', sources: { netease: [], youtube: ['Ci_zad39Uhw'] } }
              : resolveCoverSource(dbPath, requestedId),
          getImageMimeType,
          async () => null
        );
      },
      async (baseUrl) => {
        const fallbackRes = await fetch(
          `${baseUrl}/api/cover-file?songId=${encodeURIComponent('Artist - YT Cover Track')}`
        );
        assert.equal(fallbackRes.status, 200);
        assert.equal(fallbackRes.headers.get('content-type'), 'image/jpeg');
        assert.equal(await fallbackRes.text(), 'FOLDER-JPG');

        const missRes = await fetch(`${baseUrl}/api/cover-file?songId=no-fallback`);
        assert.equal(missRes.status, 404);
      }
    );

    // 放同名 <曲名>.jpg 时，本地单曲封面优先于 YouTube 远程封面
    await writeFile(stemCoverPath, Buffer.from('STEM-JPG'));
    const withStemCover = await resolveCoverSource(dbPath, 'Artist - YT Cover Track');
    assert.deepEqual(withStemCover, {
      kind: 'file',
      path: stemCoverPath
    });
  } finally {
    closeIndexReadDbs();
    clearPathCaches();
    await rm(dir, { recursive: true, force: true });
  }
});

test('handleAudioFileRequest：外链音频流在客户端中途断开时不触发未捕获 AbortError', async () => {
  const uncaughtErrors = [];
  const unhandledRejections = [];
  const onUncaught = (error) => uncaughtErrors.push(error);
  const onUnhandled = (reason) => unhandledRejections.push(reason);
  process.on('uncaughtException', onUncaught);
  process.on('unhandledRejection', onUnhandled);

  let upstreamAborted = false;
  let resolveAborted;
  const abortedPromise = new Promise((resolve) => {
    resolveAborted = resolve;
  });

  try {
    await withServer(
      (req, res) => {
        res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': '1000000' });
        res.write(Buffer.alloc(16384, 0x61));
        req.on('close', () => {
          if (!res.destroyed) {
            res.destroy();
          }
        });
      },
      async (upstreamUrl) => {
        await withServer(
          async (req, res) => {
            await handleAudioFileRequest(
              req,
              res,
              async () => ({
                kind: 'external',
                sources: { netease: ['2139365702'], youtube: [] },
                textPath: 'F:/fake/a.suta'
              }),
              getAudioMimeType,
              async () => {
                const controller = new AbortController();
                const upstreamRes = await fetch(upstreamUrl, { signal: controller.signal });
                return {
                  status: upstreamRes.status,
                  headers: {
                    'Accept-Ranges': 'bytes',
                    'Content-Length': '1000000',
                    'Content-Type': 'audio/mpeg'
                  },
                  body: Readable.fromWeb(upstreamRes.body),
                  abort: () => {
                    upstreamAborted = true;
                    controller.abort();
                    resolveAborted();
                  }
                };
              }
            );
          },
          async (baseUrl) => {
            await new Promise((resolve) => {
              const clientReq = httpGet(`${baseUrl}/api/audio-file?songId=NT-Abort-Mid`, (clientRes) => {
                clientRes.once('data', () => {
                  clientReq.destroy();
                  resolve();
                });
              });
              clientReq.on('error', () => undefined);
            });
            await abortedPromise;
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
        );
      }
    );

    assert.equal(upstreamAborted, true);
    assert.deepEqual(uncaughtErrors, []);
    assert.deepEqual(unhandledRejections, []);
  } finally {
    process.off('uncaughtException', onUncaught);
    process.off('unhandledRejection', onUnhandled);
  }
});

test('handleAudioFileRequest：客户端在 openExternalAudioStream 返回前断开时不触发未捕获 AbortError', async () => {
  const uncaughtErrors = [];
  const unhandledRejections = [];
  const onUncaught = (error) => uncaughtErrors.push(error);
  const onUnhandled = (reason) => unhandledRejections.push(reason);
  process.on('uncaughtException', onUncaught);
  process.on('unhandledRejection', onUnhandled);

  let upstreamAborted = false;
  let resolveOpened;
  const openedPromise = new Promise((resolve) => {
    resolveOpened = resolve;
  });
  let releaseUpstream;
  const upstreamGate = new Promise((resolve) => {
    releaseUpstream = resolve;
  });
  let resolveAborted;
  const abortedPromise = new Promise((resolve) => {
    resolveAborted = resolve;
  });

  try {
    await withServer(
      (req, res) => {
        res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': '1000000' });
        res.write(Buffer.alloc(16384, 0x62));
        req.on('close', () => {
          if (!res.destroyed) {
            res.destroy();
          }
        });
      },
      async (upstreamUrl) => {
        await withServer(
          async (req, res) => {
            await handleAudioFileRequest(
              req,
              res,
              async () => ({
                kind: 'external',
                sources: { netease: ['2139365702'], youtube: [] },
                textPath: 'F:/fake/a.suta'
              }),
              getAudioMimeType,
              async () => {
                resolveOpened();
                await upstreamGate;
                const controller = new AbortController();
                const upstreamRes = await fetch(upstreamUrl, { signal: controller.signal });
                return {
                  status: upstreamRes.status,
                  headers: {
                    'Accept-Ranges': 'bytes',
                    'Content-Length': '1000000',
                    'Content-Type': 'audio/mpeg'
                  },
                  body: Readable.fromWeb(upstreamRes.body),
                  abort: () => {
                    upstreamAborted = true;
                    controller.abort();
                    resolveAborted();
                  }
                };
              }
            );
          },
          async (baseUrl) => {
            const clientReq = httpGet(`${baseUrl}/api/audio-file?songId=NT-Abort-Early`);
            clientReq.on('error', () => undefined);
            await openedPromise;
            clientReq.destroy();
            await new Promise((resolve) => setTimeout(resolve, 30));
            releaseUpstream();
            await abortedPromise;
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
        );
      }
    );

    assert.equal(upstreamAborted, true);
    assert.deepEqual(uncaughtErrors, []);
    assert.deepEqual(unhandledRejections, []);
  } finally {
    process.off('uncaughtException', onUncaught);
    process.off('unhandledRejection', onUnhandled);
  }
});

test('handleAudioErrorRequest：记录外链音频加载失败并在后续成功时清除', async () => {
  let shouldFail = true;

  await withServer(
    async (req, res) => {
      if (handleAudioErrorRequest(req, res)) {
        return;
      }
      await handleAudioFileRequest(
        req,
        res,
        async () => ({
          kind: 'external',
          sources: { netease: [], youtube: ['Z-WqVQT5_ok'] },
          textPath: 'F:/fake/a.suta'
        }),
        getAudioMimeType,
        async () => {
          if (shouldFail) {
            throw new RemoteMediaError(
              'youtube_unplayable',
              'YouTube 音频流校验未通过（SPS 持续受限），请稍后重试或切换网络节点'
            );
          }
          return {
            status: 200,
            headers: {
              'Accept-Ranges': 'bytes',
              'Content-Length': '4',
              'Content-Type': 'audio/webm'
            },
            body: Readable.from([Buffer.from('OKOK')]),
            abort: () => undefined
          };
        }
      );
    },
    async (baseUrl) => {
      const songId = 'MORE MORE JUMP! - Test';
      const failedRes = await fetch(`${baseUrl}/api/audio-file?songId=${encodeURIComponent(songId)}`);
      assert.equal(failedRes.status, 404);

      const errorRes = await fetch(`${baseUrl}/api/audio-error?songId=${encodeURIComponent(songId)}`);
      assert.equal(errorRes.status, 200);
      assert.deepEqual(await errorRes.json(), {
        error: 'YouTube 音频流校验未通过（SPS 持续受限），请稍后重试或切换网络节点'
      });

      shouldFail = false;
      const okRes = await fetch(`${baseUrl}/api/audio-file?songId=${encodeURIComponent(songId)}`);
      assert.equal(okRes.status, 200);
      assert.equal(await okRes.text(), 'OKOK');

      const clearedRes = await fetch(`${baseUrl}/api/audio-error?songId=${encodeURIComponent(songId)}`);
      assert.equal(clearedRes.status, 200);
      assert.deepEqual(await clearedRes.json(), { error: null });
    }
  );
});
