import { BrowserWindow, ipcMain, Menu, shell } from 'electron';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let mainWindow: BrowserWindow | null = null;

/**
 * 主题底色白名单：亮 `#fafafa` / 暗 `#111113`，与渲染层 `App.vue` 主题块的 `--ok-base`
 * 是**同一份事实**（同步点见 `renderer/composables/useAppearance.ts`）。
 *
 * 为什么需要它：窗口是 `frame: false`，尺寸过渡期露出的区域由窗口自身的 `backgroundColor` 填充
 * ——不设就回落到 Electron 默认底色（白），暗色主题下会闪白（R2）。而主题是渲染层持有的持久化
 * 偏好，主进程不知道，所以由渲染层在主题变化时经 `window-set-background-color` 送过来。
 */
export const WINDOW_BACKGROUND_COLORS = ['#fafafa', '#111113'] as const;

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
    // 首帧底色：与 `useAppearance` 的默认 `themeMode = 'dark'` 一致，保证「启动 → 主题同步」
    // 之间那一小段不闪白（渲染层挂载后会按实际主题覆写，见 `window-set-background-color`）。
    backgroundColor: '#111113',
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

  // 外部链接交给系统默认浏览器。渲染层的 `target="_blank"` 若无人接管，
  // Electron 会在应用内再开一个没有地址栏的 BrowserWindow——看起来像“应用开了个新窗”。
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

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

  // 全屏状态同样双通道回传：按钮点击走 invoke 的返回值，OS 侧发起的切换
  // （F11 / macOS 绿灯 / 系统手势）只能靠这两个事件，否则按钮图标会与实际状态脱节。
  mainWindow.on('enter-full-screen', () => {
    mainWindow?.webContents.send('window-fullscreen-state', true);
  });

  mainWindow.on('leave-full-screen', () => {
    mainWindow?.webContents.send('window-fullscreen-state', false);
  });

  return mainWindow;
}

export function createMenu(): void {
  // Use a minimal hidden menu on macOS to keep Cmd+Q and edit roles working.
  // On Windows/Linux the menu bar is hidden entirely.
  if (process.platform === 'darwin') {
    const template: Electron.MenuItemConstructorOptions[] = [
      {
        label: 'SakuraUta',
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

  /**
   * 全屏切换。返回的是**意图值**而不是切换后的 `isFullScreen()`：Windows 上
   * `setFullScreen` 是异步生效的，立刻回读会拿到旧值，按钮图标就会先画错再被
   * `window-fullscreen-state` 事件纠回来（一次可见的抖动）。真实终态以事件为准。
   */
  ipcMain.handle('window-toggle-fullscreen', () => {
    const target = BrowserWindow.getFocusedWindow() ?? mainWindow;
    if (!target) return false;
    const next = !target.isFullScreen();
    target.setFullScreen(next);
    return next;
  });

  ipcMain.handle('window-is-fullscreen', () => {
    const target = BrowserWindow.getFocusedWindow() ?? mainWindow;
    return target?.isFullScreen() ?? false;
  });

  ipcMain.handle('window-exit-fullscreen', () => {
    const target = BrowserWindow.getFocusedWindow() ?? mainWindow;
    if (target?.isFullScreen()) {
      target.setFullScreen(false);
    }
  });

  /**
   * 窗口底色：**只服务** `frame: false` 窗口在尺寸过渡期露出的那块区域（R2）。
   *
   * - **入参白名单**：只接受 `WINDOW_BACKGROUND_COLORS`，其余忽略并保持原值 —— 不让任意字符串
   *   到达 `setBackgroundColor`（Electron 对非法颜色串会抛）。
   * - 返回 `win.getBackgroundColor()`（**主进程回读的实际生效值**），而**不是**入参值：
   *   探针据此比对「渲染层认为的底色」与「主进程真值」两侧一致，无需另开读接口。
   * - 底色初值在 `createMainWindow` 里给（`#111113`，与默认暗色主题一致）；本 handler 只做后续同步。
   */
  ipcMain.handle('window-set-background-color', (_event, color: unknown) => {
    const target = BrowserWindow.getFocusedWindow() ?? mainWindow;
    if (
      target &&
      typeof color === 'string' &&
      WINDOW_BACKGROUND_COLORS.includes(color as (typeof WINDOW_BACKGROUND_COLORS)[number])
    ) {
      target.setBackgroundColor(color);
    }
    return target?.getBackgroundColor() ?? '';
  });
}
