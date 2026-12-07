import { app, BrowserWindow, dialog, powerMonitor } from 'electron';
import type { UiLocale } from '@shared/types/locale.js';
import { mainMessages } from '../i18n.js';
import {
  appendDiagnosticLog,
  buildDomHealthProbeScript,
  decideCrashRecovery,
  decideHealthCheckAction,
  decideLoadFailureRecovery,
  DEFAULT_CRASH_RELOAD_DELAY_MS,
  DEFAULT_HEALTH_PROBE_TIMEOUT_MS,
  DEFAULT_LOAD_FAIL_RELOAD_DELAY_MS,
  DEFAULT_RESUME_CHECK_DELAY_MS,
  DEFAULT_STABLE_RESET_MS,
  DEFAULT_UNRESPONSIVE_GRACE_MS,
  RecoveryBudget
} from './windowRecoveryPolicy.js';

export interface MainWindowRecoveryOptions {
  getStartUrl: () => string;
  getLocale: () => UiLocale;
  getUserDataPath: () => string;
  isQuitting: () => boolean;
}

export interface AppRecoveryHooksOptions {
  getMainWindow: () => BrowserWindow | null;
  getUserDataPath: () => string;
  isQuitting: () => boolean;
}

interface WindowRecoveryController {
  recoverIfCrashed: (trigger: string) => boolean;
  inspectHealth: (trigger: string) => Promise<void>;
  handleGpuReset: () => void;
}

interface DomHealthProbeResult {
  readyState?: string;
  hasBody?: boolean;
  appHasChildren?: boolean;
}

const controllers = new WeakMap<BrowserWindow, WindowRecoveryController>();

let appHooksAttached = false;
let hadGpuResetSinceActive = false;
let resumeInspectTimer: NodeJS.Timeout | null = null;

function readMemorySnapshotMB(): { rssMB: number; heapUsedMB: number } {
  const usage = process.memoryUsage();
  return {
    rssMB: Math.round(usage.rss / (1024 * 1024)),
    heapUsedMB: Math.round(usage.heapUsed / (1024 * 1024))
  };
}

function safeUserDataPath(getter: () => string): string {
  try {
    return getter();
  } catch {
    return '';
  }
}

async function runDomHealthProbe(win: BrowserWindow): Promise<{ probeOk: boolean; appHasChildren: boolean }> {
  if (win.isDestroyed() || win.webContents.isDestroyed() || win.webContents.isCrashed()) {
    return { probeOk: false, appHasChildren: false };
  }

  let timer: NodeJS.Timeout | null = null;
  try {
    const probePromise = win.webContents.executeJavaScript(buildDomHealthProbeScript(), false) as Promise<unknown>;
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('dom-health-probe-timeout')), DEFAULT_HEALTH_PROBE_TIMEOUT_MS);
    });
    const raw = (await Promise.race([probePromise, timeoutPromise])) as DomHealthProbeResult | null | undefined;
    if (!raw || typeof raw !== 'object' || !raw.hasBody) {
      return { probeOk: false, appHasChildren: false };
    }
    return {
      probeOk: true,
      appHasChildren: Boolean(raw.appHasChildren)
    };
  } catch {
    return { probeOk: false, appHasChildren: false };
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

export function attachMainWindowRecovery(win: BrowserWindow, options: MainWindowRecoveryOptions): void {
  const budget = new RecoveryBudget();
  let hasMountedOnce = false;
  let promptOpen = false;
  let stableResetTimer: NodeJS.Timeout | null = null;
  let pendingReloadTimer: NodeJS.Timeout | null = null;
  let unresponsiveTimer: NodeJS.Timeout | null = null;

  const log = (event: string, fields?: Record<string, unknown>) => {
    const userDataPath = safeUserDataPath(options.getUserDataPath);
    appendDiagnosticLog(userDataPath, event, fields);
  };

  const clearTimer = (timer: NodeJS.Timeout | null): null => {
    if (timer) clearTimeout(timer);
    return null;
  };

  const clearAllTimers = () => {
    stableResetTimer = clearTimer(stableResetTimer);
    pendingReloadTimer = clearTimer(pendingReloadTimer);
    unresponsiveTimer = clearTimer(unresponsiveTimer);
  };

  const reloadEntry = (trigger: string) => {
    pendingReloadTimer = clearTimer(pendingReloadTimer);
    if (win.isDestroyed() || options.isQuitting()) {
      return;
    }
    const startUrl = options.getStartUrl();
    log('window-reload', { trigger, startUrl });
    void win.loadURL(startUrl).catch((error: unknown) => {
      log('window-reload-error', {
        trigger,
        message: error instanceof Error ? error.message : String(error)
      });
    });
  };

  const scheduleReload = (delayMs: number, trigger: string) => {
    if (win.isDestroyed() || options.isQuitting() || pendingReloadTimer) {
      return;
    }
    pendingReloadTimer = setTimeout(() => {
      pendingReloadTimer = null;
      reloadEntry(trigger);
    }, delayMs);
  };

  const showCrashPrompt = async (trigger: string) => {
    if (win.isDestroyed() || options.isQuitting() || promptOpen) {
      return;
    }
    promptOpen = true;
    try {
      const dialogs = mainMessages(options.getLocale()).dialogs;
      const result = await dialog.showMessageBox(win, {
        type: 'error',
        title: dialogs.rendererCrashTitle,
        message: dialogs.rendererCrashMessage,
        detail: dialogs.rendererCrashDetail,
        buttons: [dialogs.recoveryReloadButton, dialogs.recoveryQuitButton],
        defaultId: 0,
        noLink: true
      });
      if (win.isDestroyed() || options.isQuitting()) {
        return;
      }
      if (result.response === 0) {
        budget.reset();
        reloadEntry(`${trigger}-prompt-reload`);
      } else if (result.response === 1) {
        log('user-quit-from-crash-dialog', { trigger });
        app.quit();
      }
    } finally {
      promptOpen = false;
    }
  };

  const showUnresponsivePrompt = async () => {
    if (win.isDestroyed() || options.isQuitting() || promptOpen) {
      return;
    }
    promptOpen = true;
    try {
      const dialogs = mainMessages(options.getLocale()).dialogs;
      const result = await dialog.showMessageBox(win, {
        type: 'warning',
        title: dialogs.windowUnresponsiveTitle,
        message: dialogs.windowUnresponsiveMessage,
        buttons: [dialogs.recoveryWaitButton, dialogs.recoveryReloadButton, dialogs.recoveryQuitButton],
        defaultId: 0,
        cancelId: 0,
        noLink: true
      });
      if (win.isDestroyed() || options.isQuitting()) {
        return;
      }
      if (result.response === 1) {
        budget.reset();
        reloadEntry('unresponsive-prompt-reload');
      } else if (result.response === 2) {
        log('user-quit-from-unresponsive-dialog');
        app.quit();
      }
    } finally {
      promptOpen = false;
    }
  };

  const triggerCrashRecovery = (reason: string, exitCode: number, trigger: string) => {
    const decision = decideCrashRecovery({
      reason,
      isQuitting: options.isQuitting(),
      budget
    });
    log(trigger, {
      reason,
      exitCode,
      action: decision.action,
      attemptCount: decision.attemptCount,
      ...readMemorySnapshotMB()
    });
    if (decision.action === 'reload') {
      scheduleReload(DEFAULT_CRASH_RELOAD_DELAY_MS, trigger);
    } else if (decision.action === 'prompt') {
      void showCrashPrompt(trigger);
    }
  };

  const contents = win.webContents;

  contents.on('did-finish-load', () => {
    hasMountedOnce = true;
    hadGpuResetSinceActive = false;
    stableResetTimer = clearTimer(stableResetTimer);
    stableResetTimer = setTimeout(() => {
      stableResetTimer = null;
      budget.reset();
    }, DEFAULT_STABLE_RESET_MS);
  });

  contents.on('render-process-gone', (_event, details) => {
    stableResetTimer = clearTimer(stableResetTimer);
    unresponsiveTimer = clearTimer(unresponsiveTimer);
    triggerCrashRecovery(details.reason, details.exitCode, 'render-process-gone');
  });

  contents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    const decision = decideLoadFailureRecovery({
      isMainFrame,
      errorCode,
      isQuitting: options.isQuitting(),
      budget
    });
    if (decision.action === 'ignore') {
      return;
    }
    log('did-fail-load', {
      errorCode,
      errorDescription,
      validatedURL,
      isMainFrame,
      action: decision.action,
      attemptCount: decision.attemptCount
    });
    if (decision.action === 'reload') {
      scheduleReload(DEFAULT_LOAD_FAIL_RELOAD_DELAY_MS, 'did-fail-load');
    } else if (decision.action === 'prompt') {
      void showCrashPrompt('did-fail-load');
    }
  });

  win.on('unresponsive', () => {
    log('window-unresponsive', readMemorySnapshotMB());
    if (unresponsiveTimer || options.isQuitting()) {
      return;
    }
    unresponsiveTimer = setTimeout(() => {
      unresponsiveTimer = null;
      if (!win.isDestroyed() && !options.isQuitting()) {
        void showUnresponsivePrompt();
      }
    }, DEFAULT_UNRESPONSIVE_GRACE_MS);
  });

  win.on('responsive', () => {
    unresponsiveTimer = clearTimer(unresponsiveTimer);
    log('window-responsive');
  });

  const handleActivateCheck = (trigger: string) => {
    if (win.isDestroyed() || options.isQuitting()) {
      return;
    }
    if (contents.isCrashed()) {
      triggerCrashRecovery('crashed-on-activate', -1, trigger);
      return;
    }
    if (hadGpuResetSinceActive && !contents.isDestroyed()) {
      hadGpuResetSinceActive = false;
      contents.invalidate();
      log(`${trigger}-gpu-invalidate`);
    }
  };

  win.on('restore', () => handleActivateCheck('window-restore'));
  win.on('focus', () => handleActivateCheck('window-focus'));

  // 无边框且隐藏默认菜单时，保留主进程级强刷快捷键（Ctrl+Shift+R / Cmd+Shift+R）作为最后逃生通道。
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' && input.type !== 'rawKeyDown') {
      return;
    }
    if (input.isAutoRepeat) {
      return;
    }
    const primaryModifier = process.platform === 'darwin' ? input.meta : input.control;
    if (!primaryModifier || !input.shift || input.alt) {
      return;
    }
    if (input.key.toLowerCase() !== 'r') {
      return;
    }
    event.preventDefault();
    budget.reset();
    reloadEntry('manual-shortcut');
  });

  win.on('closed', () => {
    clearAllTimers();
    controllers.delete(win);
  });

  controllers.set(win, {
    recoverIfCrashed(trigger: string): boolean {
      if (win.isDestroyed() || options.isQuitting() || contents.isDestroyed()) {
        return false;
      }
      if (!contents.isCrashed()) {
        return false;
      }
      triggerCrashRecovery('crashed-state-detected', -1, trigger);
      return true;
    },
    async inspectHealth(trigger: string): Promise<void> {
      if (win.isDestroyed() || options.isQuitting() || contents.isDestroyed()) {
        return;
      }
      const isCrashed = contents.isCrashed();
      const probe = isCrashed ? { probeOk: false, appHasChildren: false } : await runDomHealthProbe(win);

      if (win.isDestroyed() || options.isQuitting() || contents.isDestroyed()) {
        return;
      }

      const decision = decideHealthCheckAction({
        isQuitting: options.isQuitting(),
        isCrashed,
        hadGpuReset: hadGpuResetSinceActive,
        hasMountedOnce,
        probeOk: probe.probeOk,
        appHasChildren: probe.appHasChildren,
        budget
      });

      if (decision.action === 'ignore') {
        return;
      }

      log('health-check', {
        trigger,
        action: decision.action,
        reason: decision.reason,
        attemptCount: decision.attemptCount,
        hadGpuReset: hadGpuResetSinceActive,
        hasMountedOnce,
        probeOk: probe.probeOk,
        appHasChildren: probe.appHasChildren
      });

      if (decision.action === 'invalidate') {
        hadGpuResetSinceActive = false;
        contents.invalidate();
      } else if (decision.action === 'reload') {
        scheduleReload(DEFAULT_CRASH_RELOAD_DELAY_MS, `health-${decision.reason ?? trigger}`);
      } else if (decision.action === 'prompt') {
        void showCrashPrompt(`health-${decision.reason ?? trigger}`);
      }
    },
    handleGpuReset(): void {
      if (win.isDestroyed() || options.isQuitting() || contents.isDestroyed() || contents.isCrashed()) {
        return;
      }
      if (!win.isMinimized() && win.isVisible()) {
        hadGpuResetSinceActive = false;
        contents.invalidate();
        log('gpu-reset-invalidate');
      }
    }
  });
}

export function attachAppRecoveryHooks(options: AppRecoveryHooksOptions): void {
  if (appHooksAttached) {
    return;
  }
  appHooksAttached = true;

  const log = (event: string, fields?: Record<string, unknown>) => {
    appendDiagnosticLog(safeUserDataPath(options.getUserDataPath), event, fields);
  };

  app.on('child-process-gone', (_event, details) => {
    log('child-process-gone', {
      type: details.type,
      reason: details.reason,
      exitCode: details.exitCode,
      serviceName: details.serviceName
    });
    if (details.type === 'GPU') {
      hadGpuResetSinceActive = true;
      const win = options.getMainWindow();
      if (win) {
        controllers.get(win)?.handleGpuReset();
      }
    }
  });

  const scheduleHealthInspection = (trigger: string) => {
    if (options.isQuitting()) {
      return;
    }
    if (resumeInspectTimer) {
      clearTimeout(resumeInspectTimer);
    }
    resumeInspectTimer = setTimeout(() => {
      resumeInspectTimer = null;
      if (options.isQuitting()) {
        return;
      }
      const win = options.getMainWindow();
      if (!win || win.isDestroyed()) {
        return;
      }
      void controllers.get(win)?.inspectHealth(trigger);
    }, DEFAULT_RESUME_CHECK_DELAY_MS);
  };

  powerMonitor.on('suspend', () => {
    log('power-suspend');
  });

  powerMonitor.on('lock-screen', () => {
    log('power-lock-screen');
  });

  powerMonitor.on('resume', () => {
    log('power-resume');
    scheduleHealthInspection('power-resume');
  });

  powerMonitor.on('unlock-screen', () => {
    log('power-unlock-screen');
    scheduleHealthInspection('power-unlock-screen');
  });

  app.on('before-quit', () => {
    if (resumeInspectTimer) {
      clearTimeout(resumeInspectTimer);
      resumeInspectTimer = null;
    }
  });
}

export function recoverMainWindowIfNeeded(win: BrowserWindow | null | undefined, trigger: string): boolean {
  if (!win || win.isDestroyed()) {
    return false;
  }
  return controllers.get(win)?.recoverIfCrashed(trigger) ?? false;
}
