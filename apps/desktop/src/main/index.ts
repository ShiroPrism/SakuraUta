import { app, BrowserWindow, dialog, ipcMain, type OpenDialogOptions } from 'electron';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { readLyricsMetadataFile, resolveAudioPath } from './services/fileResolver.js';
import { checkAnkiAvailable, submitAnkiCard } from './services/ankiService.js';
import { getLibraryRevision, onLibraryUpdated } from './services/libraryEvents.js';
import * as workspaceConfig from './services/workspaceConfig.js';
import * as searchRuntime from './services/searchRuntime.js';
import * as libraryIndexer from './services/libraryIndexer.js';
import { startInProcessApiServer } from './server/apiServer.js';
import {
  createMainWindow,
  createMenu,
  getDevRendererUrl,
  getMainWindow,
  registerWindowControlHandlers
} from './windows/mainWindow.js';
import type { AnkiCardPayload } from '@shared/types/anki.js';
import type { WordStatsQuery } from '@shared/types/wordStats.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// 开发态启用 CDP 远程调试端口，供 Playwright MCP / chrome-devtools MCP 连接接管 Electron。
// 端口可由 OKASHI_DEBUG_PORT 覆盖（默认 9222）；OKASHI_DEBUG_ADDRESS 可指定监听地址
// （不设置时由 Chromium 默认回环监听）。仅 dev 环境（未打包）生效，避免生产暴露调试端口。
if (!app.isPackaged) {
  const debugPort = process.env['OKASHI_DEBUG_PORT'] ?? '9222';
  app.commandLine.appendSwitch('remote-debugging-port', debugPort);
  if (process.env['OKASHI_DEBUG_ADDRESS']) {
    app.commandLine.appendSwitch('remote-debugging-address', process.env['OKASHI_DEBUG_ADDRESS']);
  }
}

let dbPath = '';

function getAppRoot(): string {
  // 打包态 index.js 位于 resources/app.asar/out/main/，开发态位于 apps/desktop/out/main/，向上 4 级到仓库根目录
  return app.isPackaged ? process.resourcesPath : path.resolve(__dirname, '../../../..');
}

function resolveDesktopDbPath(appRoot: string): string {
  const sqlitePath = path.join(appRoot, 'data', 'okashi.sqlite');
  if (existsSync(sqlitePath)) {
    return sqlitePath;
  }

  const legacyDbPath = path.join(appRoot, 'data', 'okashi.db');
  return legacyDbPath;
}

async function bootstrapBackend(): Promise<void> {
  await searchRuntime.initializeServices();
  const initialPaths = await workspaceConfig.getWorkspacePaths();
  try {
    // videoDirs 一并交给监听器：不传时它自己会回落到 settings.json（同源取数），
    // 显式透传是为了让「启动即监听用户配好的视频目录」这件事在读代码时就成立。
    await libraryIndexer.startLibraryWatchers(initialPaths.audioDirs, initialPaths.lyricsDirs, initialPaths.videoDirs);
  } catch (error) {
    const watcherError = `初始化目录监听失败：${error instanceof Error ? error.message : '未知错误'}`;
    libraryIndexer.setWatcherError(watcherError);
    console.error(watcherError);
  }

  await startInProcessApiServer();

  // Resolve db path from app root for Anki IPC handlers.
  const appRoot = getAppRoot();
  dbPath = resolveDesktopDbPath(appRoot);
}

async function pickPath(dialogOptions: OpenDialogOptions): Promise<string | null> {
  const targetWindow = BrowserWindow.getFocusedWindow() ?? getMainWindow() ?? undefined;
  const result = targetWindow
    ? await dialog.showOpenDialog(targetWindow, dialogOptions)
    : await dialog.showOpenDialog(dialogOptions);

  if (result.canceled || result.filePaths.length === 0) {
    return null;
  }

  return result.filePaths[0] ?? null;
}

app.on('ready', async () => {
  try {
    await bootstrapBackend();
  } catch (error) {
    console.error('Backend bootstrap failed:', error);
  }
  createMainWindow();
  createMenu();
  registerWindowControlHandlers();

  // 曲库变更 → renderer 自动刷新歌曲列表（ADR-0016 查询路径配套），
  // 并带上曲库版本号让 renderer 作废派生缓存（ADR-0018）。
  onLibraryUpdated((payload) => {
    getMainWindow()?.webContents.send('library-index-updated', payload);
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (getMainWindow() === null) {
    createMainWindow();
  }
});

ipcMain.handle('search', async (_event, word: string) => {
  if (!searchRuntime.isReady()) {
    throw new Error('Search backend is not ready');
  }
  return searchRuntime.handleSearch(word);
});

ipcMain.handle('word-stats', async (_event, query: Partial<WordStatsQuery> = {}) => {
  if (!searchRuntime.getSearchService()) {
    throw new Error('Search backend is not ready');
  }
  return searchRuntime.getWordStats(query);
});

// 曲库版本探测（ADR-0018）：renderer 进入派生数据页面前主动对一次版本，
// 避免依赖「事件必然送达」——事件丢失时缓存也能靠版本比对作废。
ipcMain.handle('library-revision', () => getLibraryRevision());

ipcMain.handle('resolve-audio-path', async (_event, songId: string) => {
  if (!searchRuntime.isReady()) {
    throw new Error('Search backend is not ready');
  }

  const audioPath = await searchRuntime.handleResolveAudioPath(songId);
  return audioPath ? pathToFileURL(audioPath).toString() : null;
});

ipcMain.handle('get-app-info', () => ({
  version: app.getVersion(),
  isDev: Boolean(getDevRendererUrl())
}));

ipcMain.handle('pick-library-directory', () =>
  pickPath({
    title: '选择音乐库文件夹',
    properties: ['openDirectory']
  })
);

ipcMain.handle('pick-yomitan-zip-file', () =>
  pickPath({
    title: '选择 Yomitan 词典压缩包',
    properties: ['openFile'],
    filters: [
      { name: 'Yomitan Dictionary', extensions: ['zip'] },
      { name: 'All Files', extensions: ['*'] }
    ]
  })
);

// TTS 设置页「导入本地 .vvm」的选文件对话框（导入本身走 POST /api/tts/models/import）。
ipcMain.handle('pick-vvm-model-file', () =>
  pickPath({
    title: '选择 VOICEVOX 模型文件',
    properties: ['openFile'],
    filters: [
      { name: 'VOICEVOX Model', extensions: ['vvm'] },
      { name: 'All Files', extensions: ['*'] }
    ]
  })
);

ipcMain.handle('anki-get-song-lyrics', async (_event, songId: string) => {
  if (!dbPath) {
    throw new Error('Database not ready');
  }
  const metadata = await readLyricsMetadataFile(dbPath, songId);
  return metadata?.entries ?? [];
});

ipcMain.handle('anki-check-connect', async (_event, url: string) => checkAnkiAvailable(url));

ipcMain.handle('anki-submit-card', async (_event, payload: AnkiCardPayload) => {
  if (!dbPath) {
    return { status: 'error', message: '数据库未就绪，请稍后再试' };
  }

  // Resolve actual audio file path from database if not provided
  let audioFilePath = payload.audioFilePath;
  if (!audioFilePath && payload.songId) {
    audioFilePath = (await resolveAudioPath(dbPath, payload.songId)) ?? '';
  }

  return submitAnkiCard({ ...payload, audioFilePath });
});
