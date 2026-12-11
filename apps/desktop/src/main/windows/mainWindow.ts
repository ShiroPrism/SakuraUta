import { app, BrowserWindow, ipcMain, Menu, nativeTheme, shell } from 'electron';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { normalizeOsLocaleToUiLocale, type UiLocale } from '@shared/types/locale.js';
import { mainMessages } from '../i18n.js';
import { disposeYoutubeSandbox } from '../services/youtubeSandbox.js';
import { appendApiPortQuery, appendInitialRouteHash } from './initialRoute.js';
import { attachMainWindowRecovery } from './windowRecovery.js';

const moduleDir = path.dirname(fileURLToPath(import.meta.url));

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

export function safeSendToWindow(win: BrowserWindow | null | undefined, channel: string, ...args: unknown[]): boolean {
  if (!win || win.isDestroyed() || win.webContents.isDestroyed() || win.webContents.isCrashed()) {
    return false;
  }
  win.webContents.send(channel, ...args);
  return true;
}

export interface CreateMainWindowOptions {
  getLocale?: () => UiLocale;
  isQuitting?: () => boolean;
  initialRoute?: string;
  apiPort?: number;
}

export function getRendererEntryUrl(): string {
  return pathToFileURL(path.join(moduleDir, '..', 'renderer', 'index.html')).toString();
}

export function getSystemUiLocale(): UiLocale {
  try {
    return normalizeOsLocaleToUiLocale(app.getLocale());
  } catch {
    return normalizeOsLocaleToUiLocale(undefined);
  }
}

/**
 * electron-vite dev 会注入 ELECTRON_RENDERER_URL（指向 renderer dev server）。
 * 打包/preview 环境下该变量不存在，走本地 index.html。
 */
export function getDevRendererUrl(): string | undefined {
  return process.env['ELECTRON_RENDERER_URL'];
}

export function resolveWindowIconPath(dark: boolean): string | undefined {
  const fileName =
    process.platform === 'win32' ? (dark ? 'icon-dark.ico' : 'icon.ico') : dark ? 'icon-dark.png' : 'icon.png';
  const baseDir = app.isPackaged
    ? path.join(process.resourcesPath, 'icons')
    : path.join(moduleDir, '..', '..', 'build');
  const candidate = path.join(baseDir, fileName);
  return existsSync(candidate) ? candidate : undefined;
}

export function createMainWindow(options: CreateMainWindowOptions = {}): BrowserWindow {
  const devRendererUrl = getDevRendererUrl();
  const isDev = Boolean(devRendererUrl);
  const initialIconPath = resolveWindowIconPath(nativeTheme.shouldUseDarkColors);

  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 700,
    frame: false,
    titleBarStyle: 'hidden',
    ...(initialIconPath ? { icon: initialIconPath } : {}),
    // 首帧底色：与 `useAppearance` 的默认亮色主题一致，避免启动时先闪暗色。
    backgroundColor: '#fafafa',
    webPreferences: {
      preload: path.join(moduleDir, '..', 'preload', 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true
    }
  });
  mainWindow = win;

  const baseUrl = appendApiPortQuery(devRendererUrl ?? getRendererEntryUrl(), options.apiPort);
  const startUrl = appendInitialRouteHash(baseUrl, options.initialRoute);

  void win.loadURL(startUrl).catch(() => undefined);

  // 外部链接交给系统默认浏览器。渲染层的 `target="_blank"` 若无人接管，
  // Electron 会在应用内再开一个没有地址栏的 BrowserWindow——看起来像“应用开了个新窗”。
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  applyWebDefaultsPolicy(win, startUrl);
  attachMainWindowRecovery(win, {
    // Recovery is a reload of the normal renderer entry, not a replay of the
    // first-launch decision. Hash restoration then reopens the user's latest
    // route instead of pinning the process to Settings.
    getStartUrl: () => baseUrl,
    getLocale: options.getLocale ?? getSystemUiLocale,
    getUserDataPath: () => app.getPath('userData'),
    isQuitting: options.isQuitting ?? (() => false)
  });

  if (isDev) {
    win.webContents.openDevTools();
  }

  if (process.platform === 'darwin' && initialIconPath) {
    app.dock?.setIcon(initialIconPath);
  }

  const onNativeThemeUpdated = (): void => {
    const nextIconPath = resolveWindowIconPath(nativeTheme.shouldUseDarkColors);
    if (!nextIconPath) {
      return;
    }
    if (process.platform === 'darwin') {
      app.dock?.setIcon(nextIconPath);
      return;
    }
    if (!win.isDestroyed()) {
      win.setIcon(nextIconPath);
    }
  };
  nativeTheme.on('updated', onNativeThemeUpdated);

  win.on('closed', () => {
    nativeTheme.off('updated', onNativeThemeUpdated);
    // 确保主窗关闭时同步销毁隐藏的 YouTube 沙箱窗口，防止其阻塞 window-all-closed 导致进程残留。
    disposeYoutubeSandbox();
    mainWindow = null;
  });

  win.on('maximize', () => {
    safeSendToWindow(win, 'window-maximized-state', true);
  });

  win.on('unmaximize', () => {
    safeSendToWindow(win, 'window-maximized-state', false);
  });

  // 全屏状态同样双通道回传：按钮点击走 invoke 的返回值，其它来源（F11 —— 由本文件的
  // `applyWebDefaultsPolicy` 显式绑定、macOS 绿灯、系统手势）只能靠这两个事件，
  // 否则按钮图标会与实际状态脱节。
  win.on('enter-full-screen', () => {
    safeSendToWindow(win, 'window-fullscreen-state', true);
  });

  win.on('leave-full-screen', () => {
    safeSendToWindow(win, 'window-fullscreen-state', false);
  });

  return win;
}

/**
 * 网页遗留行为治理（0.68.1）。Ctrl+A 归渲染层（`useWebDefaultsGuard`：只有那里能同步读到焦点），
 * 这里管窗口级的三条：
 *
 * - **缩放**：Ctrl+滚轮会触发 `zoom-changed`，只能在主进程拒。Electron 42 的默认视觉缩放上限是
 *   1:1，实测不会再改变比例；这里仍显式拒绝 + 每次加载归位 1.0 —— 防止将来放宽视觉缩放、
 *   恢复菜单 zoom role，或 Chromium 按 origin 持久化的历史缩放跟着回来。
 * - **F11**：Electron 没有内建 F11（菜单为 null 后原 `togglefullscreen` role 也一起消失），
 *   显式绑定，并与标题栏按钮共用同一个切换函数。
 * - **导航**：拖放/链接跳转会把整个窗口带走并丢掉当前状态。放行与当前页面同一
 *   protocol + host + pathname 的目标（dev HMR 刷新 / reload 走这条），其余一律拦下。
 */
function applyWebDefaultsPolicy(win: BrowserWindow, startUrl: string): void {
  const contents = win.webContents;

  void contents.setVisualZoomLevelLimits(1, 1);
  contents.on('zoom-changed', (event) => {
    event.preventDefault();
  });
  contents.on('did-finish-load', () => {
    contents.setZoomFactor(1);
  });
  contents.setZoomFactor(1);

  contents.on('before-input-event', (event, input) => {
    // F11 没有字符产出，Chromium 可能报 `rawKeyDown`；两个 type 都要接。
    if (input.type !== 'keyDown' && input.type !== 'rawKeyDown') {
      return;
    }
    if (input.key !== 'F11' || input.isAutoRepeat) {
      return;
    }
    event.preventDefault();
    toggleWindowFullscreen(win);
  });

  contents.on('will-navigate', (event, url) => {
    if (!isSameAppDocument(url, contents.getURL()) && !isSameAppDocument(url, startUrl)) {
      event.preventDefault();
    }
  });
}

function isSameAppDocument(targetUrl: string, currentUrl: string): boolean {
  try {
    const target = new URL(targetUrl);
    const current = new URL(currentUrl);
    return target.protocol === current.protocol && target.host === current.host && target.pathname === current.pathname;
  } catch {
    return false;
  }
}

function toggleWindowFullscreen(target: BrowserWindow): boolean {
  const next = !target.isFullScreen();
  target.setFullScreen(next);
  return next;
}

export function createMenu(locale: UiLocale = getSystemUiLocale()): void {
  // Use a minimal hidden menu on macOS to keep Cmd+Q and edit roles working.
  // On Windows/Linux the menu bar is hidden entirely.
  if (process.platform === 'darwin') {
    const labels = mainMessages(locale).menu;
    const template: Electron.MenuItemConstructorOptions[] = [
      {
        label: 'SakuraUta',
        submenu: [{ label: labels.quit, accelerator: 'CmdOrCtrl+Q', role: 'quit' }]
      },
      {
        label: labels.edit,
        submenu: [
          { label: labels.undo, accelerator: 'CmdOrCtrl+Z', role: 'undo' },
          { label: labels.redo, accelerator: 'CmdOrCtrl+Y', role: 'redo' },
          { type: 'separator' },
          { label: labels.cut, accelerator: 'CmdOrCtrl+X', role: 'cut' },
          { label: labels.copy, accelerator: 'CmdOrCtrl+C', role: 'copy' },
          { label: labels.paste, accelerator: 'CmdOrCtrl+V', role: 'paste' }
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
  /**
   * 原生面：歌词来源的“在文件管理器中显示”。只接受绝对路径；渲染层不直接触碰
   * `shell`，与窗口控制同属桌面壳能力。
   */
  ipcMain.handle('reveal-file-in-folder', (_event, filePath: unknown) => {
    if (typeof filePath !== 'string' || !filePath.trim() || !path.isAbsolute(filePath)) {
      return;
    }
    shell.showItemInFolder(filePath);
  });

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
    return toggleWindowFullscreen(target);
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
   * - 底色初值在 `createMainWindow` 里给（`#fafafa`，与默认亮色主题一致）；本 handler 只做后续同步。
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
