import { app } from 'electron';
import { createServer } from 'node:http';

import { handleSearchRequest, handleWordStatsRequest } from '../handlers/queryHandlers.js';
import {
  handleDeleteDictionaryRequest,
  handleImportDictionaryRequest,
  handleListDictionariesRequest,
  handleReorderDictionariesRequest,
  handleSetDictionaryEnabledRequest,
  handleWordDetailRequest
} from '../handlers/dictionaryHandlers.js';
import {
  handleSettingsGetRequest,
  handleSettingsRebuildStatusRequest,
  handleSettingsLibraryRequest,
  handleSettingsTtsRequest,
  type SettingsGetContext,
  type SettingsRebuildStatusContext,
  type SettingsLibraryContext,
  type SettingsTtsContext
} from '../handlers/settingsHandlers.js';
import {
  handleTtsCacheClearRequest,
  handleTtsEngineStartRequest,
  handleTtsModelImportRequest,
  handleTtsModelInstallRequest,
  handleTtsModelRestartEngineRequest,
  handleTtsModelRollbackRequest,
  handleTtsModelsRequest,
  handleTtsSpeakRequest,
  handleTtsStatusRequest,
  handleTtsVoicesRequest,
  type TtsHandlerContext
} from '../handlers/ttsHandlers.js';
import {
  handleAudioFileRequest,
  handleAudioPathRequest,
  handleCoverFileRequest,
  handleLyricsMetadataRequest,
  handleRemoteAudioRequest,
  handleRemoteCoverRequest,
  handleSongLinesRequest,
  handleLineTokensRequest,
  handleSongsRequest,
  handleSongMetadataRequest,
  handleSongStatsRequest,
  handleVideoFileRequest,
  handleVideoPathRequest
} from '../handlers/mediaHandlers.js';
import {
  handleImportCancelRequest,
  handleImportPreviewRequest,
  handleImportStartRequest,
  handleImportStatusRequest,
  type ImportHandlerContext
} from '../handlers/importHandlers.js';
import {
  handleRemoteDownloadCancelRequest,
  handleRemoteDownloadStatusRequest,
  handleRemotePlaylistDeleteRequest,
  handleRemotePlaylistDetailRequest,
  handleRemotePlaylistDownloadRequest,
  handleRemotePlaylistSyncRequest,
  handleRemotePlaylistsRequest
} from '../handlers/remoteHandlers.js';
import {
  handleNeteaseAuthAvatarRequest,
  handleNeteaseAuthImportRequest,
  handleNeteaseAuthLogoutRequest,
  handleNeteaseAuthPlaylistsRequest,
  handleNeteaseAuthQrRequest,
  handleNeteaseAuthQrStatusRequest,
  handleNeteaseAuthRefreshRequest,
  handleNeteaseAuthStatusRequest,
  type NeteaseAuthHandlerContext
} from '../handlers/neteaseAuthHandlers.js';
import { handleTokenizeRequest } from '../handlers/tokenizeHandlers.js';
import { handleAnkiCardsRequest, type AnkiCardsContext } from '../handlers/ankiHandlers.js';
import {
  handleTokenizerDictionariesListRequest,
  handleTokenizerDictionaryDownloadRequest,
  handleTokenizerDictionarySelectRequest
} from '../handlers/tokenizerDictionaryHandlers.js';
import { closeReadOnlyDbs, getAudioMimeType, getImageMimeType } from '../services/fileResolver.js';
import {
  closeVideoReadOnlyDbs,
  clearVideoPathCaches,
  getVideoMimeType,
  resolveVideoPath
} from '../services/videoResolver.js';
import { closeDictionaryService } from '../services/dictionaryService.js';
import * as dictionaryAssets from '../services/dictionaryAssets.js';
import * as dictionaryService from '../services/dictionaryService.js';
import * as workspaceConfig from '../services/workspaceConfig.js';
import * as searchRuntime from '../services/searchRuntime.js';
import * as libraryIndexer from '../services/libraryIndexer.js';
import * as libraryEvents from '../services/libraryEvents.js';
import * as songLibraryService from '../services/songLibraryService.js';
import * as ttsService from '../services/ttsService.js';
import * as ankiService from '../services/ankiService.js';
import * as importService from '../services/importService.js';
import * as neteaseSessionService from '../services/neteaseSessionService.js';
import * as remoteLibraryService from '../services/remoteLibraryService.js';
import * as remoteDownloadService from '../services/remoteDownloadService.js';
import * as remotePlaylistService from '../services/remotePlaylistService.js';
import * as remoteAudioCacheService from '../services/remoteAudioCacheService.js';
import {
  invalidatePlaybackUrls,
  openRemoteAudioStream,
  openRemoteCoverStream
} from '../services/remotePlaybackService.js';

const ALLOWED_ORIGINS = new Set(['http://localhost:5173', 'http://127.0.0.1:5173', 'null']);

export async function startInProcessApiServer(): Promise<void> {
  // 视频路径缓存必须与「曲库变更」同寿：`libraryIndexer` 在索引完成点只清它自己那份
  // 音频/歌词路径缓存（`fileResolver.clearPathCaches`），本模块的缓存是新文件、它不认识。
  // 不作废的话，新入库的视频条目在本进程内会一直命中缓存的 `null` → 端点 404
  // （旧库首次重建前 `media_kind` 列还不存在，这个时序是真实存在的）。
  libraryEvents.onLibraryUpdated(() => {
    clearVideoPathCaches();
  });

  // 网易云账号会话（ADR-0045）：启动即绑数据目录（惰性加载加密会话文件）；
  // 会话变化（登录 / 退出 / 失效）→ 清空播放直链 TTL 缓存，避免旧会话解析结果残留。
  neteaseSessionService.bindDbPath(searchRuntime.getCurrentDbPath());
  neteaseSessionService.onSessionChanged(() => {
    invalidatePlaybackUrls();
  });

  const server = createServer(async (req, res) => {
    const requestOrigin = req.headers.origin;
    if (requestOrigin && ALLOWED_ORIGINS.has(requestOrigin)) {
      res.setHeader('Access-Control-Allow-Origin', requestOrigin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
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

    if (await handleTokenizeRequest(req, res, searchRuntime.handleTokenize)) {
      return;
    }

    const tokenizerDictionaryCtx = {
      getStatus: (options?: { rebuilding?: boolean }) => dictionaryAssets.getDictionaryStatus(options),
      startDownload: (id: string) => dictionaryAssets.startDictionaryDownload(id),
      select: (id: string) => dictionaryAssets.selectDictionary(id),
      isDownloading: () => dictionaryAssets.isDownloading(),
      isRebuilding: () => libraryIndexer.getStatusSnapshot().rebuildInProgress
    };

    if (await handleTokenizerDictionariesListRequest(req, res, tokenizerDictionaryCtx)) {
      return;
    }

    if (await handleTokenizerDictionaryDownloadRequest(req, res, tokenizerDictionaryCtx)) {
      return;
    }

    if (await handleTokenizerDictionarySelectRequest(req, res, tokenizerDictionaryCtx)) {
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

    if (await handleListDictionariesRequest(req, res, dictionaryService.listDictionaries)) {
      return;
    }

    if (await handleImportDictionaryRequest(req, res, dictionaryService.importDictionary)) {
      return;
    }

    if (await handleSetDictionaryEnabledRequest(req, res, dictionaryService.setDictionaryEnabled)) {
      return;
    }

    if (await handleReorderDictionariesRequest(req, res, dictionaryService.reorderDictionaries)) {
      return;
    }

    if (await handleDeleteDictionaryRequest(req, res, dictionaryService.removeDictionary)) {
      return;
    }

    if (await handleWordDetailRequest(req, res, dictionaryService.lookupToken)) {
      return;
    }

    // TTS：与 searchRuntime 同级的独立服务，不进入既有依赖链。
    // 模型下载进度走「POST 起任务 + GET /api/tts/models 轮询」——与分词词典同一模式。
    const ttsCtx: TtsHandlerContext = {
      getStatus: () => ttsService.getStatus(),
      listVoices: () => ttsService.listVoices(),
      speak: (text) => ttsService.speak(text),
      startEngine: () => ttsService.startEngine(),
      getModels: () => ttsService.getModels(),
      startModelInstall: (name) => ttsService.startModelInstall(name),
      isInstalling: () => ttsService.isInstalling(),
      importModel: (sourcePath) => ttsService.importModel(sourcePath),
      restartEngine: () => ttsService.restartEngine(),
      rollbackModel: (name) => ttsService.rollbackModel(name),
      clearCache: () => ttsService.clearCache()
    };

    if (await handleTtsStatusRequest(req, res, ttsCtx)) {
      return;
    }

    if (await handleTtsVoicesRequest(req, res, ttsCtx)) {
      return;
    }

    if (await handleTtsSpeakRequest(req, res, ttsCtx)) {
      return;
    }

    if (await handleTtsEngineStartRequest(req, res, ttsCtx)) {
      return;
    }

    if (await handleTtsModelsRequest(req, res, ttsCtx)) {
      return;
    }

    if (await handleTtsModelInstallRequest(req, res, ttsCtx)) {
      return;
    }

    if (await handleTtsModelImportRequest(req, res, ttsCtx)) {
      return;
    }

    if (await handleTtsModelRestartEngineRequest(req, res, ttsCtx)) {
      return;
    }

    if (await handleTtsModelRollbackRequest(req, res, ttsCtx)) {
      return;
    }

    if (await handleTtsCacheClearRequest(req, res, ttsCtx)) {
      return;
    }

    // 外部歌单导入（@okashi/music-import）：独立服务，单飞任务 + HTTP 轮询进度。
    // 与 TTS 同级的独立小段，不进既有依赖链；任务生命周期与落盘在 services/importService.ts。
    const importCtx: ImportHandlerContext = {
      isRunning: () => importService.isRunning(),
      hasPreview: () => importService.hasPreview(),
      preview: (url) => importService.previewPlaylist(url),
      start: (mode) => importService.start(mode),
      getStatus: () => importService.getStatus(),
      cancel: () => importService.cancel()
    };

    if (await handleImportPreviewRequest(req, res, importCtx)) {
      return;
    }

    if (await handleImportStartRequest(req, res, importCtx)) {
      return;
    }

    if (await handleImportStatusRequest(req, res, importCtx)) {
      return;
    }

    if (await handleImportCancelRequest(req, res, importCtx)) {
      return;
    }

    // 远程目录（ADR-0042）：在线歌单列表 / 详情。读面在 remoteLibraryService（只读连接，
    // 与索引库同源）；dbPath 与搜索/媒体端点同源（getCurrentDbPath）。
    const remotePlaylistCtx = {
      listPlaylists: () => remoteLibraryService.listRemotePlaylists(searchRuntime.getCurrentDbPath()),
      getPlaylistDetail: (playlistId: number) =>
        remoteLibraryService.getRemotePlaylistDetail(searchRuntime.getCurrentDbPath(), playlistId),
      deletePlaylist: (playlistId: number) =>
        remotePlaylistService.deleteRemotePlaylist({
          dbPath: searchRuntime.getCurrentDbPath(),
          playlistRowId: playlistId
        }),
      // 同步 / 下载（批 2，ADR-0042）：预校验同步返回，任务在 services 里 fire-and-forget。
      syncPlaylist: (playlistId: number) => importService.startSync(playlistId, searchRuntime.getCurrentDbPath()),
      startDownload: (input: { playlistId: number; songIds?: string[] }) =>
        remoteDownloadService.startDownload({
          dbPath: searchRuntime.getCurrentDbPath(),
          playlistRowId: input.playlistId,
          songIds: input.songIds
        }),
      getDownloadStatus: () => remoteDownloadService.getStatus(),
      cancelDownload: () => remoteDownloadService.cancel()
    };

    if (await handleRemotePlaylistsRequest(req, res, remotePlaylistCtx)) {
      return;
    }

    if (await handleRemotePlaylistDetailRequest(req, res, remotePlaylistCtx)) {
      return;
    }

    if (await handleRemotePlaylistDeleteRequest(req, res, remotePlaylistCtx)) {
      return;
    }

    if (await handleRemotePlaylistSyncRequest(req, res, remotePlaylistCtx)) {
      return;
    }

    if (await handleRemotePlaylistDownloadRequest(req, res, remotePlaylistCtx)) {
      return;
    }

    if (await handleRemoteDownloadStatusRequest(req, res, remotePlaylistCtx)) {
      return;
    }

    if (await handleRemoteDownloadCancelRequest(req, res, remotePlaylistCtx)) {
      return;
    }

    // 网易云账号连接（ADR-0045）：会话态 / 扫码登录 / 个人歌单 / 账号歌单导入触发。
    // 会话 cookie 永不出本进程；renderer 只见展示态与 **main 生成**的二维码 SVG。
    const currentDbPath = searchRuntime.getCurrentDbPath();
    const neteaseAuthCtx: NeteaseAuthHandlerContext = {
      getStatus: () => {
        neteaseSessionService.bindDbPath(currentDbPath);
        return neteaseSessionService.getStatusSnapshot();
      },
      startQr: () => neteaseSessionService.startQrLogin(),
      pollQr: (key) => neteaseSessionService.pollQrLogin(key),
      refresh: () => {
        neteaseSessionService.bindDbPath(currentDbPath);
        return neteaseSessionService.refreshStatus();
      },
      logout: () => neteaseSessionService.logout(),
      listPlaylists: () => {
        neteaseSessionService.bindDbPath(currentDbPath);
        return neteaseSessionService.listAccountPlaylists(currentDbPath);
      },
      startImport: (input) => importService.startAccountImport({ ...input, dbPath: currentDbPath }),
      openAvatar: () => {
        neteaseSessionService.bindDbPath(currentDbPath);
        return neteaseSessionService.openAvatarStream();
      }
    };

    if (await handleNeteaseAuthStatusRequest(req, res, neteaseAuthCtx)) {
      return;
    }

    if (await handleNeteaseAuthQrRequest(req, res, neteaseAuthCtx)) {
      return;
    }

    if (await handleNeteaseAuthQrStatusRequest(req, res, neteaseAuthCtx)) {
      return;
    }

    if (await handleNeteaseAuthRefreshRequest(req, res, neteaseAuthCtx)) {
      return;
    }

    if (await handleNeteaseAuthLogoutRequest(req, res, neteaseAuthCtx)) {
      return;
    }

    if (await handleNeteaseAuthPlaylistsRequest(req, res, neteaseAuthCtx)) {
      return;
    }

    if (await handleNeteaseAuthImportRequest(req, res, neteaseAuthCtx)) {
      return;
    }

    if (await handleNeteaseAuthAvatarRequest(req, res, neteaseAuthCtx)) {
      return;
    }

    // 远程音频代理（ADR-0042）：`remote:` 曲目的播放走这里（renderer 单点分流），
    // 动态解析直链 / Range 直通 / 失效重解析都在 remotePlaybackService。
    if (
      await handleRemoteAudioRequest(req, res, (songId, rangeHeader) =>
        openRemoteAudioStream(searchRuntime.getCurrentDbPath(), songId, rangeHeader)
      )
    ) {
      return;
    }

    const settingsGetCtx: SettingsGetContext = {
      getWorkspacePaths: () =>
        workspaceConfig.getWorkspacePaths().then(({ audioDirs, lyricsDirs, videoDirs }) => ({
          audioDirs,
          lyricsDirs,
          // 必须透传：不透传时 GET /api/settings 永远回 `videoDirs: []`，
          // 界面里用户配好的视频目录会在刷新后消失。
          videoDirs
        })),
      getTtsSettings: () => workspaceConfig.readTtsSettings(),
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
      // 路径校验与重建编排都在 service 侧（ADR-0038 决策 4）；这里不再拼装 runtime/save/watcher。
      requestRebuild: (paths) => libraryIndexer.requestRebuild(paths)
    };

    if (await handleSettingsLibraryRequest(req, res, settingsLibraryCtx)) {
      return;
    }

    const settingsTtsCtx: SettingsTtsContext = {
      saveTtsSettings: (patch) => workspaceConfig.writeTtsSettings(patch)
    };

    if (await handleSettingsTtsRequest(req, res, settingsTtsCtx)) {
      return;
    }

    if (await handleAudioPathRequest(req, res, searchRuntime.handleResolveAudioPath)) {
      return;
    }

    if (await handleAudioFileRequest(req, res, searchRuntime.handleResolveAudioPath, getAudioMimeType)) {
      return;
    }

    // 视频端点与音频端点同形状、同库同源（DB 路径取当前查询库，与音频一致）。
    // `resolveVideoPath` 带 `media_kind = 'video'` 条件 → 音频 songId 在这里拿不到路径（404）。
    const handleResolveVideoPath = (songId: string) => resolveVideoPath(searchRuntime.getCurrentDbPath(), songId);

    if (await handleVideoPathRequest(req, res, handleResolveVideoPath)) {
      return;
    }

    if (await handleVideoFileRequest(req, res, handleResolveVideoPath, getVideoMimeType)) {
      return;
    }

    // 远程封面（ADR-0042）：只接 `remote:` songId 与 `playlistId` 两类请求；
    // 其余 `/api/cover-file` 请求返回 false 落到下面的文件路径 handler（本地行为不变）。
    if (
      await handleRemoteCoverRequest(req, res, (input) =>
        openRemoteCoverStream(searchRuntime.getCurrentDbPath(), input)
      )
    ) {
      return;
    }

    if (await handleCoverFileRequest(req, res, searchRuntime.handleResolveCoverSource, getImageMimeType)) {
      return;
    }

    if (await handleSongLinesRequest(req, res, songLibraryService.handleSongLines)) {
      return;
    }

    // 请求时**一次**读配置：同一份 `audioDirs` 既当响应的 `roots`、又当逐条归属的基准。
    // 不新增 `/api/library-roots` 端点（那会与设置页产生第二份"有哪些根"的真相），
    // 也**不得**用 `useSettings` 的草稿态（那是编辑面，可能含未保存的目录）。
    if (
      await handleSongsRequest(req, res, async () => {
        const { audioDirs } = await workspaceConfig.getWorkspacePaths();
        return songLibraryService.handleAllSongs(audioDirs);
      })
    ) {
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

    // Anki 制卡（ADR-0038 决策 3）：dbPath 与 mediaHandlers 同源（getCurrentDbPath），
    // 不再有 main/index.ts 自算的第二份路径真相。
    const ankiCtx: AnkiCardsContext = {
      getDbPath: () => searchRuntime.getCurrentDbPath(),
      resolveAudioPath: searchRuntime.handleResolveAudioPath,
      submitAnkiCard: ankiService.submitAnkiCard
    };

    if (await handleAnkiCardsRequest(req, res, ankiCtx)) {
      return;
    }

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
        // 写入归 service（ADR-0038 决策 4）：本层只校验请求体形状。
        await songLibraryService.updateDurationSec(payload.songId, payload.durationSec);
        res.writeHead(200);
        res.end(JSON.stringify({ ok: true }));
      } catch (err) {
        res.writeHead(500);
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'unknown' }));
      }
      return;
    }

    // 曲库版本探测（ADR-0018）：浏览器模式（无 preload 桥）下 renderer 走这里对版本，
    // 与 IPC 'library-revision' 同源同值。
    if (req.url === '/api/library-revision' && req.method === 'GET') {
      res.writeHead(200);
      res.end(JSON.stringify({ revision: libraryEvents.getLibraryRevision() }));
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
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(PORT, '127.0.0.1', () => {
      server.off('error', reject);
      console.log(`✓ In-process backend API server running at http://127.0.0.1:${PORT}`);
      resolve();
    });
  }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'EADDRINUSE') {
      throw error;
    }
    // Port conflicts are an environment problem, not a reason to leave the
    // app windowless. The caller logs the bootstrap failure, but the window
    // must still be created so the user sees a real application.
    console.error(
      `In-process API server could not listen on 127.0.0.1:${PORT}: ${error.message}. ` +
        'The window will still open; API-backed features are unavailable until the port is free.'
    );
  });

  // 远程缓存的启动清理（ADR-0042 决策 6）：清 `.part` 残留 / 无主条目 / 曲目已不存在的孤儿，
  // 再跑一次上限淘汰。库路径未就绪时跳过（孤儿判定需要远程表；拿不到就只做不了孤儿清理，
  // 但这里连库都没有，整段跳过是安全的最小行为）。
  const bootDbPath = searchRuntime.getCurrentDbPath();
  if (bootDbPath) {
    void remoteAudioCacheService
      .runMaintenance(bootDbPath, () => remoteLibraryService.listRemoteSongIds(bootDbPath))
      .catch((error) => {
        console.error('[remote-cache] 启动清理失败：', error instanceof Error ? error.message : error);
      });
  }

  const shutdown = () => {
    libraryIndexer.stopLibraryWatchers();
    // 索引族任务由 worker 承担：退出时 terminate，避免旧实现那种「子进程无人收」的状况。
    void libraryIndexer.cancelIndexTasks();
    server.close();
    void searchRuntime.getAnalyzer()?.terminate();
    closeReadOnlyDbs();
    closeVideoReadOnlyDbs();
    closeDictionaryService();
  };

  // dev 终端 Ctrl+C 走 SIGINT，不触发 before-quit（那里才是受保证的 TTS 回收路径）。
  // 这里 best-effort fire-and-forget：不阻塞既有同步 shutdown()，进程可能在 kill 落地前退出，不保证回收。
  const shutdownOnSignal = () => {
    void ttsService.shutdownTts();
    shutdown();
  };

  process.on('SIGINT', shutdownOnSignal);
  process.on('SIGTERM', shutdownOnSignal);
  app.on('will-quit', shutdown);
}
