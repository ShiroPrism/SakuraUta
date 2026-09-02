import { BrowserWindow, ipcMain, Menu } from 'electron';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let mainWindow: BrowserWindow | null = null;

export function getMainWindow(): BrowserWindow | null {
  return mainWindow;
}

export function getRendererEntryUrl(): string {
  return pathToFileURL(path.join(__dirname, '..', 'renderer', 'index.html')).toString();
}

/**
 * electron-vite dev 会注入 ELECTRON_RENDERER_URL（指向 renderer dev server）。
 * 打包/preview 环境下该变量不存在，走本地 index.html。
 */
export function getDevRendererUrl(): string | undefined {
  return process.env['ELECTRON_RENDERER_URL'];
}

export function createMainWindow(): BrowserWindow {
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

  return mainWindow;
}

export function createMenu(): void {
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

export function registerWindowControlHandlers(): void {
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
