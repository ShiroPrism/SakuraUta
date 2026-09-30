import { app, BrowserWindow, dialog, ipcMain, type OpenDialogOptions } from 'electron';

import { onLibraryUpdated } from './services/libraryEvents.js';
import * as workspaceConfig from './services/workspaceConfig.js';
import * as searchRuntime from './services/searchRuntime.js';
import * as libraryIndexer from './services/libraryIndexer.js';
import { shutdownTts } from './services/ttsService.js';
import { startInProcessApiServer } from './server/apiServer.js';
import {
  createMainWindow,
  createMenu,
  getDevRendererUrl,
  getMainWindow,
  registerWindowControlHandlers
} from './windows/mainWindow.js';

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

// 退出闸门：回收本进程 spawn 的 VOICEVOX 引擎（detached + unref 起的，OS 不会随我们退出回收）。
// 用户自启的引擎 stopEngine 返回 false 且不动手，绝不误杀。实际停止逻辑在 services/ttsService.ts。
/**
 * 等待上限 2s：小于 stopEngine 自身的 10s 轮询上限，超时分支真实可达。
 * 引擎挂住时应用「关不掉」比留一个孤儿进程更糟，到点必须放行退出。
 */
const TTS_SHUTDOWN_BUDGET_MS = 2000;

/** 超时后仍然 resolve（不是 reject）：退出路径无论如何都要走到 app.quit()。 */
function withTimeout(promise: Promise<void>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    void promise.then(
      () => {
        clearTimeout(timer);
        resolve();
      },
      () => {
        clearTimeout(timer);
        resolve();
      }
    );
  });
}

let ttsShutdownDone = false;

app.on('before-quit', (event) => {
  if (ttsShutdownDone) {
    return;
  }
  // 一次性标志必须先于 preventDefault 置位，否则重入会死循环。
  ttsShutdownDone = true;
  event.preventDefault();
  void withTimeout(shutdownTts(), TTS_SHUTDOWN_BUDGET_MS).finally(() => {
    app.quit();
  });
});

app.on('activate', () => {
  if (getMainWindow() === null) {
    createMainWindow();
  }
});

// 曲库与 Anki 相关业务（search / word-stats / resolve-audio-path / library-revision / anki/cards）
// **全部走 HTTP**：renderer 的 `utils/apiClient.ts` 是唯一传输入口（ADR-0038 决策 3）。IPC 只保留
// 原生面（对话框 / 窗口控制）与事件推送（`library-index-updated`）—— 见下方 onLibraryUpdated。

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
