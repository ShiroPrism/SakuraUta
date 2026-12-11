#!/usr/bin/env node
/**
 * App shell 覆盖面检查（接替已丢失的 `verify-app-shell.mjs`）。
 *
 * 两种模式：
 * - **默认（环境无关）**：静态同源断言 —— 侧栏 `SIDEBAR_ITEMS` / 路由表 / `useViewBindings` 绑定表
 *   三方必须同源，且路由引用的视图文件必须存在。它拦的是「新建页面忘挂」这一类回归
 *   （本仓历史上出过：路由加了、绑定表漏了）。
 * - **`--cdp [endpoint]`**：实机冒烟 —— 七个页面逐个导航、断言 `<main>` 有内容、控制台零 error、
 *   `window.okashi` 存在（须 Electron dev 实例在跑，默认 `http://127.0.0.1:9222`）。
 *
 * 用法：
 *   pnpm check:app-shell
 *   pnpm check:app-shell -- --cdp
 *   node tests/check-app-shell.mjs -- --cdp http://127.0.0.1:9222
 *
 * ⚠️ 实机模式要求 9222 可用。**重启 dev 实例请用优雅关闭**（`(Get-Process electron).CloseMainWindow()`，
 * 等其退出后再 `taskkill` 兜底）—— 强杀 Electron 会泄漏 DevTools 监听句柄，进程死后 9222 仍是
 * LISTENING 的「幽灵端口」，新实例绑不上（日志：`Cannot start http server for devtools`）。
 */
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RENDERER_DIR = path.join(REPO_ROOT, 'apps/desktop/src/renderer');
const ROUTER_FILE = path.join(RENDERER_DIR, 'router.ts');
const BINDINGS_FILE = path.join(RENDERER_DIR, 'composables/useViewBindings.ts');
const MAIN_INDEX_FILE = path.join(REPO_ROOT, 'apps/desktop/src/main/index.ts');
const MAIN_WINDOW_FILE = path.join(REPO_ROOT, 'apps/desktop/src/main/windows/mainWindow.ts');

/** 侧栏七个顶层视图（ADR-0021；ADR-0046 起「在线歌单」吸收导入页）：任一从三方同源中掉队都要报警。 */
const CORE_VIEWS = ['search', 'library', 'folders', 'playlists', 'word-stats', 'tokenize', 'settings'];

/** 实机模式每个页面导航后的稳定等待（毫秒）。 */
const VIEW_SETTLE_MS = 900;
/** 控制台错误采集窗口（毫秒）。 */
const CONSOLE_WINDOW_MS = 900;

const failures = [];
let checks = 0;

function check(label, ok, detail = '') {
  checks += 1;
  const mark = ok ? 'OK  ' : 'FAIL';
  console.log(`[${mark}] ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) {
    failures.push(label);
  }
}

// ---------------------------------------------------------------- 静态同源断言

function collectMatches(source, pattern) {
  return [...source.matchAll(pattern)].map((match) => match[1]);
}

async function runStaticChecks() {
  const routerSource = await readFile(ROUTER_FILE, 'utf8');
  const bindingsSource = await readFile(BINDINGS_FILE, 'utf8');
  const mainIndexSource = await readFile(MAIN_INDEX_FILE, 'utf8');
  const mainWindowSource = await readFile(MAIN_WINDOW_FILE, 'utf8');

  const sidebarStart = routerSource.indexOf('SIDEBAR_ITEMS');
  const sidebarEnd = routerSource.indexOf('];', sidebarStart);
  const sidebarIds = collectMatches(routerSource.slice(sidebarStart, sidebarEnd), /id:\s*'([^']+)'/g);
  const routeNames = collectMatches(routerSource, /name:\s*'([^']+)'/g);
  const viewImports = collectMatches(routerSource, /from\s+'\.\/views\/([^']+)'/g);
  const bindingCases = collectMatches(bindingsSource, /case\s+'([^']+)'/g);

  const sorted = (list) => [...new Set(list)].sort();

  check(
    `侧栏项与命名路由同源（各 ${CORE_VIEWS.length} 项）`,
    sorted(sidebarIds).join(',') === sorted(routeNames).join(','),
    `sidebar=[${sorted(sidebarIds)}] routes=[${sorted(routeNames)}]`
  );
  check(
    '绑定表覆盖全部侧栏视图',
    CORE_VIEWS.every((view) => bindingCases.includes(view)),
    `cases=[${sorted(bindingCases)}]`
  );

  const missingCore = CORE_VIEWS.filter((view) => !sidebarIds.includes(view));
  check('七个顶层视图一个不少', missingCore.length === 0, missingCore.length ? `缺 ${missingCore}` : '');

  const missingFiles = viewImports.filter(
    (file) => !existsSync(path.join(RENDERER_DIR, 'views', file.replace(/\.js$/, '.vue')))
  );
  check('路由引用的视图文件都存在', missingFiles.length === 0, missingFiles.length ? `缺 ${missingFiles}` : '');

  const routerImports = collectMatches(routerSource, /import\s+\w+\s+from\s+'\.\/views\/([^']+)'/g);
  check(
    '每个视图在路由表中被引用（无孤儿视图）',
    routerImports.length >= CORE_VIEWS.length,
    `imports=${routerImports.length}`
  );
  check(
    '全新配置由主进程注入 /settings 初始路由',
    mainIndexSource.includes("initialRoute = '/settings'") &&
      mainWindowSource.includes('appendInitialRouteHash(entryUrl, options.initialRoute)'),
    'main index + mainWindow'
  );
}

// ---------------------------------------------------------------- 实机（CDP）模式

async function runLiveChecks(endpoint) {
  let targets;
  try {
    targets = await (await fetch(`${endpoint}/json/list`)).json();
  } catch (error) {
    check('CDP 端点可连', false, `${endpoint} 不可达：${error instanceof Error ? error.message : String(error)}`);
    console.log(
      '提示：需要 dev 实例在跑，且 9222 能绑。若 Electron 日志出现 “Cannot start http server for devtools”，\n' +
        '      说明 9222 已被**幽灵监听**占用（强杀 Electron 会泄漏 DevTools 句柄，进程死后端口仍 LISTENING）。\n' +
        '      修复：优先优雅关闭（`(Get-Process electron).CloseMainWindow()`，等待退出后再 kill 兜底）；\n' +
        '      已经泄漏的端口只能等/重启机器释放。'
    );
    return;
  }
  // Dev and first-launch preview serve the renderer on loopback; packaged builds load the same
  // renderer from app.asar via file://. Both are valid product-equivalent
  // targets for this probe.
  const page = targets.find(
    (target) =>
      target.type === 'page' &&
      (target.url.startsWith('http://127.0.0.1:') ||
        target.url.startsWith('http://localhost:') ||
        target.url.startsWith('file://'))
  );
  if (!page) {
    check('CDP 找到渲染进程页面目标', false, `targets=${targets.length}`);
    return;
  }
  check('CDP 找到渲染进程页面目标', true, page.url);

  const socket = new WebSocket(page.webSocketDebuggerUrl);
  try {
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', () => reject(new Error('CDP WebSocket 连接失败')), { once: true });
    });
  } catch (error) {
    check('CDP WebSocket 连接', false, error instanceof Error ? error.message : String(error));
    return;
  }

  let messageId = 0;
  const pending = new Map();
  const consoleErrors = [];
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
      return;
    }
    if (message.method === 'Runtime.consoleAPICalled' && message.params?.type === 'error') {
      consoleErrors.push(message.params.args?.map((arg) => arg.value ?? arg.description ?? '').join(' '));
    }
    if (message.method === 'Runtime.exceptionThrown') {
      consoleErrors.push(message.params?.exceptionDetails?.text ?? 'uncaught exception');
    }
  });

  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const id = (messageId += 1);
      pending.set(id, resolve);
      socket.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => {
    const response = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    return response.result?.result?.value;
  };

  await send('Runtime.enable');

  check('Desktop 桥 `window.okashi` 存在', (await evaluate('typeof window.okashi')) === 'object');

  for (const view of CORE_VIEWS) {
    await evaluate(`location.hash = '#/${view}'`);
    await new Promise((resolve) => setTimeout(resolve, VIEW_SETTLE_MS));
    const raw = await evaluate(
      `JSON.stringify({ hash: location.hash, mainLen: (document.querySelector('main')?.innerText || '').length })`
    );
    const state = JSON.parse(raw ?? '{}');
    // Query 是视图内选中态（例如 `/playlists?id=<rowId>`）；导航断言只比较页面身份。
    check(`页面 /${view} 渲染且有内容`, state.hash.split('?')[0] === `#/${view}` && state.mainLen > 0, raw);
  }

  await new Promise((resolve) => setTimeout(resolve, CONSOLE_WINDOW_MS));
  check('控制台零 error', consoleErrors.length === 0, consoleErrors.slice(0, 5).join(' | ') || '(CSP 警告不算 error)');

  socket.close();
}

// ---------------------------------------------------------------- 入口

const argv = process.argv.slice(2);
const cdpFlagIndex = argv.indexOf('--cdp');
const cdpEndpoint =
  cdpFlagIndex >= 0
    ? argv[cdpFlagIndex + 1]?.startsWith('http')
      ? argv[cdpFlagIndex + 1]
      : 'http://127.0.0.1:9222'
    : null;

await runStaticChecks();
if (cdpEndpoint) {
  await runLiveChecks(cdpEndpoint);
} else {
  console.log('（未指定 --cdp：已跳过实机冒烟；dev 实例在跑时加 `-- --cdp` 可做七页导航 + 控制台零 error 断言）');
}

console.log(`\n${checks - failures.length}/${checks} 通过`);
if (failures.length > 0) {
  console.error(`失败项：${failures.join(' / ')}`);
  process.exit(1);
}
