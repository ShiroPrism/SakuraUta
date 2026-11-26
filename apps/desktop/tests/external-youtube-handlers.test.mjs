import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import Database from 'better-sqlite3';

import { youtubeAudioCacheKey } from '@okashi/core';
import {
  handleAudioFileRequest,
  handleCoverFileRequest,
  handleSongStatsRequest
} from '../src/main/handlers/mediaHandlers.js';
import {
  clearPathCaches,
  closeReadOnlyDbs,
  getAudioMimeType,
  getImageMimeType,
  listExternalYoutubeCacheKeys,
  resolveAudioPath,
  resolveAudioSource,
  resolveCoverSource
} from '../src/main/services/fileResolver.js';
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

test('handleAudioFileRequest：YouTube 音源透传 200 与 206 Range 流，并透传 RemoteMediaError 状态码', async () => {
  let observedRange;
  let nextMode = 'ok-200';

  await withServer(
    async (req, res) => {
      await handleAudioFileRequest(
        req,
        res,
        async () => ({ kind: 'youtube', videoId: 'dQw4w9WgXcQ', textPath: 'F:/fake/a.lrc' }),
        getAudioMimeType,
        async (_songId, videoId, rangeHeader) => {
          assert.equal(videoId, 'dQw4w9WgXcQ');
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

test('handleCoverFileRequest：YouTube 缩略图兜底与 404 处理', async () => {
  let thumbAvailable = true;
  await withServer(
    async (req, res) => {
      await handleCoverFileRequest(
        req,
        res,
        async () => ({ kind: 'youtube-thumbnail', videoId: 'dQw4w9WgXcQ' }),
        getImageMimeType,
        async (videoId) => {
          assert.equal(videoId, 'dQw4w9WgXcQ');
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

test('fileResolver + handleSongStatsRequest：YouTube 外链条目在无本地音频时返回 DB 时长与 LRC mtime', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-yt-resolver-'));
  const dbPath = path.join(dir, 'index.sqlite');
  const lrcPath = path.join(dir, 'Artist - YT Song.lrc');
  await writeFile(lrcPath, '[yt:dQw4w9WgXcQ]\n[00:01.00]君の夢\n', 'utf8');
  const lrcStat = await stat(lrcPath);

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
     VALUES (?, ?, ?, 'audio', 'external:youtube', 213)`
  ).run('Artist - YT Song', 'youtube:dQw4w9WgXcQ', lrcPath);
  db.close();

  try {
    clearPathCaches();
    const resolved = await resolveAudioSource(dbPath, 'Artist - YT Song');
    assert.deepEqual(resolved, {
      kind: 'youtube',
      videoId: 'dQw4w9WgXcQ',
      textPath: lrcPath
    });
    assert.equal(await resolveAudioPath(dbPath, 'Artist - YT Song'), null);
    assert.deepEqual(listExternalYoutubeCacheKeys(dbPath), [youtubeAudioCacheKey('Artist - YT Song', 'dQw4w9WgXcQ')]);

    await withServer(
      async (req, res) => {
        await handleSongStatsRequest(req, res, (id) => resolveAudioSource(dbPath, id), dbPath);
      },
      async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/song-stats?songId=${encodeURIComponent('Artist - YT Song')}`);
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.songId, 'Artist - YT Song');
        assert.equal(body.fileSize, 0);
        assert.equal(body.duration, 213);
        assert.equal(Math.trunc(body.modifiedAt), Math.trunc(lrcStat.mtimeMs));
      }
    );
  } finally {
    closeReadOnlyDbs();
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

test('resolveCoverSource + handleCoverFileRequest：同名本地封面优先，目录 folder.jpg 仅作离线兜底而不遮蔽 YouTube 专辑封面', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-yt-cover-'));
  const dbPath = path.join(dir, 'index.sqlite');
  const lrcPath = path.join(dir, 'Artist - YT Cover Track.lrc');
  const folderCoverPath = path.join(dir, 'folder.jpg');
  const stemCoverPath = path.join(dir, 'Artist - YT Cover Track.jpg');
  await writeFile(lrcPath, '[yt:Ci_zad39Uhw]\n[00:01.00]test\n', 'utf8');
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
  ).run('Artist - YT Cover Track', 'youtube:Ci_zad39Uhw', lrcPath);
  db.close();

  try {
    clearPathCaches();
    // 仅有目录级 folder.jpg 时，应优先走 YouTube 官方封面并保留 folder.jpg 作 fallbackPath
    const withFolderOnly = await resolveCoverSource(dbPath, 'Artist - YT Cover Track');
    assert.deepEqual(withFolderOnly, {
      kind: 'youtube-thumbnail',
      videoId: 'Ci_zad39Uhw',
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
              ? { kind: 'youtube-thumbnail', videoId: 'Ci_zad39Uhw' }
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
    closeReadOnlyDbs();
    clearPathCaches();
    await rm(dir, { recursive: true, force: true });
  }
});
