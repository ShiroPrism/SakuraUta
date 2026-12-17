import { app } from 'electron';
import { createServer } from 'node:http';

import { handleSearchRequest, handleWordStatsRequest } from '../handlers/queryHandlers.js';
import {
  handleDeleteDictionaryRequest,
  handleImportDictionaryRequest,
  handleListDictionariesRequest,
  handleReorderDictionariesRequest,
  handleSetDictionaryEnabledRequest,
  handleUpdateDictionaryLanguageRequest,
  handleWordDetailRequest
} from '../handlers/dictionaryHandlers.js';
import {
  handleSettingsGetRequest,
  handleSettingsOnlineServicesRequest,
  handleSettingsRebuildStatusRequest,
  handleSettingsRebuildRequest,
  handleSettingsLibraryRequest,
  handleSettingsTtsRequest,
  handleSettingsUiRequest,
  type SettingsGetContext,
  type SettingsOnlineServicesContext,
  type SettingsRebuildStatusContext,
  type SettingsRebuildContext,
  type SettingsLibraryContext,
  type SettingsTtsContext,
  type SettingsUiContext
} from '../handlers/settingsHandlers.js';
import { createMenu } from '../windows/mainWindow.js';
import {
  handleTtsCacheClearRequest,
  handleTtsEnginesRequest,
  handleTtsSpeakRequest,
  handleTtsStatusRequest,
  handleTtsVoicesRequest,
  type TtsHandlerContext
} from '../handlers/ttsHandlers.js';
import { PayloadTooLargeError, parseJsonBody } from '../handlers/httpBody.js';
import {
  handleAudioErrorRequest,
  handleAudioFileRequest,
  handleCoverFileRequest,
  handleLyricsMetadataRequest,
  handleRemoteAudioRequest,
  handleRemoteCoverRequest,
  handleSongLinesRequest,
  handleLineTokensRequest,
  handleSongsRequest,
  handleSongMetadataRequest,
  handleVideoFileRequest
} from '../handlers/mediaHandlers.js';
import {
  handleImportCancelRequest,
  handleImportPreviewRequest,
  handleImportStartRequest,
  handleImportStatusRequest,
  type ImportHandlerContext
} from '../handlers/importHandlers.js';
import {
  handleRemotePlaylistDeleteRequest,
  handleRemotePlaylistDetailRequest,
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
import {
  handleAnkiCardsRequest,
  handleAnkiCatalogRequest,
  handleAnkiFfmpegRequest,
  handleAnkiProfilesRequest,
  handleAnkiValidateProfileRequest,
  handleAnkiWordLookupRequest,
  type AnkiCardsContext
} from '../handlers/ankiHandlers.js';
import { handleLyricGrammarRequest } from '../handlers/grammarHandlers.js';
import {
  handleLyricsAudioSourcesRequest,
  handleLyricsTimelineRequest,
  handleLyricsTimelineUndoRequest
} from '../handlers/lyricsTimelineHandlers.js';
import {
  handleTokenizerDictionariesListRequest,
  handleTokenizerDictionaryDownloadRequest,
  handleTokenizerDictionaryRemoveRequest,
  handleTokenizerDictionaryRestoreRequest,
  handleTokenizerDictionarySelectRequest
} from '../handlers/tokenizerDictionaryHandlers.js';
import {
  handleWebDavConnectionDeleteRequest,
  handleWebDavConnectionSaveRequest,
  handleWebDavListRequest,
  handleWebDavPreflightRequest,
  handleWebDavTestRequest,
  type WebDavHandlerContext
} from '../handlers/webDavHandlers.js';
import { getAudioMimeType, getImageMimeType, listExternalAudioCacheKeys } from '../services/fileResolver.js';
import { clearVideoPathCaches, getVideoMimeType, resolveVideoSource } from '../services/videoResolver.js';
import { closeIndexReadDbs } from '../services/indexDb.js';
import { closeDictionaryService } from '../services/dictionaryService.js';
import * as dictionaryAssets from '../services/dictionaryAssets.js';
import * as ffmpegAssets from '../services/ffmpegAssets.js';
import { shouldConvergeAfterDictionaryInstall } from '../services/dictionaryConvergePolicy.js';
import * as dictionaryService from '../services/dictionaryService.js';
import * as workspaceConfig from '../services/workspaceConfig.js';
import * as searchRuntime from '../services/searchRuntime.js';
import * as libraryIndexer from '../services/libraryIndexer.js';
import * as libraryEvents from '../services/libraryEvents.js';
import * as songLibraryService from '../services/songLibraryService.js';
import * as lyricsTimelineService from '../services/lyricsTimelineEditor.js';
import * as grammarSidecarService from '../services/grammarSidecar.js';
import * as ttsService from '../services/ttsService.js';
import * as ankiService from '../services/ankiService.js';
import * as ankiProfileService from '../services/ankiProfileService.js';
import * as importService from '../services/importService.js';
import * as neteaseSessionService from '../services/neteaseSessionService.js';
import * as remoteLibraryService from '../services/remoteLibraryService.js';
import * as remotePlaylistService from '../services/remotePlaylistService.js';
import * as remoteAudioCacheService from '../services/remoteAudioCacheService.js';
import * as webDavConnectionService from '../services/webDavConnectionService.js';
import { openWebDavVideoStream } from '../services/webDavPlaybackService.js';
import { cancelWordStats, runWordStats } from '../services/wordStatsRuntime.js';
import {
  invalidatePlaybackUrls,
  openRemoteAudioStream,
  openRemoteCoverStream
} from '../services/remotePlaybackService.js';
import {
  invalidateExternalNeteaseUrls,
  openExternalAudioStream,
  openExternalCoverStream,
  resolveCachedExternalAudioPath
} from '../services/externalAudioPlaybackService.js';
import { disposeYoutubeSandbox } from '../services/youtubeSandbox.js';
import { isLoopbackHostHeader, listenInProcessApiServer } from './apiServerListen.js';

const DEV_ALLOWED_ORIGINS = new Set(['http://localhost:5173', 'http://127.0.0.1:5173', 'null']);
const PACKAGED_ALLOWED_ORIGINS = new Set(['null']);

export interface InProcessApiServerOptions {
  /** 监听端口；打包态默认 `0`（动态空闲端口），开发态默认 `3001`（占用时可回退）。 */
  port?: number;
  /** 允许携带 CORS 响应的 Origin 集合。 */
  allowedOrigins?: ReadonlySet<string>;
  /** 端口占用时是否直接拒绝启动（不回退）。 */
  failOnPortInUse?: boolean;
  /** 指定端口被占用时是否回退到动态空闲端口。 */
  fallbackToEphemeral?: boolean;
}

export async function startInProcessApiServer(options: InProcessApiServerOptions = {}): Promise<number> {
  const allowedOrigins = options.allowedOrigins ?? (app.isPackaged ? PACKAGED_ALLOWED_ORIGINS : DEV_ALLOWED_ORIGINS);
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
  webDavConnectionService.bindDbPath(searchRuntime.getCurrentDbPath());
  neteaseSessionService.onSessionChanged(() => {
    invalidatePlaybackUrls();
    invalidateExternalNeteaseUrls();
  });

  const server = createServer(async (req, res) => {
    try {
      if (!isLoopbackHostHeader(req.headers.host)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Forbidden host' }));
        return;
      }

      const requestOrigin = req.headers.origin;
      if (requestOrigin && allowedOrigins.has(requestOrigin)) {
        res.setHeader('Access-Control-Allow-Origin', requestOrigin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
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
        // 下载完成钩子在这里组合（`dictionaryAssets` 保持叶子，不反向依赖索引族）：
        // 先重载查询侧 —— 缺失词典会被分析器缓存为 `null`，不重载新词典就永远不可用；
        // 再按「有没有待重建的日语 / 中文切换 / 下载的是不是当前生效的词典」决定是否补 enrich。
        startDownload: (id: string) =>
          dictionaryAssets.startDictionaryDownload(id, {
            onInstalled: async (installedId) => {
              await searchRuntime.reinitializeServices();
              const status = await dictionaryAssets.getDictionaryStatus();
              if (
                !shouldConvergeAfterDictionaryInstall({
                  installedId,
                  jaRebuildRequired: status.ja.rebuildRequired,
                  zhRebuildRequired: status.zh.rebuildRequired,
                  currentJaDictKind: searchRuntime.getJaDictKind(),
                  currentZhDictKind: searchRuntime.getZhDictKind()
                })
              ) {
                return;
              }
              libraryIndexer.schedulePostDictionaryConverge();
            }
          }),
        remove: async (id: string) => {
          const result = await dictionaryAssets.removeDictionary(id);
          if (result.removed) {
            // 查询侧可能已把该词典加载进内存；删文件不会卸载它，必须重建分析器实例。
            await searchRuntime.reinitializeServices();
          }
          return result;
        },
        restore: (id: string) => dictionaryAssets.restoreBundledDictionary(id),
        select: async (id: string) => {
          const result = await dictionaryAssets.selectDictionary(id);
          // 待重建切换被撤回（切回 effective）时，消费目录保存留下的 pending 索引。
          if (result.ok && !result.rebuildRequired) {
            libraryIndexer.resumePendingIndexAfterDictionaryResolved();
          }
          return result;
        },
        isDownloading: () => dictionaryAssets.isDownloading(),
        isRebuilding: () => libraryIndexer.getStatusSnapshot().rebuildInProgress,
        // 切换词典只需避开正在构造索引请求的 index 任务；富化 / 回填不读 desired 词典口径。
        isIndexTaskRunning: () => libraryIndexer.getStatusSnapshot().autoIndexInProgress,
        isIndexing: () => {
          const status = libraryIndexer.getStatusSnapshot();
          return status.rebuildInProgress || status.autoIndexInProgress || status.backgroundPhase.active;
        }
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

      if (await handleTokenizerDictionaryRemoveRequest(req, res, tokenizerDictionaryCtx)) {
        return;
      }

      if (await handleTokenizerDictionaryRestoreRequest(req, res, tokenizerDictionaryCtx)) {
        return;
      }

      if (
        await handleWordStatsRequest(req, res, async (options, scope) => {
          const dbPath = searchRuntime.getCurrentDbPath();
          if (!dbPath) {
            return {
              entries: [],
              totalSongs: 0,
              totalCount: 0,
              totalWords: 0,
              matchedWords: 0,
              hasMore: false
            };
          }
          const { showOnlinePlaylists } = await workspaceConfig.readOnlineServicesSettings();
          return runWordStats({ ...options, dbPath, scope, excludeRemote: !showOnlinePlaylists });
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

      if (await handleUpdateDictionaryLanguageRequest(req, res, dictionaryService.setDictionarySourceLanguage)) {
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
      // VOICEVOX 是纯连接引擎（用户自启），这里只有查询 / 合成 / 清缓存。
      const ttsCtx: TtsHandlerContext = {
        getEngines: (language) => ttsService.getEngines(language),
        getStatus: (language) => ttsService.getStatus(language),
        listVoices: (language) => ttsService.listVoices(language),
        speak: (language, text) => ttsService.speak(language, text),
        speakAnkiWord: (language, text) => ttsService.speakAnkiWord(language, text),
        clearCache: () => ttsService.clearCache()
      };

      if (await handleTtsEnginesRequest(req, res, ttsCtx)) {
        return;
      }

      if (await handleTtsStatusRequest(req, res, ttsCtx)) {
        return;
      }

      if (await handleTtsVoicesRequest(req, res, ttsCtx)) {
        return;
      }

      if (await handleTtsSpeakRequest(req, res, ttsCtx)) {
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
        // 同步（批 2，ADR-0042）：预校验同步返回，任务在 services 里 fire-and-forget。
        syncPlaylist: (playlistId: number) => importService.startSync(playlistId, searchRuntime.getCurrentDbPath())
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

      if (handleAudioErrorRequest(req, res)) {
        return;
      }

      const settingsGetCtx: SettingsGetContext = {
        getWorkspacePaths: () =>
          workspaceConfig.getWorkspacePaths().then(({ audioDirs, lyricsDirs, videoDirs, subtitleDirs }) => ({
            audioDirs,
            lyricsDirs,
            // 必须透传：不透传时 GET /api/settings 永远回 `videoDirs: []`，
            // 界面里用户配好的视频目录会在刷新后消失。
            videoDirs,
            subtitleDirs
          })),
        getTtsSettings: () => workspaceConfig.readTtsSettings(),
        getOnlineServicesSettings: () => workspaceConfig.readOnlineServicesSettings(),
        getUiSettings: () => workspaceConfig.readUiSettings(),
        getWebDavConnections: () => webDavConnectionService.listConnections(),
        getStatusSnapshot: () => libraryIndexer.getStatusSnapshot()
      };

      const webDavCtx: WebDavHandlerContext = {
        testConnection: (input) => webDavConnectionService.testConnection(input),
        listDirectory: (input) => webDavConnectionService.listDirectory(input),
        preflight: (connectionId) => webDavConnectionService.preflightConnection(connectionId),
        saveConnection: (input) => webDavConnectionService.saveConnection(input),
        removeConnection: (connectionId) => webDavConnectionService.removeConnection(connectionId),
        isIndexBusy: () =>
          libraryIndexer.getRebuildStatusSnapshot().rebuildInProgress ||
          libraryIndexer.getStatusSnapshot().autoIndexInProgress
      };

      if (await handleWebDavTestRequest(req, res, webDavCtx)) {
        return;
      }

      if (await handleWebDavListRequest(req, res, webDavCtx)) {
        return;
      }

      if (await handleWebDavPreflightRequest(req, res, webDavCtx)) {
        return;
      }

      if (await handleWebDavConnectionSaveRequest(req, res, webDavCtx)) {
        return;
      }

      if (await handleWebDavConnectionDeleteRequest(req, res, webDavCtx)) {
        return;
      }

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
        // 路径校验与增量索引编排都在 service 侧（ADR-0038 决策 4 / ADR-0068）；
        // 这里不再拼装 runtime/save/watcher，也不因索引运行中拒绝保存。
        requestLibraryApply: (paths) => libraryIndexer.requestLibraryApply(paths)
      };

      if (await handleSettingsLibraryRequest(req, res, settingsLibraryCtx)) {
        return;
      }

      const settingsRebuildCtx: SettingsRebuildContext = {
        getRebuildInProgress: () => libraryIndexer.getRebuildStatusSnapshot().rebuildInProgress,
        getAutoIndexInProgress: () => libraryIndexer.getRebuildStatusSnapshot().indexInProgress,
        requestRebuildCurrent: () => libraryIndexer.requestRebuildCurrent()
      };

      if (await handleSettingsRebuildRequest(req, res, settingsRebuildCtx)) {
        return;
      }

      const settingsTtsCtx: SettingsTtsContext = {
        saveTtsSettings: (patch) => workspaceConfig.writeTtsSettings(patch)
      };

      if (await handleSettingsTtsRequest(req, res, settingsTtsCtx)) {
        return;
      }

      const settingsOnlineServicesCtx: SettingsOnlineServicesContext = {
        saveOnlineServicesSettings: (patch) => workspaceConfig.writeOnlineServicesSettings(patch),
        onOnlineVisibilityChanged: () => {
          libraryEvents.emitLibraryUpdated('online-visibility');
        }
      };

      if (await handleSettingsOnlineServicesRequest(req, res, settingsOnlineServicesCtx)) {
        return;
      }

      const settingsUiCtx: SettingsUiContext = {
        saveUiSettings: (patch) => workspaceConfig.writeUiSettings(patch),
        onLocaleChanged: (locale) => {
          createMenu(locale);
        }
      };

      if (await handleSettingsUiRequest(req, res, settingsUiCtx)) {
        return;
      }

      if (
        await handleAudioFileRequest(
          req,
          res,
          searchRuntime.handleResolveAudioSource,
          getAudioMimeType,
          (songId, sources, rangeHeader) =>
            openExternalAudioStream(searchRuntime.getCurrentDbPath(), songId, sources, rangeHeader)
        )
      ) {
        return;
      }

      const handleResolveVideoSource = (songId: string) => resolveVideoSource(searchRuntime.getCurrentDbPath(), songId);

      if (await handleVideoFileRequest(req, res, handleResolveVideoSource, getVideoMimeType, openWebDavVideoStream)) {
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

      if (
        await handleCoverFileRequest(req, res, searchRuntime.handleResolveCoverSource, getImageMimeType, (sources) =>
          openExternalCoverStream(searchRuntime.getCurrentDbPath(), sources)
        )
      ) {
        return;
      }

      if (await handleSongLinesRequest(req, res, songLibraryService.handleSongLines)) {
        return;
      }

      if (
        await handleLyricGrammarRequest(req, res, (songId) =>
          grammarSidecarService.readGrammarSidecar({
            dbPath: searchRuntime.getCurrentDbPath(),
            songId
          })
        )
      ) {
        return;
      }

      // 请求时**一次**读配置：同一份 `audioDirs` 既当响应的 `roots`、又当逐条归属的基准。
      // 不新增 `/api/library-roots` 端点（那会与设置页产生第二份"有哪些根"的真相），
      // 也**不得**用 `useSettings` 的草稿态（那是编辑面，可能含未保存的目录）。
      if (
        await handleSongsRequest(req, res, async () => {
          const { audioDirs, lyricsDirs } = await workspaceConfig.getWorkspacePaths();
          return songLibraryService.handleAllSongs(audioDirs, lyricsDirs);
        })
      ) {
        return;
      }

      if (await handleSongMetadataRequest(req, res, songLibraryService.handleSongMetadata)) {
        return;
      }

      if (await handleLyricsMetadataRequest(req, res, songLibraryService.handleLyricsMetadata)) {
        return;
      }

      if (await handleLyricsTimelineRequest(req, res, lyricsTimelineService.editLyricsTimeline)) {
        return;
      }

      if (await handleLyricsAudioSourcesRequest(req, res, lyricsTimelineService.editLyricsAudioSources)) {
        return;
      }

      if (await handleLyricsTimelineUndoRequest(req, res, lyricsTimelineService.undoLyricsTimeline)) {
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
        resolveAudioSource: searchRuntime.handleResolveAudioSource,
        resolveCachedExternalAudioPath: (songId, sources) =>
          resolveCachedExternalAudioPath(searchRuntime.getCurrentDbPath(), songId, sources),
        resolveVideoSource: handleResolveVideoSource,
        submitAnkiCard: ankiService.submitAnkiCard
      };

      // profile 只读面（设置页下拉 / 校验摘要）：匹配与校验都在 ankiProfileService，handler 只传输。
      if (
        await handleAnkiProfilesRequest(req, res, {
          getBuiltinProfiles: ankiProfileService.getBuiltinProfiles
        })
      ) {
        return;
      }

      if (
        await handleAnkiCatalogRequest(req, res, {
          getAnkiCatalog: ankiProfileService.getAnkiCatalog
        })
      ) {
        return;
      }

      if (
        await handleAnkiValidateProfileRequest(req, res, {
          validateProfileAgainstModel: ankiProfileService.validateProfileAgainstModel
        })
      ) {
        return;
      }

      if (
        await handleAnkiWordLookupRequest(req, res, {
          lookupAnkiWord: ankiService.lookupAnkiWord
        })
      ) {
        return;
      }

      if (await handleAnkiCardsRequest(req, res, ankiCtx)) {
        return;
      }

      if (
        await handleAnkiFfmpegRequest(req, res, {
          getStatus: () => ffmpegAssets.getFfmpegStatus(),
          startDownload: () => ffmpegAssets.startFfmpegDownload(),
          removeManaged: () => ffmpegAssets.removeManagedFfmpeg(),
          isDownloading: () => ffmpegAssets.isFfmpegDownloading()
        })
      ) {
        return;
      }

      if (req.method === 'PUT' && req.url?.startsWith('/api/song-duration')) {
        try {
          const payload = (await parseJsonBody(req)) as { songId?: string; durationSec?: number };
          if (!payload.songId || typeof payload.durationSec !== 'number') {
            res.writeHead(400);
            res.end(JSON.stringify({ error: 'Missing songId or durationSec' }));
            return;
          }
          // 写入归 service（ADR-0038 决策 4）：本层只校验请求体形状。
          // `busy` = 索引族正在写库 / CLI 持锁：本次不写、不报错（播放器下次 loadedmetadata 再回写）。
          const outcome = await songLibraryService.updateDurationSec(payload.songId, payload.durationSec);
          res.writeHead(200);
          res.end(JSON.stringify(outcome === 'busy' ? { ok: false, reason: 'busy' } : { ok: true }));
        } catch (err) {
          if (err instanceof PayloadTooLargeError) {
            res.writeHead(413);
            res.end(JSON.stringify({ error: err.message }));
            return;
          }
          if (err instanceof SyntaxError) {
            res.writeHead(400);
            res.end(JSON.stringify({ error: 'Invalid JSON body' }));
            return;
          }
          res.writeHead(500);
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'unknown' }));
        }
        return;
      }

      // 曲库版本探测（ADR-0018）：浏览器模式（无 preload 桥）下 renderer 走这里对版本，
      // 与 IPC 'library-index-updated' 同源。双域（catalog / token）一起返回：
      // 事件丢失后探测要能分别收敛，只回一个版本会让另一域永久停在旧值。
      if (req.url === '/api/library-revision' && req.method === 'GET') {
        res.writeHead(200);
        res.end(JSON.stringify(libraryEvents.getLibraryRevisionSnapshot()));
        return;
      }

      if (req.url === '/api/info') {
        res.writeHead(200);
        res.end(JSON.stringify({ version: app.getVersion(), mode: app.isPackaged ? 'packaged' : 'dev' }));
      } else {
        res.writeHead(404);
        res.end(JSON.stringify({ error: 'Not found' }));
      }
    } catch (error) {
      console.error('[apiServer] Unhandled request error:', req.method, req.url, error);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Internal server error' }));
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });

  const port = options.port ?? (app.isPackaged ? 0 : 3001);
  const fallbackToEphemeral =
    options.fallbackToEphemeral ?? (!app.isPackaged && options.port === undefined && !options.failOnPortInUse);
  const actualPort = await listenInProcessApiServer(server, port, {
    failOnPortInUse: options.failOnPortInUse === true,
    fallbackToEphemeral
  });

  // 远程缓存的启动清理（ADR-0042 决策 6）：清 `.part` 残留 / 无主条目 / 曲目已不存在的孤儿，
  // 再跑一次上限淘汰。库路径未就绪时跳过（孤儿判定需要远程表；拿不到就只做不了孤儿清理，
  // 但这里连库都没有，整段跳过是安全的最小行为）。
  const bootDbPath = searchRuntime.getCurrentDbPath();
  if (bootDbPath) {
    void remoteAudioCacheService
      .runMaintenance(bootDbPath, () => {
        const remoteIds = remoteLibraryService.listRemoteSongIds(bootDbPath);
        if (remoteIds === null) {
          return null;
        }
        return [...remoteIds, ...listExternalAudioCacheKeys(bootDbPath)];
      })
      .catch((error) => {
        console.error('[remote-cache] 启动清理失败：', error instanceof Error ? error.message : error);
      });
  }

  const shutdown = () => {
    libraryIndexer.stopLibraryWatchers();
    // 索引族任务由 worker 承担：退出时 terminate，避免旧实现那种「子进程无人收」的状况。
    void libraryIndexer.cancelIndexTasks();
    cancelWordStats();
    server.close();
    void searchRuntime.getAnalyzer()?.terminate();
    closeIndexReadDbs();
    closeDictionaryService();
    disposeYoutubeSandbox();
  };

  // dev 终端 Ctrl+C 走 SIGINT，不触发 before-quit。TTS 没有需要回收的子进程
  // （VOICEVOX 由用户自己启动），这里只收掉本进程自己的资源。
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  app.on('will-quit', shutdown);

  return actualPort;
}
