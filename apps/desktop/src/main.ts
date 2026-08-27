import { app, BrowserWindow, dialog, ipcMain, Menu, type OpenDialogOptions } from 'electron';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readLyricsMetadataFile, resolveAudioPath } from './services/fileResolver.js';
import { checkAnkiAvailable, submitAnkiCard } from './services/ankiService.js';
import type { AnkiCardPayload } from './types/anki.js';
import type { WordStatsQuery } from './types/wordStats.js';
import { spawn, type ChildProcess } from 'node:child_process';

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

let mainWindow: BrowserWindow | null = null;
let backendProcess: ChildProcess | null = null;
let backendReady = false;
let dbPath = '';

function getAppRoot(): string {
  // 开发态 main.js 位于 apps/desktop/out/main/，向上 4 级到仓库根目录
  return app.isPackaged ? process.resourcesPath : path.resolve(__dirname, '../../../..');
}

function getRendererEntryUrl(): string {
  return pathToFileURL(path.join(__dirname, '..', 'renderer', 'index.html')).toString();
}

/**
 * electron-vite dev 会注入 ELECTRON_RENDERER_URL（指向 renderer dev server）。
 * 打包/preview 环境下该变量不存在，走本地 index.html。
 */
function getDevRendererUrl(): string | undefined {
  return process.env['ELECTRON_RENDERER_URL'];
}

function resolveDesktopDbPath(appRoot: string): string {
  const sqlitePath = path.join(appRoot, 'data', 'okashi.sqlite');
  if (existsSync(sqlitePath)) {
    return sqlitePath;
  }

  const legacyDbPath = path.join(appRoot, 'data', 'okashi.db');
  return legacyDbPath;
}

function startBackendServer(): void {
  if (backendProcess && !backendProcess.killed) {
    return;
  }

  const backendEntry = path.join(__dirname, 'main-dev.js');
  backendProcess = spawn(process.execPath, [backendEntry], {
    stdio: 'pipe',
    windowsHide: true,
    cwd: getAppRoot(),
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: app.isPackaged ? 'production' : 'development',
      OKASHI_APP_ROOT: getAppRoot()
    }
  });

  backendProcess.stdout?.on('data', (chunk: Buffer) => {
    const message = chunk.toString();
    if (message.includes('Backend API server running')) {
      backendReady = true;
      // Resolve db path from app root for Anki IPC handlers
      const appRoot = getAppRoot();
      dbPath = resolveDesktopDbPath(appRoot);
    }
    console.log(`[backend] ${message.trim()}`);
  });

  backendProcess.stderr?.on('data', (chunk: Buffer) => {
    console.error(`[backend] ${chunk.toString().trim()}`);
  });

  backendProcess.on('exit', () => {
    backendReady = false;
    backendProcess = null;
  });
}

const createWindow = (): void => {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 700,
    frame: false,
    titleBarStyle: 'hidden',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  const devRendererUrl = getDevRendererUrl();
  const isDev = Boolean(devRendererUrl);

  const startUrl = devRendererUrl ?? getRendererEntryUrl();

  mainWindow.loadURL(startUrl);

  if (isDev) {
    mainWindow.webContents.openDevTools();
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('window-maximized-state', true);
  });

  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('window-maximized-state', false);
  });
};

app.on('ready', async () => {
  startBackendServer();
  createWindow();
  createMenu();
  registerWindowControlHandlers();
});

app.on('window-all-closed', () => {
  if (backendProcess && !backendProcess.killed) {
    backendProcess.kill();
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (mainWindow === null) {
    createWindow();
  }
});

// IPC Handlers
ipcMain.handle('search', async (_event, word: string) => {
  if (!backendReady) {
    throw new Error('Search backend is not ready');
  }
  const response = await fetch(`http://localhost:3001/api/search?word=${encodeURIComponent(word)}`);
  if (!response.ok) {
    throw new Error(`Search request failed: ${response.status}`);
  }
  return await response.json();
});

ipcMain.handle('word-stats', async (_event, query: Partial<WordStatsQuery> = {}) => {
  if (!backendReady) {
    throw new Error('Search backend is not ready');
  }
  const params = new URLSearchParams();
  if (query.scope) {
    params.set('scope', query.scope);
  }
  if (query.pos) {
    params.set('pos', query.pos);
  }
  if (typeof query.limit === 'number') {
    params.set('limit', String(query.limit));
  }
  if (query.songIds && query.songIds.length > 0) {
    params.set('songIds', query.songIds.join(','));
  }
  const response = await fetch(`http://localhost:3001/api/word-stats?${params.toString()}`);
  if (!response.ok) {
    throw new Error(`Word stats request failed: ${response.status}`);
  }
  return await response.json();
});

ipcMain.handle('resolve-audio-path', async (_event, songId: string) => {
  if (!backendReady) {
    throw new Error('Search backend is not ready');
  }

  const response = await fetch(`http://localhost:3001/api/audio-path?songId=${encodeURIComponent(songId)}`);
  if (!response.ok) {
    throw new Error(`Resolve audio path failed: ${response.status}`);
  }

  const payload = (await response.json()) as { audioPath?: string | null };
  if (!payload.audioPath) {
    return null;
  }

  return pathToFileURL(payload.audioPath).toString();
});

ipcMain.handle('get-app-info', () => {
  const isDev = Boolean(getDevRendererUrl());
  return {
    version: app.getVersion(),
    isDev
  };
});

ipcMain.handle('pick-library-directory', async () => {
  const targetWindow = BrowserWindow.getFocusedWindow() ?? mainWindow ?? undefined;
  const dialogOptions: OpenDialogOptions = {
    title: '选择音乐库文件夹',
    properties: ['openDirectory']
  };
  const result = targetWindow
    ? await dialog.showOpenDialog(targetWindow, dialogOptions)
    : await dialog.showOpenDialog(dialogOptions);

  if (result.canceled || result.filePaths.length === 0) {
    return null;
  }

  return result.filePaths[0] ?? null;
});

ipcMain.handle('pick-dictionary-database-file', async () => {
  const targetWindow = BrowserWindow.getFocusedWindow() ?? mainWindow ?? undefined;
  const dialogOptions: OpenDialogOptions = {
    title: '选择词典数据库文件',
    properties: ['openFile'],
    filters: [
      { name: 'SQLite Database', extensions: ['db', 'sqlite', 'sqlite3', 'db3'] },
      { name: 'All Files', extensions: ['*'] }
    ]
  };
  const result = targetWindow
    ? await dialog.showOpenDialog(targetWindow, dialogOptions)
    : await dialog.showOpenDialog(dialogOptions);

  if (result.canceled || result.filePaths.length === 0) {
    return null;
  }

  return result.filePaths[0] ?? null;
});

ipcMain.handle('anki-get-song-lyrics', async (_event, songId: string) => {
  if (!dbPath) {
    throw new Error('Database not ready');
  }
  const metadata = await readLyricsMetadataFile(dbPath, songId);
  return metadata?.entries ?? [];
});

ipcMain.handle('anki-check-connect', async (_event, url: string) => {
  return await checkAnkiAvailable(url);
});

ipcMain.handle('anki-submit-card', async (_event, payload: AnkiCardPayload) => {
  if (!dbPath) {
    return { status: 'error', message: '数据库未就绪，请稍后再试' };
  }

  // Resolve actual audio file path from database if not provided
  let audioFilePath = payload.audioFilePath;
  if (!audioFilePath && payload.songId) {
    audioFilePath = (await resolveAudioPath(dbPath, payload.songId)) ?? '';
  }

  return await submitAnkiCard({ ...payload, audioFilePath });
});

function createMenu(): void {
  // Use a minimal hidden menu on macOS to keep Cmd+Q and edit roles working.
  // On Windows/Linux the menu bar is hidden entirely.
  if (process.platform === 'darwin') {
    const template: Electron.MenuItemConstructorOptions[] = [
      {
        label: 'Okashi',
        submenu: [{ label: '退出', accelerator: 'CmdOrCtrl+Q', role: 'quit' }]
      },
      {
        label: '编辑',
        submenu: [
          { label: '撤销', accelerator: 'CmdOrCtrl+Z', role: 'undo' },
          { label: '重做', accelerator: 'CmdOrCtrl+Y', role: 'redo' },
          { type: 'separator' },
          { label: '剪切', accelerator: 'CmdOrCtrl+X', role: 'cut' },
          { label: '复制', accelerator: 'CmdOrCtrl+C', role: 'copy' },
          { label: '粘贴', accelerator: 'CmdOrCtrl+V', role: 'paste' }
        ]
      }
    ];
    const menu = Menu.buildFromTemplate(template);
    Menu.setApplicationMenu(menu);
    return;
  }

  Menu.setApplicationMenu(null);
}

function registerWindowControlHandlers(): void {
  ipcMain.handle('window-minimize', () => {
    const target = BrowserWindow.getFocusedWindow() ?? mainWindow;
    target?.minimize();
  });

  ipcMain.handle('window-maximize', () => {
    const target = BrowserWindow.getFocusedWindow() ?? mainWindow;
    if (target?.isMaximized()) {
      target.unmaximize();
    } else {
      target?.maximize();
    }
  });

  ipcMain.handle('window-close', () => {
    const target = BrowserWindow.getFocusedWindow() ?? mainWindow;
    target?.close();
  });

  ipcMain.handle('window-is-maximized', () => {
    const target = BrowserWindow.getFocusedWindow() ?? mainWindow;
    return target?.isMaximized() ?? false;
  });
}
