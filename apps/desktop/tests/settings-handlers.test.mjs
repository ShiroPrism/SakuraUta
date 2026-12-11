/**
 * 设置页目录保存 / 重建端点的 transport 契约（ADR-0068）。
 *
 * handler 只做参数解析、状态码和响应整形；这里用真实 HTTP server 调用，
 * 路径校验使用临时夹具目录（不触碰真实曲库）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  handleSettingsGetRequest,
  handleSettingsLibraryRequest,
  handleSettingsRebuildRequest,
  handleSettingsRebuildStatusRequest
} from '../src/main/handlers/settingsHandlers.ts';

async function createLibraryFixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'okashi-settings-handler-'));
  const audio = path.join(root, 'audio');
  const lyrics = path.join(root, 'lyrics');
  await mkdir(audio, { recursive: true });
  await mkdir(lyrics, { recursive: true });
  await writeFile(path.join(lyrics, 'sample.lrc'), '[00:00.00]テスト\n', 'utf8');
  return {
    paths: { audioDirs: [audio], lyricsDirs: [lyrics], videoDirs: [], subtitleDirs: [] },
    cleanup: () => rm(root, { recursive: true, force: true })
  };
}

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

function makeContext(overrides = {}) {
  const calls = { apply: [], rebuild: 0 };
  return {
    calls,
    library: {
      getRebuildInProgress: () => false,
      requestLibraryApply: async (paths) => {
        calls.apply.push(paths);
        return { mode: 'index' };
      },
      ...overrides.library
    },
    rebuild: {
      getRebuildInProgress: () => false,
      getAutoIndexInProgress: () => false,
      requestRebuildCurrent: async () => {
        calls.rebuild += 1;
      },
      ...overrides.rebuild
    },
    status: {
      getStatusSnapshot: () => ({
        rebuildInProgress: false,
        rebuildProgress: {
          totalSongs: 0,
          processedSongs: 0,
          failedSongs: 0,
          currentSongId: '',
          message: '',
          completed: true,
          startedAt: 0,
          finishedAt: 0
        },
        indexProgress: {
          totalSongs: 10,
          processedSongs: 8,
          failedSongs: 0,
          currentSongId: 'audio/new.mp3',
          message: '已处理：audio/new.mp3',
          phase: 'indexing',
          completed: false,
          startedAt: 100,
          finishedAt: 0
        },
        indexInProgress: true,
        indexPending: false,
        indexDeferredReason: '',
        lastIndexSummary: null,
        lastIndexError: ''
      }),
      ...overrides.status
    },
    get: {
      getWorkspacePaths: async () => ({
        audioDirs: [],
        lyricsDirs: [],
        videoDirs: [],
        subtitleDirs: []
      }),
      getTtsSettings: async () => ({
        languages: {
          ja: { engineId: 'edge', speed: 1, voiceByEngine: {} },
          en: { engineId: 'edge', speed: 1, voiceByEngine: {} }
        },
        voicevox: { port: 50021 }
      }),
      getUiSettings: async () => ({
        locale: 'en',
        convertSimplifiedContentToTraditional: false
      }),
      getWebDavConnections: async () => [],
      getStatusSnapshot: () => ({
        rebuildInProgress: false,
        rebuildProgress: {
          totalSongs: 0,
          processedSongs: 0,
          failedSongs: 0,
          currentSongId: '',
          message: '',
          completed: true,
          startedAt: 0,
          finishedAt: 0
        },
        autoIndexInProgress: true,
        autoIndexPending: false,
        watcherReady: true,
        watchedPaths: [],
        watcherError: '',
        lastLibraryChangeAt: 0,
        lastIndexStartedAt: 0,
        lastIndexFinishedAt: 0,
        lastIndexSummary: null,
        lastIndexError: '',
        indexDeferredReason: '',
        backgroundPhase: {
          active: false,
          step: null,
          startedAt: 0,
          stepStartedAt: 0,
          lastError: '',
          lastFinishedAt: 0
        }
      }),
      ...overrides.get
    }
  };
}

async function dispatch(req, res, context) {
  if (await handleSettingsLibraryRequest(req, res, context.library)) return;
  if (await handleSettingsRebuildRequest(req, res, context.rebuild)) return;
  if (await handleSettingsRebuildStatusRequest(req, res, context.status)) return;
  if (await handleSettingsGetRequest(req, res, context.get)) return;
  res.writeHead(404).end(JSON.stringify({ error: 'not found' }));
}

async function postJson(baseUrl, pathname, body) {
  return fetch(`${baseUrl}${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
}

test('POST /api/settings/library：仅含 .suta 的歌词目录同样合法', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'okashi-settings-suta-'));
  const audio = path.join(root, 'audio');
  const lyrics = path.join(root, 'lyrics');
  await mkdir(audio, { recursive: true });
  await mkdir(lyrics, { recursive: true });
  await writeFile(path.join(lyrics, 'sample.suta'), '{}', 'utf8');
  try {
    const context = makeContext();
    await withServer(
      (req, res) => dispatch(req, res, context),
      async (baseUrl) => {
        const response = await postJson(baseUrl, '/api/settings/library', {
          audioDirs: [audio],
          lyricsDirs: [lyrics],
          videoDirs: [],
          subtitleDirs: []
        });
        assert.equal(response.status, 200);
        const payload = await response.json();
        assert.equal(payload.success, true);
      }
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('POST /api/settings/library：索引中允许保存，响应 mode / deferredReason', async () => {
  const fixture = await createLibraryFixture();
  try {
    const context = makeContext();
    await withServer(
      (req, res) => dispatch(req, res, context),
      async (baseUrl) => {
        const webdavConnections = [{ id: 'connection-aaaa1111', roots: [] }];
        const response = await postJson(baseUrl, '/api/settings/library', {
          ...fixture.paths,
          webdavConnections
        });
        assert.equal(response.status, 200);
        const payload = await response.json();
        assert.equal(payload.success, true);
        assert.equal(payload.mode, 'index');
        assert.equal(payload.deferredReason, null);
        assert.deepEqual(payload.audioDirs, fixture.paths.audioDirs);
        assert.equal(context.calls.apply.length, 1);
        assert.deepEqual(context.calls.apply[0].audioDirs, fixture.paths.audioDirs);
        assert.deepEqual(context.calls.apply[0].webdavConnections, webdavConnections, 'WebDAV 根必须转发给索引编排');
      }
    );
  } finally {
    await fixture.cleanup();
  }
});

test('POST /api/settings/library：词典待重建时返回 deferred-rebuild', async () => {
  const fixture = await createLibraryFixture();
  try {
    const context = makeContext({
      library: {
        requestLibraryApply: async () => ({
          mode: 'deferred-rebuild',
          deferredReason: 'dictionary-rebuild-required'
        })
      }
    });
    await withServer(
      (req, res) => dispatch(req, res, context),
      async (baseUrl) => {
        const response = await postJson(baseUrl, '/api/settings/library', fixture.paths);
        assert.equal(response.status, 200);
        const payload = await response.json();
        assert.equal(payload.mode, 'deferred-rebuild');
        assert.equal(payload.deferredReason, 'dictionary-rebuild-required');
      }
    );
  } finally {
    await fixture.cleanup();
  }
});

test('POST /api/settings/library：重建中 409 且不调用 service', async () => {
  const fixture = await createLibraryFixture();
  try {
    const context = makeContext({ library: { getRebuildInProgress: () => true } });
    await withServer(
      (req, res) => dispatch(req, res, context),
      async (baseUrl) => {
        const response = await postJson(baseUrl, '/api/settings/library', fixture.paths);
        assert.equal(response.status, 409);
        assert.equal((await response.json()).error, 'Rebuild in progress');
        assert.equal(context.calls.apply.length, 0);
      }
    );
  } finally {
    await fixture.cleanup();
  }
});

test('POST /api/settings/rebuild：空闲 200，索引 / 重建中 409，失败 500', async () => {
  await withServer(
    (req, res) => dispatch(req, res, makeContext()),
    async (baseUrl) => {
      const response = await postJson(baseUrl, '/api/settings/rebuild', {});
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { success: true });
    }
  );

  for (const overrides of [
    { rebuild: { getRebuildInProgress: () => true } },
    { rebuild: { getAutoIndexInProgress: () => true } }
  ]) {
    const context = makeContext(overrides);
    await withServer(
      (req, res) => dispatch(req, res, context),
      async (baseUrl) => {
        const response = await postJson(baseUrl, '/api/settings/rebuild', {});
        assert.equal(response.status, 409);
        assert.equal(context.calls.rebuild, 0);
      }
    );
  }

  const failing = makeContext({
    rebuild: {
      requestRebuildCurrent: async () => {
        throw new Error('重建失败原因');
      }
    }
  });
  await withServer(
    (req, res) => dispatch(req, res, failing),
    async (baseUrl) => {
      const response = await postJson(baseUrl, '/api/settings/rebuild', {});
      assert.equal(response.status, 500);
      assert.equal((await response.json()).error, '重建失败原因');
    }
  );
});

test('GET /api/settings/rebuild-status：保留重建字段并透出索引状态', async () => {
  const context = makeContext();
  await withServer(
    (req, res) => dispatch(req, res, context),
    async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/settings/rebuild-status`);
      assert.equal(response.status, 200);
      const payload = await response.json();
      assert.equal(payload.rebuildInProgress, false);
      assert.equal(payload.startupCheckInProgress, false);
      assert.ok(payload.rebuildProgress);
      assert.equal(payload.indexProgress.processedSongs, 8);
      assert.equal(payload.indexProgress.totalSongs, 10);
      assert.equal(payload.indexInProgress, true);
      assert.equal(payload.indexPending, false);
      assert.equal(payload.indexDeferredReason, '');
      assert.equal(payload.lastIndexError, '');
      assert.equal(payload.lastIndexSummary, null);
    }
  );
});

test('GET /api/settings：首屏也下发索引运行状态，便于恢复轮询', async () => {
  const context = makeContext();
  await withServer(
    (req, res) => dispatch(req, res, context),
    async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/settings`);
      assert.equal(response.status, 200);
      const payload = await response.json();
      assert.equal(payload.autoIndexInProgress, true);
      assert.equal(payload.indexInProgress, true);
      assert.equal(payload.indexPending, false);
      assert.equal(payload.indexDeferredReason, '');
      assert.equal(payload.lastIndexError, '');
    }
  );
});
