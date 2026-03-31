import { app, BrowserWindow, dialog, ipcMain, Menu, type OpenDialogOptions } from 'electron';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn, type ChildProcess } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let mainWindow: BrowserWindow | null = null;
let backendProcess: ChildProcess | null = null;
let backendReady = false;

function getAppRoot(): string {
  return app.isPackaged ? process.resourcesPath : path.resolve(__dirname, '../../..');
}

function getRendererEntryUrl(): string {
  return pathToFileURL(path.join(__dirname, 'renderer', 'index.html')).toString();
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
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  const isDev = process.argv.includes('--dev');
  
  const startUrl = isDev
    ? 'http://localhost:5173'
    : getRendererEntryUrl();

  mainWindow.loadURL(startUrl);

  if (isDev) {
    mainWindow.webContents.openDevTools();
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
};

app.on('ready', async () => {
  startBackendServer();
  createWindow();
  createMenu();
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

ipcMain.handle('resolve-audio-path', async (_event, songId: string) => {
  if (!backendReady) {
    throw new Error('Search backend is not ready');
  }

  const response = await fetch(
    `http://localhost:3001/api/audio-path?songId=${encodeURIComponent(songId)}`
  );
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
  const isDev = process.argv.includes('--dev');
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

function createMenu(): void {
  const template: any[] = [
    {
      label: 'File',
      submenu: [
        {
          label: 'Exit',
          accelerator: 'CmdOrCtrl+Q',
          click: () => {
            app.quit();
          }
        }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { label: 'Undo', accelerator: 'CmdOrCtrl+Z', role: 'undo' },
        { label: 'Redo', accelerator: 'CmdOrCtrl+Y', role: 'redo' },
        { type: 'separator' },
        { label: 'Cut', accelerator: 'CmdOrCtrl+X', role: 'cut' },
        { label: 'Copy', accelerator: 'CmdOrCtrl+C', role: 'copy' },
        { label: 'Paste', accelerator: 'CmdOrCtrl+V', role: 'paste' }
      ]
    }
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}
