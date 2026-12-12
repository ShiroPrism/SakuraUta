import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

import { handleAnkiFfmpegRequest } from '../src/main/handlers/ankiHandlers.ts';
import {
  _resetFfmpegDownloadStateForTest,
  downloadManagedFfmpeg,
  getFfmpegDownloadUrl,
  getFfmpegStatus,
  getManagedFfmpegPath,
  removeManagedFfmpeg,
  resolveFfmpegExecutable
} from '../src/main/services/ffmpegAssets.ts';

function makeRequest(method, url) {
  return {
    method,
    url,
    headers: {},
    async *[Symbol.asyncIterator]() {}
  };
}

function makeResponse() {
  const res = {
    statusCode: null,
    bodyText: null,
    json() {
      return JSON.parse(res.bodyText);
    },
    writeHead(code) {
      res.statusCode = code;
    },
    end(data) {
      res.bodyText = data ?? null;
    }
  };
  return res;
}

test('getFfmpegDownloadUrl resolves known platforms and returns null for unsupported targets', () => {
  assert.match(getFfmpegDownloadUrl('win32', 'x64') ?? '', /ffmpeg-win32-x64\.gz$/);
  assert.match(getFfmpegDownloadUrl('darwin', 'arm64') ?? '', /ffmpeg-darwin-arm64\.gz$/);
  assert.equal(getFfmpegDownloadUrl('freebsd', 'x64'), null);
});

test('resolveFfmpegExecutable prefers system PATH, falls back to managed data/bin, then ffmpeg', async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'okashi-ffmpeg-resolve-'));
  try {
    const managedPath = await getManagedFfmpegPath(tempRoot, 'win32');
    await mkdir(path.dirname(managedPath), { recursive: true });
    await writeFile(managedPath, 'binary');

    assert.equal(
      await resolveFfmpegExecutable({
        workspaceRoot: tempRoot,
        platform: 'win32',
        probeVersion: async (exe) => (exe === 'ffmpeg' ? '6.1.1' : null)
      }),
      'ffmpeg'
    );

    assert.equal(
      await resolveFfmpegExecutable({
        workspaceRoot: tempRoot,
        platform: 'win32',
        probeVersion: async () => null
      }),
      managedPath
    );

    await rm(managedPath, { force: true });
    assert.equal(
      await resolveFfmpegExecutable({
        workspaceRoot: tempRoot,
        platform: 'win32',
        probeVersion: async () => null
      }),
      'ffmpeg'
    );
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('downloadManagedFfmpeg installs gunzipped binary, updates status, and removeManagedFfmpeg deletes it', async () => {
  _resetFfmpegDownloadStateForTest();
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'okashi-ffmpeg-dl-'));
  try {
    const payload = Buffer.from('mock-ffmpeg-binary-content');
    const gz = gzipSync(payload);
    const fetchImpl = async () =>
      new Response(gz, {
        status: 200,
        headers: { 'content-length': String(gz.length) }
      });

    await downloadManagedFfmpeg({
      workspaceRoot: tempRoot,
      platform: 'win32',
      arch: 'x64',
      fetchImpl,
      probeVersion: async (exe) =>
        exe.includes('.tmp') ? '6.1.1-static' : exe.endsWith('ffmpeg.exe') ? '6.1.1-static' : null
    });

    const managedPath = await getManagedFfmpegPath(tempRoot, 'win32');
    assert.equal(existsSync(managedPath), true);
    assert.deepEqual(await readFile(managedPath), payload);

    const status = await getFfmpegStatus({
      workspaceRoot: tempRoot,
      platform: 'win32',
      arch: 'x64',
      probeVersion: async (exe) => (exe === managedPath ? '6.1.1-static' : null)
    });
    assert.equal(status.source, 'managed');
    assert.equal(status.available, true);
    assert.equal(status.managedInstalled, true);
    assert.equal(status.version, '6.1.1-static');
    assert.equal(status.downloading, false);

    const removed = await removeManagedFfmpeg({ workspaceRoot: tempRoot, platform: 'win32' });
    assert.deepEqual(removed, { removed: true });
    assert.equal(existsSync(managedPath), false);
  } finally {
    _resetFfmpegDownloadStateForTest();
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('downloadManagedFfmpeg cleans up temporary files on HTTP or probe failure', async () => {
  _resetFfmpegDownloadStateForTest();
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'okashi-ffmpeg-fail-'));
  try {
    await assert.rejects(
      () =>
        downloadManagedFfmpeg({
          workspaceRoot: tempRoot,
          platform: 'win32',
          arch: 'x64',
          fetchImpl: async () => new Response('not found', { status: 404 }),
          probeVersion: async () => '6.1.1'
        }),
      /HTTP 404/
    );

    const gz = gzipSync(Buffer.from('bad-binary'));
    await assert.rejects(
      () =>
        downloadManagedFfmpeg({
          workspaceRoot: tempRoot,
          platform: 'win32',
          arch: 'x64',
          fetchImpl: async () => new Response(gz, { status: 200 }),
          probeVersion: async () => null
        }),
      /无法正常运行/
    );

    const binDir = path.dirname(await getManagedFfmpegPath(tempRoot, 'win32'));
    const entries = existsSync(binDir) ? await readdir(binDir) : [];
    assert.deepEqual(entries, []);
  } finally {
    _resetFfmpegDownloadStateForTest();
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('handleAnkiFfmpegRequest handles GET status, POST download (202/409/400), and POST remove (200/409)', async () => {
  const statusPayload = {
    source: 'missing',
    available: false,
    version: null,
    managedInstalled: false,
    managedPath: 'F:/SakuraUta/data/bin/ffmpeg.exe',
    downloadSupported: true,
    downloading: false,
    progressPercent: null,
    receivedBytes: 0,
    totalBytes: 0,
    error: null
  };

  {
    const res = makeResponse();
    const handled = await handleAnkiFfmpegRequest(makeRequest('GET', '/api/anki/ffmpeg'), res, {
      getStatus: async () => statusPayload,
      startDownload: () => ({ started: true }),
      removeManaged: async () => ({ removed: true }),
      isDownloading: () => false
    });
    assert.equal(handled, true);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), statusPayload);
  }

  {
    const res = makeResponse();
    await handleAnkiFfmpegRequest(makeRequest('POST', '/api/anki/ffmpeg/download'), res, {
      getStatus: async () => statusPayload,
      startDownload: () => ({ started: true }),
      removeManaged: async () => ({ removed: true }),
      isDownloading: () => false
    });
    assert.equal(res.statusCode, 202);
    assert.deepEqual(res.json(), { accepted: true });
  }

  {
    const res = makeResponse();
    await handleAnkiFfmpegRequest(makeRequest('POST', '/api/anki/ffmpeg/download'), res, {
      getStatus: async () => statusPayload,
      startDownload: () => ({ started: false, reason: 'already_downloading' }),
      removeManaged: async () => ({ removed: true }),
      isDownloading: () => true
    });
    assert.equal(res.statusCode, 409);
  }

  {
    const res = makeResponse();
    await handleAnkiFfmpegRequest(makeRequest('POST', '/api/anki/ffmpeg/download'), res, {
      getStatus: async () => statusPayload,
      startDownload: () => ({ started: false, reason: 'unsupported_platform' }),
      removeManaged: async () => ({ removed: true }),
      isDownloading: () => false
    });
    assert.equal(res.statusCode, 400);
  }

  {
    const res = makeResponse();
    await handleAnkiFfmpegRequest(makeRequest('POST', '/api/anki/ffmpeg/remove'), res, {
      getStatus: async () => statusPayload,
      startDownload: () => ({ started: true }),
      removeManaged: async () => ({ removed: true }),
      isDownloading: () => true
    });
    assert.equal(res.statusCode, 409);
  }

  {
    const res = makeResponse();
    await handleAnkiFfmpegRequest(makeRequest('POST', '/api/anki/ffmpeg/remove'), res, {
      getStatus: async () => statusPayload,
      startDownload: () => ({ started: true }),
      removeManaged: async () => ({ removed: true }),
      isDownloading: () => false
    });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), { removed: true });
  }
});
