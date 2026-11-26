/**
 * YouTube 隐藏沙箱执行器（ADR-0077）。
 *
 * 使用独立内存分区的隐藏 Electron BrowserWindow（无 Node、无外网、权限全拒）运行：
 * 1) `youtubei.js` 的播放器挑战解密脚本（`Platform.shim.eval`）；
 * 2) Google BotGuard VM 快照与 WebPO Token 签发。
 *
 * 非 Electron 运行环境（如纯 Node 测试或浏览器开发辅助模式）显式抛出 `sandbox_unavailable`（503）。
 */

import { USER_AGENT } from 'bgutils-js/utils';
import type { BrowserWindow as ElectronBrowserWindow } from 'electron';
import { RemoteMediaError } from './remoteMediaError.js';

const SANDBOX_PARTITION = 'memory:okashi-youtube-sandbox';
const SANDBOX_URL = 'https://www.youtube.com/__okashi_sandbox__';
const SANDBOX_HTML_BODY = '<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>';

let sandboxWindow: ElectronBrowserWindow | null = null;
let sandboxInitPromise: Promise<ElectronBrowserWindow> | null = null;
let sessionGuardInstalled = false;

async function getElectronModule(): Promise<typeof import('electron')> {
  if (!process.versions.electron) {
    throw new RemoteMediaError('sandbox_unavailable', 'YouTube 音源仅支持在 Electron 桌面应用内播放');
  }
  try {
    return await import('electron');
  } catch {
    throw new RemoteMediaError('sandbox_unavailable', 'YouTube 沙箱窗口不可用（缺少 Electron 运行时）');
  }
}

async function createSandboxWindow(): Promise<ElectronBrowserWindow> {
  const { app, BrowserWindow, session } = await getElectronModule();
  if (!app.isReady()) {
    await app.whenReady();
  }

  const sandboxSession = session.fromPartition(SANDBOX_PARTITION, { cache: false });
  sandboxSession.setUserAgent(USER_AGENT);
  if (!sessionGuardInstalled) {
    sessionGuardInstalled = true;
    sandboxSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
      callback(false);
    });
    sandboxSession.setPermissionCheckHandler(() => false);
    // 用合成同源页面承载 BotGuard VM（避免 opaque `null` origin），同时阻止一切真实外网请求。
    sandboxSession.protocol.handle('https', (request) => {
      if (request.url === SANDBOX_URL) {
        return new Response(SANDBOX_HTML_BODY, {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' }
        });
      }
      return new Response('Forbidden', { status: 403 });
    });
    // 阻断沙箱页面自身的一切外网连接；BotGuard / Player 脚本均由主进程走系统代理拉取后注入执行。
    sandboxSession.webRequest.onBeforeRequest((details, callback) => {
      const allowed = details.url === 'about:blank' || details.url === SANDBOX_URL;
      callback({ cancel: !allowed });
    });
  }

  const win = new BrowserWindow({
    show: false,
    width: 320,
    height: 240,
    webPreferences: {
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      backgroundThrottling: false,
      partition: SANDBOX_PARTITION
    }
  });
  win.webContents.setUserAgent(USER_AGENT);

  const resetHandle = () => {
    if (sandboxWindow === win) {
      sandboxWindow = null;
    }
  };
  win.on('closed', resetHandle);
  win.webContents.on('render-process-gone', resetHandle);

  await win.loadURL(SANDBOX_URL);
  await win.webContents.executeJavaScript(`
    window.__okashiBgSessions = window.__okashiBgSessions || new Map();
    window.__okashiBgSessionSeq = window.__okashiBgSessionSeq || 0;
    true;
  `);
  sandboxWindow = win;
  return win;
}

async function ensureSandboxWindow(): Promise<ElectronBrowserWindow> {
  if (sandboxWindow && !sandboxWindow.isDestroyed()) {
    return sandboxWindow;
  }
  if (!sandboxInitPromise) {
    sandboxInitPromise = createSandboxWindow().finally(() => {
      sandboxInitPromise = null;
    });
  }
  return sandboxInitPromise;
}

/** 释放隐藏沙箱窗口（应用退出前调用，避免残留进程）。 */
export function disposeYoutubeSandbox(): void {
  if (sandboxWindow && !sandboxWindow.isDestroyed()) {
    sandboxWindow.destroy();
  }
  sandboxWindow = null;
}

export interface PlayerEvalInput {
  output: string;
}

/**
 * 在隐藏沙箱内执行 `youtubei.js` 抽取出的播放器解密脚本（`Platform.shim.eval`）。
 */
export async function evaluatePlayerScriptInSandbox(
  data: PlayerEvalInput,
  env: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const win = await ensureSandboxWindow();
  const script = `
    (function() {
      ${data.output}
      if (typeof process === 'function') {
        return process(${JSON.stringify(env.n ?? '')}, ${JSON.stringify(env.sp ?? '')}, ${JSON.stringify(env.sig ?? '')});
      }
      return typeof exportedVars === 'object' && exportedVars !== null ? exportedVars : {};
    })()
  `;
  const result = (await win.webContents.executeJavaScript(script, true)) as unknown;
  if (!result || typeof result !== 'object') {
    throw new Error('沙箱执行播放器解密脚本返回空对象');
  }
  return result as Record<string, unknown>;
}

export interface BotGuardSnapshotParams {
  interpreterHash: string;
  interpreterJavascript: string;
  globalName: string;
  program: string;
  contentBinding?: string;
  ytConfig?: Record<string, unknown> | null;
}

export interface BotGuardSnapshotResult {
  sessionId: string;
  botguardResponse: string;
}

/**
 * 在隔离沙箱内加载 BotGuard VM 并执行一次异步快照，返回 response 与沙箱内的 sessionId。
 */
export async function runBotGuardSnapshotInSandbox(params: BotGuardSnapshotParams): Promise<BotGuardSnapshotResult> {
  const win = await ensureSandboxWindow();
  const script = `
    (async function() {
      const hash = ${JSON.stringify(params.interpreterHash)};
      const interpreterJs = ${JSON.stringify(params.interpreterJavascript)};
      const globalName = ${JSON.stringify(params.globalName)};
      const program = ${JSON.stringify(params.program)};
      const contentBinding = ${JSON.stringify(params.contentBinding ?? null)};
      const ytConfig = ${JSON.stringify(params.ytConfig ?? null)};

      if (ytConfig && typeof ytConfig === 'object') {
        window.yt = { config_: ytConfig };
      }

      if (hash && !document.getElementById(hash)) {
        const scriptEl = document.createElement('script');
        scriptEl.type = 'text/javascript';
        scriptEl.id = hash;
        scriptEl.textContent = interpreterJs;
        document.head.appendChild(scriptEl);
      } else if (!hash && interpreterJs) {
        (0, eval)(interpreterJs);
      }

      const vm = window[globalName];
      if (!vm || typeof vm.a !== 'function') {
        throw new Error('BotGuard VM unavailable in sandbox: ' + globalName);
      }

      let asyncSnapshotFn = null;
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('BotGuard VM 初始化超时')), 5000);
        try {
          const setupCb = (asyncFn) => {
            clearTimeout(timer);
            asyncSnapshotFn = asyncFn;
            resolve();
          };
          vm.a(program, setupCb, true, undefined, () => {}, [[], []], undefined, false, undefined);
        } catch (err) {
          clearTimeout(timer);
          reject(err);
        }
      });

      if (typeof asyncSnapshotFn !== 'function') {
        throw new Error('BotGuard asyncSnapshotFunction 缺失');
      }

      const webPoSignalOutput = [];
      const botguardResponse = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('BotGuard snapshot 超时')), 5000);
        try {
          asyncSnapshotFn(
            (response) => {
              clearTimeout(timer);
              resolve(String(response || ''));
            },
            [contentBinding || undefined, undefined, webPoSignalOutput, undefined]
          );
        } catch (err) {
          clearTimeout(timer);
          reject(err);
        }
      });

      const sessionId = 'bg-' + (++window.__okashiBgSessionSeq);
      window.__okashiBgSessions.set(sessionId, { webPoSignalOutput, minter: null });
      // 仅保留最近 4 个会话，防止沙箱内存无界增长
      while (window.__okashiBgSessions.size > 4) {
        const oldest = window.__okashiBgSessions.keys().next().value;
        if (oldest && oldest !== sessionId) {
          window.__okashiBgSessions.delete(oldest);
        } else {
          break;
        }
      }

      return { sessionId, botguardResponse };
    })()
  `;

  return (await win.webContents.executeJavaScript(script, true)) as BotGuardSnapshotResult;
}

export interface MintWebPoParams {
  sessionId: string;
  integrityTokenBase64: string;
  contentBinding: string;
}

/**
 * 在隔离沙箱内使用已获得的 WAA Integrity Token 签发 WebPO Token（web-safe base64）。
 */
export async function mintWebPoTokenInSandbox(params: MintWebPoParams): Promise<string> {
  const win = await ensureSandboxWindow();
  const script = `
    (async function() {
      const sessionId = ${JSON.stringify(params.sessionId)};
      const integrityTokenBase64 = ${JSON.stringify(params.integrityTokenBase64)};
      const contentBinding = ${JSON.stringify(params.contentBinding)};

      const entry = window.__okashiBgSessions && window.__okashiBgSessions.get(sessionId);
      if (!entry) {
        throw new Error('BotGuard 沙箱会话不存在或已过期');
      }

      function base64ToU8(base64) {
        const std = base64.replace(/-/g, '+').replace(/_/g, '/');
        const bin = atob(std);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i += 1) {
          bytes[i] = bin.charCodeAt(i);
        }
        return bytes;
      }

      function u8ToWebsafeBase64(u8) {
        let bin = '';
        for (let i = 0; i < u8.length; i += 1) {
          bin += String.fromCharCode(u8[i]);
        }
        return btoa(bin).replace(/\\+/g, '-').replace(/\\//g, '_');
      }

      if (!entry.minter) {
        const getMinter = entry.webPoSignalOutput && entry.webPoSignalOutput[0];
        if (typeof getMinter !== 'function') {
          throw new Error('WebPO getMinter 函数缺失');
        }
        const mintCallback = await getMinter(base64ToU8(integrityTokenBase64));
        if (typeof mintCallback !== 'function') {
          throw new Error('WebPO mintCallback 初始化失败');
        }
        entry.minter = mintCallback;
      }

      const result = await entry.minter(new TextEncoder().encode(contentBinding));
      if (!(result instanceof Uint8Array)) {
        throw new Error('WebPO Token 生成结果类型异常');
      }
      return u8ToWebsafeBase64(result);
    })()
  `;

  return (await win.webContents.executeJavaScript(script, true)) as string;
}
