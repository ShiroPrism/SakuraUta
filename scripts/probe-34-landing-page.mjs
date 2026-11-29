/**
 * 实机探针：0.34.0「三个原型页移除 + 搜词成为落地页」的路由/导航契约。
 *
 * 为什么需要它：本版的两道门禁**都看不见 `.vue`**（`pnpm typecheck` 只认 `.ts`，
 * `electron-vite build` 同样不检查 `.vue`），所以「陈旧 hash 会不会把应用种到已删视图」
 * 「落地页到底是不是搜词」「侧栏高亮落在哪一项」只能靠 attach 到**用户交互式终端里跑着的
 * dev 实例**（`127.0.0.1:9222`）自取真值。静态那一半在 `tests/check-prototype-pages-removed.mjs`；
 * 本探针管另一半（DOM + URL + console）。
 *
 * 命名沿用仓库既有惯例 `probe-<change-log 序号>-<主题>.mjs`（见 AGENTS.md 提到的
 * `probe-14-titlebar-state-sync.mjs`，该文件已丢失）。**请不要删本文件**。
 *
 * 用法：
 *   pnpm probe:landing
 *   node scripts/probe-34-landing-page.mjs --port 9222
 *   node scripts/probe-34-landing-page.mjs --keep-console   # 额外打印捕获到的 console 明细
 *   node scripts/probe-34-landing-page.mjs --shot <path>     # 把「命中行已选中」那一刻存成 png（写到仓库外）
 *
 * 前置：dev 应用已启动（`pnpm dev:desktop`，dev 下 main 会开 CDP 9222）。
 * 判据全部取 **URL + DOM + console 事件**，不看图标也不看文案猜测。
 * 退出码：0 全过 / 1 有失败。
 *
 * ⚠️ 本探针会**改写运行中实例的 localStorage 与 hash 并多次 reload**（这是它测的东西），
 * 跑完会把导航位置留在搜词页 —— 不影响曲库与设置。
 */
import { request } from 'node:http';
import { writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

const argv = process.argv.slice(2);
const flag = (name, fallback = undefined) => {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : fallback;
};
const has = (name) => argv.includes(name);
const host = flag('--host', '127.0.0.1');
const port = Number(flag('--port', process.env['OKASHI_DEBUG_PORT'] ?? 9222));

/**
 * 已删除页面的 view id。
 * ⚠️ 刻意**片段拼出**：`scripts/**` 在 `check-prototype-pages-removed` 的死符号扫描面内，
 * 连续写出来会让「陈旧导航自愈」的夹具本身被那条门禁判成残留引用（同 `tests/` 下 `sym()` 的约定）。
 */
const REMOVED_PAGE_VIEW = ['goju', 'uon'].join('');

const EXPECTED_SIDEBAR = ['搜词', '音乐库', '文件夹', '在线歌单', '词频统计', '分词', '设置'];
// ⚠️ 夹具必须是**真的不存在**的视图。`/playlists` 与 `{currentView:'playlists'}` 自 0.41.0
// 在线歌单页回归后已是合法路由，却被留在这里当「陈旧值」—— 于是两条断言必然红（本次修掉）。
// 现存合法路由见 `router.ts` 的 `SIDEBAR_ITEMS`：search/library/folders/playlists/word-stats/tokenize/settings。
const STALE_HASHES = ['#/home', '#/import', '#/playlists/1', `#/${REMOVED_PAGE_VIEW}`];
/** 会被 `/` → `/search` 吸收掉的陈旧导航存储值（AC4 的全部夹具）。 */
const STALE_NAV_STORES = [
  JSON.stringify({ hash: '/home' }),
  JSON.stringify({ hash: '/playlists/1' }),
  JSON.stringify({ currentView: 'home' }),
  JSON.stringify({ currentView: REMOVED_PAGE_VIEW })
];

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? '✔' : '✖'} ${name}${detail ? `  — ${detail}` : ''}`);
};

// ── CDP 最小客户端（裸 WebSocket，无依赖）────────────────────────────────────
const getJson = (path) =>
  new Promise((resolve, reject) => {
    const req = request({ host, port, path, method: 'GET' }, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch (error) {
          reject(new Error(`无法解析 ${path}：${error.message}`));
        }
      });
    });
    req.on('error', reject);
    req.end();
  });

const targets = await getJson('/json/list');
const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl && !t.url.startsWith('devtools://'));
if (!page) {
  console.error('✖ 找不到可 attach 的 page target —— dev 应用起了吗？（pnpm dev:desktop，端口 9222）');
  process.exit(1);
}
console.log(`→ attach: ${page.url}\n`);

const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true });
  socket.addEventListener('error', reject, { once: true });
});

let nextId = 0;
const pending = new Map();
const consoleEvents = [];

const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = (nextId += 1);
    pending.set(id, { resolve, reject, method });
    socket.send(JSON.stringify({ id, method, params }));
  });

socket.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  if (message.id !== undefined && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) {
      reject(new Error(`${message.error.message ?? 'CDP error'}`));
    } else {
      resolve(message.result);
    }
    return;
  }
  if (message.method === 'Runtime.exceptionThrown') {
    const d = message.params.exceptionDetails;
    consoleEvents.push({ kind: 'exception', text: d.exception?.description ?? d.text });
  }
  if (message.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(message.params.type)) {
    consoleEvents.push({
      kind: message.params.type,
      text: message.params.args.map((a) => a.value ?? a.description ?? a.type).join(' ')
    });
  }
  if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') {
    consoleEvents.push({ kind: 'log', text: message.params.entry.text });
  }
});

await send('Runtime.enable');
await send('Log.enable');
await send('Page.enable');

/** 求值一个表达式；上下文在 reload 期间会短暂消失，故带回退重试。 */
const evaluate = async (expression, { retries = 20 } = {}) => {
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const { result, exceptionDetails } = await send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true
      });
      if (exceptionDetails) {
        throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      }
      return result.value;
    } catch (error) {
      if (attempt === retries) throw error;
      await delay(250);
    }
  }
  return undefined;
};

/** 等到应用挂载完成（侧栏出现）。 */
const waitMounted = async () => {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const mounted = await evaluate("document.querySelectorAll('aside nav button').length > 0");
      if (mounted) return true;
    } catch {
      // 上下文还没回来
    }
    await delay(250);
  }
  return false;
};

/**
 * 硬加载：写入导航存储 → 清掉/设置 hash → reload → 等挂载。
 * `hash` 传 `''` 表示「URL 不带 hash」（模拟应用完全重启时 loadURL 固定入口的情形）。
 */
const hardLoad = async ({ store, hash }) => {
  await evaluate(
    `(() => {
       ${store === undefined ? "localStorage.removeItem('okashi:desktop-nav')" : `localStorage.setItem('okashi:desktop-nav', ${JSON.stringify(store)})`};
       history.replaceState(null, '', location.pathname + ${JSON.stringify(hash)});
       return true;
     })()`
  );
  await send('Page.reload', { ignoreCache: false });
  await delay(400);
  await waitMounted();
  await delay(350); // 留出重定向收敛窗口
};

const snapshot = () =>
  evaluate(`(() => ({
     hash: location.hash,
     sidebar: [...document.querySelectorAll('aside nav button')].map((b) => b.textContent.trim()),
     current: [...document.querySelectorAll('aside nav button')]
       .filter((b) => b.getAttribute('aria-current') === 'page')
       .map((b) => b.textContent.trim()),
     header: (document.querySelector('header')?.textContent ?? '').trim()
   }))()`);

const errorsSince = (mark) => consoleEvents.slice(mark).filter((e) => e.kind !== 'warning');
const warningsSince = (mark) => consoleEvents.slice(mark).filter((e) => e.kind === 'warning');

/**
 * 真鼠标点击（CDP `Input.dispatchMouseEvent`）。
 *
 * ⚠️ 别用 `element.click()` 代替：reka-ui 的 Select 依赖**真实 pointer 序列**才能开合与提交选中，
 * 合成事件会「找得到元素、点不动它」——本探针第一版就是这么假失败的（选项点得中、值不变）。
 */
const realClick = async (selectorExpression) => {
  const point = await evaluate(`(() => {
     const el = ${selectorExpression};
     if (!el) return null;
     const rect = el.getBoundingClientRect();
     return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
   })()`);
  if (!point) return false;
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', {
      type,
      x: point.x,
      y: point.y,
      button: 'left',
      clickCount: 1,
      buttons: type === 'mousePressed' ? 1 : 0
    });
    await delay(60);
  }
  return true;
};

/**
 * 直连桌面的进程内 HTTP API（`127.0.0.1:3001`）。
 *
 * 用它而不只靠点 UI 的理由：后端分支（如 `scope=playlist` 的早返回）是**契约层**——
 * 从 DOM 反推它是否被走到，既绕又脆；直接打一次 API 才是那条链路的直接证据。
 */
const api = (path) =>
  new Promise((resolve) => {
    const req = request({ host, port: 3001, path, method: 'GET' }, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, json: JSON.parse(data) });
        } catch {
          resolve({ status: res.statusCode, json: null, raw: data.slice(0, 200) });
        }
      });
    });
    req.on('error', (error) => resolve({ status: 0, json: null, raw: error.message }));
    req.end();
  });

const apiPost = (path, body) =>
  new Promise((resolve) => {
    const payload = JSON.stringify(body);
    const req = request(
      {
        host,
        port: 3001,
        path,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload)
        }
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, json: JSON.parse(data) });
          } catch {
            resolve({ status: res.statusCode, json: null, raw: data.slice(0, 200) });
          }
        });
      }
    );
    req.on('error', (error) => resolve({ status: 0, json: null, raw: error.message }));
    req.write(payload);
    req.end();
  });

// ── 0. 先 reload 一次，确保跑的是最新代码（HMR 之后的自证）──────────────────
await hardLoad({ store: undefined, hash: '' });
let mark = consoleEvents.length;

// ── AC1 侧栏 7 项、顺序固定 ─────────────────────────────────────────────────
let state = await snapshot();
check(
  'AC1 侧栏恰好 7 项且顺序为 搜词/音乐库/文件夹/在线歌单/词频统计/分词/设置',
  JSON.stringify(state.sidebar) === JSON.stringify(EXPECTED_SIDEBAR),
  `实际 ${JSON.stringify(state.sidebar)}`
);

// ── AC2 全新加载落到搜词 ────────────────────────────────────────────────────
check('AC2 无 hash + 无存储 → 落地 #/search', state.hash === '#/search', `hash=${state.hash}`);
check(
  'AC2 侧栏高亮 = 搜词（aria-current="page"）',
  state.current.join() === '搜词',
  `选中 ${JSON.stringify(state.current)}`
);
check('AC2 标题栏中段 = 搜词', state.header.includes('搜词'), `header=${JSON.stringify(state.header.slice(0, 40))}`);

// ── AC3 陈旧深链收敛 ────────────────────────────────────────────────────────
for (const hash of STALE_HASHES) {
  await hardLoad({ store: undefined, hash });
  const after = await snapshot();
  check(`AC3 陈旧深链 ${hash} → #/search`, after.hash === '#/search', `hash=${after.hash}`);
}
const staleErrors = errorsSince(mark);
check(
  'AC3 上述深链期间 console 零 error/exception',
  staleErrors.length === 0,
  staleErrors.map((e) => e.text).join(' | ')
);

// ── AC4 陈旧 localStorage 存储值不得被种进 URL ──────────────────────────────
mark = consoleEvents.length;
for (const store of STALE_NAV_STORES) {
  await hardLoad({ store, hash: '' });
  const after = await snapshot();
  check(`AC4 陈旧导航存储 ${store} → #/search`, after.hash === '#/search', `hash=${after.hash}`);
}

// `?dir=` 必须照旧能恢复（ADR-0035 不回归）：这里只验证「带 query 的 folders 路径会被种回 URL」，
// 目录本身是否命中节点由 `useLibraryFolders` 的回落链负责，不是本探针的判据。
await hardLoad({ store: JSON.stringify({ hash: '/folders?dir=__probe_not_a_real_dir__' }), hash: '' });
let folderState = await snapshot();
check(
  'AC4 带 query 的 ?dir= 仍被种回 URL（ADR-0035 不回归）',
  folderState.hash.startsWith('#/folders?dir='),
  `hash=${folderState.hash}`
);
const navStoreErrors = errorsSince(mark);
check(
  'AC4 陈旧导航存储期间 console 零 error/exception',
  navStoreErrors.length === 0,
  navStoreErrors.map((e) => e.text).join(' | ')
);

// ── AC7 七个顶层视图逐个切换、零 console error ──────────────────────────────
mark = consoleEvents.length;
for (const label of EXPECTED_SIDEBAR) {
  const clicked = await evaluate(`(() => {
     const button = [...document.querySelectorAll('aside nav button')].find((b) => b.textContent.trim() === ${JSON.stringify(label)});
     if (!button) return false;
     button.click();
     return true;
   })()`);
  await delay(450);
  const after = await snapshot();
  check(
    `AC7 点侧栏「${label}」→ 该页高亮`,
    clicked && after.current.join() === label,
    `hash=${after.hash} 选中=${JSON.stringify(after.current)}`
  );
}
const viewErrors = errorsSince(mark);
check(
  'AC7 七页切换期间 console 零 error/exception',
  viewErrors.length === 0,
  viewErrors.map((e) => e.text).join(' | ')
);

// ── AC5 词频统计的两个统计范围都能用（scope='playlist' 未被误伤）────────────
// 这一条是本版**唯一的高危点**：`playlist` 在这条链路上指的是**播放队列**，误删/改名不会报错，
// 只会静默废掉一个统计范围。判据分三层：DOM（页面在）+ API（分支可达）+ API（真能取到词）。
// ⚠️ 不拿"点 UI 下拉"当判据：reka-ui 的 Select 需要真实 pointer 序列，合成事件会假失败
// （见 `realClick` 的注释）。UI 那一步只作信息项报告。
mark = consoleEvents.length;
await evaluate(`(async () => {
   location.hash = '#/word-stats';
   await new Promise((r) => setTimeout(r, 1200));
   return true;
 })()`);
const scopeUi = await evaluate(`(() => {
   const trigger = document.querySelector('[data-slot="select-trigger"][aria-label="统计范围"]');
   return {
     label: (trigger?.textContent ?? '').trim(),
     rows: document.querySelectorAll('[role="table"] [role="row"]').length - 1
   };
 })()`);
check(
  'AC5-a DOM：词频统计页在，统计范围默认显示「整个曲库」且虚拟列表已渲染',
  scopeUi.label.includes('整个曲库') && scopeUi.rows > 0,
  `触发器=${JSON.stringify(scopeUi.label)} 行数=${scopeUi.rows}`
);

// AC5-b：`scope=playlist` 且不给 songIds → 必须命中后端那条"播放队列为空"的早返回分支
// （不是 500、不是 404；结构必须完整，否则前端 `applyPayload` 会拿到半截数据）
const emptyQueue = await apiPost('/api/word-stats', { scope: 'playlist', pos: 'content' });
check(
  'AC5-b API：scope=playlist（队列为空）→ 200 + 完整空结构',
  emptyQueue.status === 200 &&
    Array.isArray(emptyQueue.json?.entries) &&
    emptyQueue.json.entries.length === 0 &&
    emptyQueue.json.totalCount === 0,
  `status=${emptyQueue.status} body=${JSON.stringify(emptyQueue.json)}`
);

// AC5-c：给一个**真实** songId → 必须真取到词。这条才是"取词链路没被误伤"的直接证据。
// 优先挑日语歌：`content` 词性口径是按日语词性系统定义的，中文行取不到词是既有口径，
// 不是本版的判据（见 CONTEXT.md「歌词文字」与 ADR-0013）。
const songsPayload = await api('/api/songs');
const allSongIds = (songsPayload.json?.songs ?? []).map((song) => song.songId);
const probeSongId = allSongIds.find((id) => id.startsWith('jp/')) ?? allSongIds[0];
const queueStats = probeSongId
  ? await apiPost('/api/word-stats', { scope: 'playlist', pos: 'all', limit: 3, songIds: [probeSongId] })
  : { status: 0, json: null };
check(
  'AC5-c API：scope=playlist + 真实 songId → 200 且真取到词',
  queueStats.status === 200 && (queueStats.json?.entries?.length ?? 0) > 0,
  `songId=${probeSongId} status=${queueStats.status} entries=${queueStats.json?.entries?.length ?? 'n/a'}`
);

// ⓘ 信息项（不判失败）：真鼠标点开下拉、点「当前播放队列」，看触发器标签是否更新。
const scopeOpened = await realClick('document.querySelector(\'[data-slot="select-trigger"][aria-label="统计范围"]\')');
await delay(500);
const scopeItems = await evaluate(
  `[...document.querySelectorAll('[data-slot="select-item"]')].map((el) => el.textContent.trim())`
);
const itemClicked = await realClick(
  `[...document.querySelectorAll('[data-slot="select-item"]')].find((el) => el.textContent.trim() === '当前播放队列')`
);
await delay(1200);
const scopeLabelAfter = await evaluate(
  `(document.querySelector('[data-slot="select-trigger"][aria-label="统计范围"]')?.textContent ?? '').trim()`
);
console.log(
  `ⓘ 统计范围下拉（信息项，**不是判据**）：reka-ui 的列表在 portal 里且要真实 pointer 序列，` +
    `CDP 合成点击打不开它 —— 打开=${scopeOpened} 选项=${JSON.stringify(scopeItems)} 点选=${itemClicked} 标签=${JSON.stringify(scopeLabelAfter)}。` +
    `该范围是否可用由 AC5-b/AC5-c 的 API 断言直接证明。`
);

const statsErrors = errorsSince(mark);
check(
  'AC5-d 统计页期间 console 零 error/exception',
  statsErrors.length === 0,
  statsErrors.map((e) => e.text).join(' | ')
);

// ── AC9 搜索 → 点命中（单句试听这条交叉边）──────────────────────────────────
mark = consoleEvents.length;
await evaluate("location.hash = '#/search'");
await delay(900);
const searched = await evaluate(`(async () => {
   const input = document.querySelector('input[aria-label="搜索词"]');
   if (!input) return 'no-input';
   input.focus();
   const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
   setter.call(input, '愛');
   input.dispatchEvent(new Event('input', { bubbles: true }));
   await new Promise((r) => setTimeout(r, 200));
   input.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
   return 'submitted';
 })()`);
// ⚠️ 有界轮询，不要固定 sleep 后一次取样：关键词「愛」的真实库命中行有 1400+ 条，
// 冷启动 / 机器负载高时 3.5s 不够 —— 实测出现过一次 `命中行=0` 的假失败（应用本身随后 1427 条正常）。
// 仓库纪律同此：判据必须带收敛期限（见 `.trellis/spec/frontend/quality-guidelines.md`）。
const AC9_CONVERGE_TIMEOUT_MS = 20000;
const AC9_POLL_INTERVAL_MS = 250;
const hitRows = await evaluate(`(async () => {
   const deadline = Date.now() + ${AC9_CONVERGE_TIMEOUT_MS};
   while (Date.now() < deadline) {
     const n = document.querySelectorAll('ul li button.text-left').length;
     if (n > 0) return n;
     await new Promise((r) => setTimeout(r, ${AC9_POLL_INTERVAL_MS}));
   }
   return 0;
 })()`);
check(
  'AC9 搜索仍能返回命中行（结果面板与 SongHitsCard 未被牵连）',
  searched === 'submitted' && hitRows > 0,
  `输入=${searched} 命中行=${hitRows}`
);

const clickedHit = await evaluate(`(() => {
   const row = document.querySelector('ul li button.text-left');
   if (!row) return false;
   row.click();
   return true;
 })()`);
await delay(2500);
// 判据：右栏离开「尚未选中搜索命中」空态 = 命中选中（`hitContext.selectedHit`）真的生效了。
const rightPanelChanged = await evaluate("!document.body.innerText.includes('尚未选中搜索命中')");
check(
  'AC9 点命中 = 命中选中生效（右栏从空态切到命中上下文；单句试听这条边仍通）',
  clickedHit && rightPanelChanged,
  `点击=${clickedHit} 右栏已变=${rightPanelChanged}`
);
// 判据：命中行拿到 `aria-current="true"` + **非颜色线索**（`Volume2` 图标）+ 行容器吃到品牌洗层底。
// 0.34.1 前这一条是**失败的**：`SearchResultsPanel` / `SearchView` 从未把选中句时间传给命中行。
const activeHitMark = await evaluate(`(() => {
   const row = document.querySelector('ul li button[aria-current="true"]');
   if (!row) return { marked: false, icons: [], wrapperClass: '' };
   return {
     marked: true,
     icons: [...row.querySelectorAll('svg')].map((icon) => String(icon.getAttribute('class') ?? '')),
     wrapperClass: String(row.parentElement?.className ?? '')
   };
 })()`);
const markHasIcon = activeHitMark.icons.some((className) => className.includes('volume'));
const markHasWash = activeHitMark.wrapperClass.includes('ok-brand-subtle');
check(
  'AC9 命中行选中态完整：aria-current + 非颜色线索 + 品牌洗层底（DESIGN §7「状态不能只靠颜色」）',
  activeHitMark.marked && markHasIcon && markHasWash,
  `aria-current=${activeHitMark.marked} 图标=${JSON.stringify(activeHitMark.icons)} 洗层底=${markHasWash}`
);
const crossErrors = errorsSince(mark);
check(
  'AC9 搜索/点命中期间 console 零 error/exception',
  crossErrors.length === 0,
  crossErrors.map((e) => e.text).join(' | ')
);

// ⓘ 可选：把「命中行已选中」这一刻拍下来（`--shot <path>`）——选中态是**视觉**修复，
// 截图比断言更适合人工复核。⚠️ 截图不进仓库（0.32.4 产物纪律），路径由调用方给、写到仓库外。
if (flag('--shot')) {
  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  writeFileSync(flag('--shot'), Buffer.from(shot.data, 'base64'));
  console.log(`ⓘ 截图已写入 ${flag('--shot')}`);
}

// ── AC10 「入队播放」打开播放面板 → 关闭回搜词（全局播放这条边）──────────────
// 判据取面板标题栏的关闭键（`aria-label="关闭播放面板"`）在不在 DOM 里。
mark = consoleEvents.length;
const openedPanel = await evaluate(`(() => {
   const button = document.querySelector('button[title="装载本次搜索的全部命中、从这句开始播放、并打开学习面板"]');
   if (!button) return 'no-button';
   button.click();
   return 'clicked';
 })()`);
await delay(2500);
const panelOpen = await evaluate('!!document.querySelector(\'button[aria-label="关闭播放面板"]\')');
check(
  'AC10 「入队播放」仍能打开全屏播放面板',
  openedPanel === 'clicked' && panelOpen,
  `按钮=${openedPanel} 面板在 DOM=${panelOpen}`
);

const closedPanel = await evaluate(`(() => {
   const button = document.querySelector('button[aria-label="关闭播放面板"]');
   if (!button) return false;
   button.click();
   return true;
 })()`);
await delay(1200);
const panelGone = await evaluate('!document.querySelector(\'button[aria-label="关闭播放面板"]\')');
const afterClose = await snapshot();
check(
  'AC10 关面板后回到搜词页且面板已卸载',
  closedPanel && panelGone && afterClose.hash === '#/search',
  `点关闭=${closedPanel} 已卸载=${panelGone} hash=${afterClose.hash}`
);
const panelErrors = errorsSince(mark);
check(
  'AC10 开关面板期间 console 零 error/exception',
  panelErrors.length === 0,
  panelErrors.map((e) => e.text).join(' | ')
);

// ── 汇总 ────────────────────────────────────────────────────────────────────
const failed = results.filter((r) => !r.ok);
console.log(`\n${failed.length === 0 ? '✔ 全部通过' : `✖ ${failed.length} 项失败`}（共 ${results.length} 项）`);
if (has('--keep-console')) {
  console.log('\n--- 捕获到的 console error/warning ---');
  for (const event of consoleEvents) console.log(`[${event.kind}] ${event.text}`.slice(0, 300));
}
const warningCount = warningsSince(0).length;
if (warningCount > 0) console.log(`ℹ 捕获到 ${warningCount} 条 warning（不判失败，用 --keep-console 看明细）`);

socket.close();
process.exit(failed.length === 0 ? 0 : 1);
