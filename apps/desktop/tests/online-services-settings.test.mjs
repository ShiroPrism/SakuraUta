import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

import { serializeSutaBundle } from '@okashi/core';
import {
  handleSettingsGetRequest,
  handleSettingsOnlineServicesRequest
} from '../src/main/handlers/settingsHandlers.ts';
import { clearPathCaches, readLyricsMetadataFile } from '../src/main/services/fileResolver.ts';
import { closeIndexReadDbs } from '../src/main/services/indexDb.ts';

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

test('settingsHandlers：GET /api/settings 返回 onlineServices，POST /api/settings/online-services 校验并触发可见性事件', async () => {
  let current = { externalAudioPreference: 'youtube', showOnlinePlaylists: false };
  const visibilityEvents = [];

  await withServer(
    async (req, res) => {
      const handledGet = await handleSettingsGetRequest(req, res, {
        getWorkspacePaths: async () => ({ audioDirs: ['D:/a'], lyricsDirs: ['D:/l'] }),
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
        getOnlineServicesSettings: async () => current,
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
          autoIndexInProgress: false,
          autoIndexPending: false,
          watcherReady: false,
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
        })
      });
      if (handledGet) return;

      const handledPost = await handleSettingsOnlineServicesRequest(req, res, {
        saveOnlineServicesSettings: async (patch) => {
          const previous = { ...current };
          current = {
            externalAudioPreference: patch.externalAudioPreference ?? current.externalAudioPreference,
            showOnlinePlaylists: patch.showOnlinePlaylists ?? current.showOnlinePlaylists
          };
          return { previous, next: current };
        },
        onOnlineVisibilityChanged: (visible) => {
          visibilityEvents.push(visible);
        }
      });
      if (handledPost) return;

      res.writeHead(404);
      res.end();
    },
    async (baseUrl) => {
      const getRes = await fetch(`${baseUrl}/api/settings`);
      assert.equal(getRes.status, 200);
      assert.deepEqual((await getRes.json()).onlineServices, {
        externalAudioPreference: 'youtube',
        showOnlinePlaylists: false
      });

      const badPrefRes = await fetch(`${baseUrl}/api/settings/online-services`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ externalAudioPreference: 'spotify' })
      });
      assert.equal(badPrefRes.status, 400);

      const prefRes = await fetch(`${baseUrl}/api/settings/online-services`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ externalAudioPreference: 'netease' })
      });
      assert.equal(prefRes.status, 200);
      assert.deepEqual(await prefRes.json(), {
        success: true,
        onlineServices: { externalAudioPreference: 'netease', showOnlinePlaylists: false }
      });
      assert.deepEqual(visibilityEvents, []);

      const showRes = await fetch(`${baseUrl}/api/settings/online-services`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ showOnlinePlaylists: true })
      });
      assert.equal(showRes.status, 200);
      assert.deepEqual(visibilityEvents, [true]);
    }
  );
});

test('readLyricsMetadataFile：.suta 渲染网易云与 YouTube 全部有效链接并屏蔽内嵌 LRC 残留外链标签', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-suta-meta-'));
  const dbPath = path.join(dir, 'index.sqlite');
  const sutaPath = path.join(dir, 'Song.suta');
  await writeFile(
    sutaPath,
    serializeSutaBundle({
      audioSources: {
        netease: ['https://music.163.com/#/song?id=2139365702', 'invalid-ncm'],
        youtube: ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5']
      },
      lrc: ['[ti:测试]', '[yt:https://youtu.be/Y_I_NOHVwzI]', '[00:01.00]歌詞'],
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
      source_id TEXT DEFAULT NULL
    );
  `);
  db.prepare(
    `INSERT INTO song_state (song_id, media_path, text_path, media_kind, source_id)
     VALUES (?, ?, ?, 'audio', 'external:multi')`
  ).run('Song', 'netease:2139365702;youtube:dQw4w9WgXcQ', sutaPath);
  db.close();

  try {
    clearPathCaches();
    const meta = await readLyricsMetadataFile(dbPath, 'Song');
    assert.ok(meta);
    assert.deepEqual(
      meta.tags.map((t) => ({ key: t.key, label: t.label, href: t.href })),
      [
        { key: 'ti', label: '标题', href: undefined },
        { key: 'netease', label: '网易云音源', href: 'https://music.163.com/song?id=2139365702' },
        { key: 'yt', label: 'YouTube 音源', href: 'https://youtu.be/dQw4w9WgXcQ' }
      ]
    );
  } finally {
    closeIndexReadDbs();
    clearPathCaches();
    await rm(dir, { recursive: true, force: true });
  }
});
