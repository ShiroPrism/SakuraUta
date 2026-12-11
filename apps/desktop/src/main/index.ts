import { app, BrowserWindow, dialog, ipcMain, type OpenDialogOptions } from 'electron';
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { FIRST_LAUNCH_PREVIEW_API_PORT, FIRST_LAUNCH_PREVIEW_RENDERER_PORT } from '@shared/firstLaunchPreview.js';
import { onLibraryUpdated } from './services/libraryEvents.js';
import * as workspaceConfig from './services/workspaceConfig.js';
import * as searchRuntime from './services/searchRuntime.js';
import * as libraryIndexer from './services/libraryIndexer.js';
import { disposeYoutubeSandbox } from './services/youtubeSandbox.js';
import { startInProcessApiServer } from './server/apiServer.js';
import {
  createMainWindow,
  createMenu,
  getMainWindow,
  getSystemUiLocale,
  registerWindowControlHandlers,
  safeSendToWindow
} from './windows/mainWindow.js';
import { attachAppRecoveryHooks, recoverMainWindowIfNeeded } from './windows/windowRecovery.js';
import { appendDiagnosticLog, getDiagnosticLogPath } from './windows/windowRecoveryPolicy.js';
import { mainMessages } from './i18n.js';

const FIRST_LAUNCH_PREVIEW_ORIGINS = new Set([`http://127.0.0.1:${FIRST_LAUNCH_PREVIEW_RENDERER_PORT}`]);
const firstLaunchPreviewMode = workspaceConfig.shouldForceFirstLaunchPreview(process.env, app.isPackaged);

function formatDiagnosticError(error: unknown): { message: string; stack?: string } {
  if (error instanceof Error) {
    return { message: error.message, ...(error.stack ? { stack: error.stack } : {}) };
  }
  return { message: String(error) };
}

function logMainDiagnostic(event: string, error: unknown): string {
  try {
    const userDataDir = app.getPath('userData');
    appendDiagnosticLog(userDataDir, event, formatDiagnosticError(error));
    return getDiagnosticLogPath(userDataDir);
  } catch {
    return '';
  }
}

function parseConfiguredApiPort(raw: string | undefined): number | undefined {
  const trimmed = raw?.trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) {
    return undefined;
  }
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535 ? parsed : undefined;
}

// 兜底捕获第三方流媒体/网络层逃逸出的异步错误，避免在 Windows 下触发原生 Electron Error 模态弹窗。
process.on('uncaughtException', (error) => {
  console.error('[main] uncaughtException:', error);
  logMainDiagnostic('uncaught-exception', error);
});
process.on('unhandledRejection', (reason) => {
  console.error('[main] unhandledRejection:', reason);
  logMainDiagnostic('unhandled-rejection', reason);
});

function ensureWritableWinPackagedDirs(installDir: string): void {
  const requiredDirs = [path.join(installDir, 'data'), path.join(installDir, 'user-data')];
  for (const dir of requiredDirs) {
    try {
      mkdirSync(dir, { recursive: true });
      const probe = path.join(dir, `.write-test-${process.pid}-${Date.now()}`);
      writeFileSync(probe, '');
      unlinkSync(probe);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      const dialogs = mainMessages(getSystemUiLocale()).dialogs;
      dialog.showErrorBox(dialogs.unwritableInstallDirTitle, dialogs.unwritableInstallDirBody(dir, detail));
      app.exit(1);
    }
  }
}

// Test-only isolation. Agent smoke tests must not collide with a developer
// instance's single-instance lock or write into the real userData directory.
// Production never sets this variable.
const testUserDataDir = process.env['OKASHI_TEST_USER_DATA_DIR']?.trim();
if (testUserDataDir) {
  const resolvedTestUserDataDir = path.resolve(testUserDataDir);
  app.setPath('userData', resolvedTestUserDataDir);
  if (!process.env['OKASHI_APP_ROOT']?.trim()) {
    // Test profiles are self-contained unless the caller pinned a workspace.
    process.env['OKASHI_APP_ROOT'] = path.join(resolvedTestUserDataDir, 'workspace');
  }
} else if (app.isPackaged && process.platform === 'win32') {
  const installDir = path.dirname(process.execPath);
  ensureWritableWinPackagedDirs(installDir);
  app.setPath('userData', path.join(installDir, 'user-data'));
  if (!process.env['OKASHI_APP_ROOT']?.trim()) {
    process.env['OKASHI_APP_ROOT'] = installDir;
  }
} else {
  // Product identity and profile are intentionally separate from the internal
  // okashi namespace. Development gets its own profile/lock, while non-Windows
  // installed builds use the standard SakuraUta directory.
  app.setPath('userData', path.join(app.getPath('appData'), app.isPackaged ? 'SakuraUta' : 'SakuraUta-dev'));
}

// 开发态启用 CDP 远程调试端口，供 Playwright MCP / chrome-devtools MCP 连接接管 Electron。
// 端口可由 OKASHI_DEBUG_PORT 覆盖（默认 9222）；OKASHI_DEBUG_ADDRESS 可指定监听地址
// （不设置时由 Chromium 默认回环监听）。仅 dev 环境（未打包）生效，避免生产暴露调试端口。
if (!app.isPackaged) {
  const debugPort = process.env['OKASHI_DEBUG_PORT'] ?? '9222';
  app.commandLine.appendSwitch('remote-debugging-port', debugPort);
  if (process.env['OKASHI_DEBUG_ADDRESS']) {
    app.commandLine.appendSwitch('remote-debugging-address', process.env['OKASHI_DEBUG_ADDRESS']);
  }
} else if (process.env['OKASHI_TEST_CDP_PORT']) {
  // Packaged builds have no debug endpoint unless a test explicitly asks for
  // one. Keep this opt-in so release builds never expose CDP by default.
  app.commandLine.appendSwitch('remote-debugging-port', process.env['OKASHI_TEST_CDP_PORT']);
}

// Packaged builds must not infer a repository root from cwd. Keep the writable
// workspace under userData and expose package-owned static assets separately.
// These env vars must be set before any worker/analyzer is created because
// worker_threads inherit process.env at spawn time.
if (app.isPackaged && !process.env['OKASHI_APP_ROOT']?.trim()) {
  process.env['OKASHI_APP_ROOT'] =
    process.platform === 'win32' ? path.dirname(process.execPath) : path.join(app.getPath('userData'), 'workspace');
}
if (app.isPackaged) {
  if (!process.env['OKASHI_ASSETS_DIR']) {
    process.env['OKASHI_ASSETS_DIR'] = path.join(process.resourcesPath, 'assets');
  }
  if (!process.env['OKASHI_BUNDLED_DICT_DIR']) {
    process.env['OKASHI_BUNDLED_DICT_DIR'] = path.join(process.resourcesPath, 'dicts');
  }
}

async function bootstrapBackend(): Promise<number> {
  // 必须早于任何启动期设置写入：否则自动写入 locale 会把全新工作区伪装成
  // “已有 settings.json”的升级用户，途中关闭后也无法继续首次启动设置路由。
  await workspaceConfig.initializeFirstLaunchState();
  await workspaceConfig.ensurePackagedWorkspace();
  await searchRuntime.initializeServices();
  const initialPaths = await workspaceConfig.getWorkspacePaths();
  const configuredApiPort = parseConfiguredApiPort(process.env['OKASHI_API_PORT']);
  const apiPort = await startInProcessApiServer(
    firstLaunchPreviewMode
      ? {
          port: FIRST_LAUNCH_PREVIEW_API_PORT,
          allowedOrigins: FIRST_LAUNCH_PREVIEW_ORIGINS,
          failOnPortInUse: true
        }
      : configuredApiPort !== undefined
        ? {
            port: configuredApiPort,
            failOnPortInUse: true
          }
        : app.isPackaged
          ? { port: 0 }
          : { port: 3001, fallbackToEphemeral: true }
  );

  // 目录监听异步启动，避免不可达或慢速目录阻塞主窗口创建。
  void libraryIndexer
    .startLibraryWatchers(
      initialPaths.audioDirs,
      initialPaths.lyricsDirs,
      initialPaths.videoDirs,
      initialPaths.subtitleDirs
    )
    .catch((error) => {
      const watcherError = `初始化目录监听失败：${error instanceof Error ? error.message : '未知错误'}`;
      libraryIndexer.setWatcherError(watcherError);
      console.error(watcherError);
    });

  libraryIndexer.scheduleStartupLibraryIndex();

  // 启动收敛（ADR-0042 决策 7 的 2026-10-05 修订注记）：补做上次会话被中断的收尾工作
  // （缺投影重投影 + enrich 补真 token；不跑 backfill）。fire-and-forget，无缺时空转。
  libraryIndexer.scheduleStartupConvergence();
  return apiPort;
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

// 退出闸门：一件事必须在进程退出前**跑完** —— 收掉在跑的索引族任务，让 worker 的
// 'exit' → 释放索引库写锁这一步真的执行到（只在 will-quit 的 shutdown() 里 `void`
// 掉它 = 锁文件留在原地，2026-10-03 实测到）。
// （TTS 没有进程归属：VOICEVOX 由用户自己启动，退出时不需要回收。）
/**
 * 等待上限 2s：索引锁那一侧即使没释放成功，后一个进程也会按「持有者 pid 已不存在」
 * 立即接管，不会永久挡路；卡住时到点必须放行退出。
 */
const SHUTDOWN_GATE_BUDGET_MS = 2000;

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

let shutdownGateDone = false;

/**
 * 层 1：Electron 单实例锁（ADR-0038 决策 1 的 2026-10-03 修订注记；Trellis `10-02-desktop-single-instance`）。
 *
 * 挡的是「同一份 userData 再开一个壳」。2026-10-02 深夜到 10-03 凌晨的实测事故正是这个形态：
 * 一个以为已退出、实际还活着的主进程（PID 29568）与后起的实例（PID 33128）**并发跑索引族**，
 * `song_lyrics` 从 103,072 行被写成 206,144 行。所以拿不到锁的一方必须**一个副作用都不做**
 * —— 不起 3001 的 API 服务、不启目录监听、不碰索引库、不进 `before-quit` 的索引任务收口 ——
 * 于是 loser 分支里**一个 handler 都不注册**，而不是"注册了再 early-return"：
 * 事故本身就是「该退的没退干净、该起的还起着」。
 *
 * 与层 3 的分工（不是冗余）：这里管"同一个壳开两次"，`@okashi/indexer` 的索引库写锁管
 * "不同的壳共享同一个 `.sqlite`"（桌面端 vs CLI，以及显式指向同一库的其他进程）。
 * 只留这里 ⇒ CLI 无保护。
 *
 * dev 与打包态使用不同 userData（`SakuraUta-dev` / `SakuraUta`），因此各有独立的
 * 单实例锁与业务工作区；桌面包与 CLI 若指向同一个索引库，仍由层 3 的写锁兜底。
 *
 * ⚠️ **不给 dev 留 `--force` / `--multiple` 逃生门**：本仓纪律是不为开发辅助环境保留第二条
 * 实现路径（根 AGENTS §核心边界）；需要"再看一个实例"时复用已有实例。
 */
const ownsSingleInstanceLock = app.requestSingleInstanceLock();

if (!ownsSingleInstanceLock) {
  // `app.quit()` 在未 ready 时即可用；`before-quit` 在本分支**未注册** ⇒ loser 不会触发那条
  // 2s 索引任务收口闸门，也没有任何引擎进程归属要处理（VOICEVOX 由用户自己启动）。
  // ⚠️ userData 路径只是诊断信息：取值失败**绝不能**把拒绝变成异常出口 —— 那样这一行原因
  // 和 `app.quit()` 都跑不到，loser 就退回本次事故那个「半死但活着」的形态。
  let userDataPath = '（取值失败）';
  try {
    userDataPath = app.getPath('userData');
  } catch {
    // 保留占位值继续走拒绝路径
  }
  console.error(
    `SakuraUta 已有实例在运行（userData: ${userDataPath}）：` +
      '第二个实例不启动 API 服务、不监听目录、不打开索引库，直接退出。' +
      '如需新的界面，请回到已在运行的实例（窗口会自动聚焦）。'
  );
  app.quit();
} else {
  registerMainProcess();
}

/** 只有拿到单实例锁的一方才注册任何 app / ipcMain 钩子（上面那段注释里的空集要求）。 */
function registerMainProcess(): void {
  let activeApiPort: number | undefined;
  let backendReady = false;
  let pendingSecondInstanceFocus = false;

  const cleanupBeforeExit = async (): Promise<void> => {
    libraryIndexer.stopLibraryWatchers();
    disposeYoutubeSandbox();
    await withTimeout(
      Promise.allSettled([
        libraryIndexer.cancelIndexTasks(),
        searchRuntime.getAnalyzer()?.terminate() ?? Promise.resolve()
      ]).then(() => undefined),
      SHUTDOWN_GATE_BUDGET_MS
    );
  };

  void app.whenReady().then(async () => {
    let initialLocale: Parameters<typeof createMenu>[0] = getSystemUiLocale();
    let initialRoute: string | undefined;
    try {
      activeApiPort = await bootstrapBackend();
      initialLocale = await workspaceConfig.initOrReadUiLocale();
      if (await workspaceConfig.shouldOpenSettingsOnFirstLaunch()) {
        initialRoute = '/settings';
      }
    } catch (error) {
      console.error('Backend bootstrap failed:', error);
      const logPath = logMainDiagnostic('backend-bootstrap-failed', error);
      if (firstLaunchPreviewMode || app.isPackaged) {
        if (app.isPackaged && !firstLaunchPreviewMode) {
          const dialogs = mainMessages(getSystemUiLocale()).dialogs;
          const detail = error instanceof Error ? error.message : String(error);
          dialog.showErrorBox(dialogs.backendBootstrapFailedTitle, dialogs.backendBootstrapFailedBody(detail, logPath));
        } else {
          console.error('首次启动预览后端未就绪，拒绝创建可能连到错误后端的窗口。');
        }
        await cleanupBeforeExit();
        app.exit(1);
        return;
      }
    }
    const windowOptions = {
      getLocale: () => workspaceConfig.getCachedUiLocale(),
      isQuitting: () => shutdownGateDone,
      ...(initialRoute ? { initialRoute } : {}),
      ...(activeApiPort ? { apiPort: activeApiPort } : {})
    };
    try {
      attachAppRecoveryHooks({
        getMainWindow,
        getUserDataPath: () => app.getPath('userData'),
        isQuitting: () => shutdownGateDone
      });
      const win = createMainWindow(windowOptions);
      backendReady = true;
      if (pendingSecondInstanceFocus) {
        pendingSecondInstanceFocus = false;
        if (!win.isDestroyed()) {
          if (win.isMinimized()) {
            win.restore();
          }
          if (!win.isVisible()) {
            win.show();
          }
          win.focus();
        }
      }
      if (initialRoute) {
        // The marker is idempotent bookkeeping for the next launch. Opening the
        // settings window must not wait for it, and write failures are logged by
        // completeFirstLaunch without rolling back this first-launch route.
        void workspaceConfig.completeFirstLaunch();
      }
      createMenu(initialLocale);
      registerWindowControlHandlers();

      // 曲库变更 → renderer 自动刷新歌曲列表（ADR-0016 查询路径配套），
      // 并带上曲库版本号让 renderer 作废派生缓存（ADR-0018）。
      onLibraryUpdated((payload) => {
        safeSendToWindow(getMainWindow(), 'library-index-updated', payload);
      });
    } catch (error) {
      console.error('Main window setup failed:', error);
      const logPath = logMainDiagnostic('main-window-create-failed', error);
      if (firstLaunchPreviewMode || app.isPackaged) {
        if (app.isPackaged && !firstLaunchPreviewMode) {
          const dialogs = mainMessages(getSystemUiLocale()).dialogs;
          const detail = error instanceof Error ? error.message : String(error);
          dialog.showErrorBox(dialogs.backendBootstrapFailedTitle, dialogs.backendBootstrapFailedBody(detail, logPath));
        }
        await cleanupBeforeExit();
        app.exit(1);
      }
    }
  });

  // 第二实例启动：不做任何事，只把已有窗口叫到前台（R1：第一实例的 3001/9222 服务不得中断）。
  app.on('second-instance', () => {
    if (shutdownGateDone) {
      return;
    }
    const existing = getMainWindow();
    if (existing && !existing.isDestroyed()) {
      if (existing.isMinimized()) {
        existing.restore();
      }
      if (!existing.isVisible()) {
        existing.show();
      }
      existing.focus();
      recoverMainWindowIfNeeded(existing, 'second-instance');
      return;
    }
    if (!backendReady) {
      pendingSecondInstanceFocus = true;
      return;
    }
    const recreated = createMainWindow({
      getLocale: () => workspaceConfig.getCachedUiLocale(),
      isQuitting: () => shutdownGateDone,
      ...(activeApiPort ? { apiPort: activeApiPort } : {})
    });
    if (!recreated.isDestroyed()) {
      if (!recreated.isVisible()) {
        recreated.show();
      }
      recreated.focus();
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('before-quit', (event) => {
    if (shutdownGateDone) {
      return;
    }
    // 一次性标志必须先于 preventDefault 置位，否则重入会死循环。
    shutdownGateDone = true;
    event.preventDefault();
    // 收口必须**等**：索引族任务的收口 —— worker 终止 → 'exit' → 释放索引库写锁。
    //    ⚠️ 这一件原先只在 `will-quit` 的 `shutdown()` 里 `void` 掉，没人等它 ⇒
    //    进程在 terminate 落地前就退了出去，锁文件留在原地（实测：干净退出后锁仍在）。
    //    放进这个已经 preventDefault 的闸门里才有机会跑完；卡住时到点放行退出。
    disposeYoutubeSandbox();
    void withTimeout(
      libraryIndexer.cancelIndexTasks().then(() => undefined),
      SHUTDOWN_GATE_BUDGET_MS
    ).finally(() => {
      app.quit();
    });
  });

  app.on('activate', () => {
    if (getMainWindow() === null) {
      createMainWindow({
        getLocale: () => workspaceConfig.getCachedUiLocale(),
        isQuitting: () => shutdownGateDone,
        ...(activeApiPort ? { apiPort: activeApiPort } : {})
      });
    }
  });

  // 曲库与 Anki 相关业务（search / word-stats / resolve-audio-path / library-revision / anki/cards）
  // **全部走 HTTP**：renderer 的 `utils/apiClient.ts` 是唯一传输入口（ADR-0038 决策 3）。IPC 只保留
  // 原生面（对话框 / 窗口控制）与事件推送（`library-index-updated`）—— 见上方 onLibraryUpdated。

  ipcMain.handle('pick-library-directory', () => {
    const dialogs = mainMessages(workspaceConfig.getCachedUiLocale()).dialogs;
    return pickPath({
      title: dialogs.pickLibraryDirectoryTitle,
      properties: ['openDirectory']
    });
  });

  ipcMain.handle('pick-yomitan-zip-file', () => {
    const dialogs = mainMessages(workspaceConfig.getCachedUiLocale()).dialogs;
    return pickPath({
      title: dialogs.pickYomitanZipTitle,
      properties: ['openFile'],
      filters: [
        { name: dialogs.yomitanZipFilterName, extensions: ['zip'] },
        { name: dialogs.allFilesFilterName, extensions: ['*'] }
      ]
    });
  });
}
