import { app } from 'electron';
import { createServer } from 'node:http';
import Database from 'better-sqlite3';

import { handleDictionaryRequest, handleSearchRequest, handleWordStatsRequest } from '../handlers/queryHandlers.js';
import {
  handleSettingsGetRequest,
  handleSettingsRebuildStatusRequest,
  handleSettingsDictionaryRequest,
  handleSettingsLibraryRequest,
  type SettingsGetContext,
  type SettingsRebuildStatusContext,
  type SettingsDictionaryContext,
  type SettingsLibraryContext
} from '../handlers/settingsHandlers.js';
import {
  handleAudioFileRequest,
  handleAudioPathRequest,
  handleCoverFileRequest,
  handleLyricsMetadataRequest,
  handleSongLinesRequest,
  handleLineTokensRequest,
  handleWordDetailRequest,
  handleSongsRequest,
  handleSongMetadataRequest,
  handleSongStatsRequest
} from '../handlers/mediaHandlers.js';
import { closeReadOnlyDbs, getAudioMimeType, getImageMimeType } from '../services/fileResolver.js';
import * as workspaceConfig from '../services/workspaceConfig.js';
import * as searchRuntime from '../services/searchRuntime.js';
import * as libraryIndexer from '../services/libraryIndexer.js';
import * as songLibraryService from '../services/songLibraryService.js';

// CORS Origin 白名单（ADR-0011 Phase 0）：
// - 开发态：vite renderer（:5173）
// - 打包态：file:// 页面的 fetch 携带 Origin: null
// 残留风险：'null' 可被本地恶意代码用沙箱 iframe 伪造；彻底方案是 ADR-0011 Phase 5
// 的单数据通道（IPC-first）。当前配合 127.0.0.1 回环绑定与 JSON preflight 要求，
// 已消除局域网敞口与任意网页直连两类攻击面。
const ALLOWED_ORIGINS = new Set(['http://localhost:5173', 'http://127.0.0.1:5173', 'null']);

/**
 * 启动进程内 HTTP API 服务器（原 main-dev.ts 独立子进程逻辑，现与 Electron 主进程合并，
 * 不再 spawn 单独的 Node 子进程）。渲染进程仍通过 http://127.0.0.1:3001 的 fetch 访问这些路由。
 */
export async function startInProcessApiServer(): Promise<void> {
  const server = createServer(async (req, res) => {
    // CORS：仅回显白名单来源（ADR-0011 Phase 0）。
    // 打包态 renderer 以 file:// 加载，fetch 携带 Origin: null；开发态为 vite :5173。
    const requestOrigin = req.headers.origin;
    if (requestOrigin && ALLOWED_ORIGINS.has(requestOrigin)) {
      res.setHeader('Access-Control-Allow-Origin', requestOrigin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    }
    res.setHeader('Content-Type', 'application/json');

    if (req.method === 'OPTIONS') {
      res.writeHead(200);
      res.end();
      return;
    }

    if (await handleSearchRequest(req, res, searchRuntime.handleSearch)) {
      return;
    }

    if (
      await handleWordStatsRequest(req, res, (options) => {
        const searchService = searchRuntime.getSearchService();
        if (!searchService) {
          return Promise.resolve({ entries: [], totalCount: 0, totalWords: 0 });
        }
        return searchService.wordStats(options);
      })
    ) {
      return;
    }

    if (await handleDictionaryRequest(req, res, searchRuntime.handleDictionaryLookup)) {
      return;
    }

    const settingsGetCtx: SettingsGetContext = {
      getWorkspacePaths: () =>
        workspaceConfig.getWorkspacePaths().then(({ audioDirs, lyricsDirs, jmdictDbPath }) => ({
          audioDirs,
          lyricsDirs,
          jmdictDbPath
        })),
      getStatusSnapshot: () => libraryIndexer.getStatusSnapshot()
    };

    const settingsRebuildStatusCtx: SettingsRebuildStatusContext = {
      getStatusSnapshot: () => libraryIndexer.getRebuildStatusSnapshot()
    };

    if (await handleSettingsRebuildStatusRequest(req, res, settingsRebuildStatusCtx)) {
      return;
    }

    if (await handleSettingsGetRequest(req, res, settingsGetCtx)) {
      return;
    }

    const settingsLibraryCtx: SettingsLibraryContext = {
      getRebuildInProgress: () => libraryIndexer.getRebuildStatusSnapshot().rebuildInProgress,
      getAutoIndexInProgress: () => libraryIndexer.getStatusSnapshot().autoIndexInProgress,
      getAutoIndexPending: () => libraryIndexer.getStatusSnapshot().autoIndexPending,
      rebuildProgress: libraryIndexer.getRebuildStatusSnapshot().rebuildProgress,
      setRebuildInProgress: libraryIndexer.setRebuildInProgress,
      setRuntimePaths: workspaceConfig.setRuntimeLibraryPaths,
      saveSettingsJson: async (audioDirs, lyricsDirs) => {
        const root = await workspaceConfig.findWorkspaceRoot(process.cwd());
        await workspaceConfig.saveSettingsJson(root, audioDirs, lyricsDirs);
      },
      stopLibraryWatchers: libraryIndexer.stopLibraryWatchers,
      launchLibraryRebuildTask: libraryIndexer.launchLibraryRebuildTask,
      scheduleAutoIndex: libraryIndexer.scheduleAutoIndex
    };

    if (await handleSettingsLibraryRequest(req, res, settingsLibraryCtx)) {
      return;
    }

    const settingsDictionaryCtx: SettingsDictionaryContext = {
      getRebuildInProgress: () => libraryIndexer.getRebuildStatusSnapshot().rebuildInProgress,
      getAutoIndexInProgress: () => libraryIndexer.getStatusSnapshot().autoIndexInProgress,
      setRuntimeJmdictDbPath: workspaceConfig.setRuntimeJmdictDbPath,
      initializeServices: searchRuntime.initializeServices
    };

    if (await handleSettingsDictionaryRequest(req, res, settingsDictionaryCtx)) {
      return;
    }

    if (await handleAudioPathRequest(req, res, searchRuntime.handleResolveAudioPath)) {
      return;
    }

    if (await handleAudioFileRequest(req, res, searchRuntime.handleResolveAudioPath, getAudioMimeType)) {
      return;
    }

    if (await handleCoverFileRequest(req, res, searchRuntime.handleResolveCoverSource, getImageMimeType)) {
      return;
    }

    if (await handleSongLinesRequest(req, res, songLibraryService.handleSongLines)) {
      return;
    }

    if (await handleSongsRequest(req, res, songLibraryService.handleAllSongs)) {
      return;
    }

    if (await handleSongMetadataRequest(req, res, songLibraryService.handleSongMetadata)) {
      return;
    }

    if (
      await handleSongStatsRequest(req, res, searchRuntime.handleResolveAudioPath, searchRuntime.getCurrentDbPath())
    ) {
      return;
    }

    if (await handleLyricsMetadataRequest(req, res, songLibraryService.handleLyricsMetadata)) {
      return;
    }

    if (await handleLineTokensRequest(req, res, songLibraryService.handleLineTokens)) {
      return;
    }

    if (await handleWordDetailRequest(req, res, songLibraryService.handleWordDetail)) {
      return;
    }

    // PUT /api/song-duration — write back duration from <audio> loadedmetadata.
    // See ADR-004: durations are resolved lazily and cached in song_state.
    if (req.method === 'PUT' && req.url?.startsWith('/api/song-duration')) {
      try {
        const body = await new Promise<string>((resolve, reject) => {
          let data = '';
          req.on('data', (chunk: Buffer) => {
            data += chunk.toString();
          });
          req.on('end', () => resolve(data));
          req.on('error', reject);
        });
        const payload = JSON.parse(body) as { songId?: string; durationSec?: number };
        if (!payload.songId || typeof payload.durationSec !== 'number') {
          res.writeHead(400);
          res.end(JSON.stringify({ error: 'Missing songId or durationSec' }));
          return;
        }
        const currentDbPath = searchRuntime.getCurrentDbPath();
        if (currentDbPath) {
          const db = new Database(currentDbPath);
          try {
            db.prepare(`UPDATE song_state SET duration_sec = ?, updated_at = ? WHERE song_id = ?`).run(
              payload.durationSec,
              Date.now(),
              payload.songId
            );
          } finally {
            db.close();
          }
        }
        res.writeHead(200);
        res.end(JSON.stringify({ ok: true }));
      } catch (err) {
        res.writeHead(500);
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'unknown' }));
      }
      return;
    }

    if (req.url === '/api/info') {
      res.writeHead(200);
      res.end(JSON.stringify({ version: app.getVersion(), mode: app.isPackaged ? 'packaged' : 'dev' }));
    } else {
      res.writeHead(404);
      res.end(JSON.stringify({ error: 'Not found' }));
    }
  });

  const PORT = 3001;
  // 仅绑定回环地址（ADR-0011 Phase 0）：backend 是本机私有服务，不应被局域网直达。
  await new Promise<void>((resolve) => {
    server.listen(PORT, '127.0.0.1', () => {
      console.log(`✓ In-process backend API server running at http://127.0.0.1:${PORT}`);
      resolve();
    });
  });

  const shutdown = () => {
    libraryIndexer.stopLibraryWatchers();
    server.close();
    // Terminate the analyzer worker to release dictionary memory.
    void searchRuntime.getAnalyzer()?.terminate();
    // Close cached read-only DB connections.
    closeReadOnlyDbs();
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  app.on('will-quit', shutdown);
}
