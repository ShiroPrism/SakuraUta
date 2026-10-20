/**
 * 实机探针：最小窗口尺寸（900×700）下的布局取证 + 回归守门。
 *
 * 为什么需要它：`mainWindow.ts` 把窗口下限钉在 `minWidth:900, minHeight:700`，但「下限尺寸下
 * 每个路由是否还放得下」不是静态可判的性质 —— 2026-09-23 的首次取证在 900×700 下**未复现**
 * 任何缺陷（当时最「紧」的约束来自**左侧固定 px 宽 `shrink-0` 栏**：侧栏展开时右侧主列只剩
 * ~183px，但实测仍未溢出。「固定 px 左栏不得挤坏右栏」正是下面 M1 的守门对象）。
 * 本探针把那次取证固化成可重跑的回归网：09-28 任务（rAF 合帧 / transition 收窄）改动之后，
 * 以及未来任何版式改动之后，最小尺寸不得回归。设计依据：
 * `.trellis/tasks/09-28-resize-jank-cleanup/research/min-size-inherited.md` §3。
 *
 * 机制：`Emulation.setDeviceMetricsOverride({ width:900, height:700, dontSetVisibleSize:true })`
 * 只覆盖 **layout viewport**，不动真实窗口。
 * ⚠️ `dontSetVisibleSize:true` **不可省** —— 不带它时 Electron 会真的把窗口 resize 成被模拟的
 * 尺寸，且 `clearDeviceMetricsOverride` 还原到「启用那一刻」的尺寸，探针会把用户窗口留在 900×700
 * （0.35.0 的 probe-35 实测踩过，详见该文件头注释）。
 *
 * 扫描范围：`ROUTES` 的 6 个路由 × {侧栏收起, 侧栏展开} = 12 个组合
 * （`/playlists` 未纳入，属既有缺口 —— 见 `ROUTES` 上方注释）。
 * 数据态：有数据态依赖用户曲库，探针**不造数据**；检测到空态时如实标注「空库跳过数据态覆盖」，
 * 不判失败（空库容忍）。
 *
 * 四类断言（判据细节见 research/min-size-inherited.md，假阳性三陷阱已内置）：
 *   ① 硬裁剪：取**最近的**裁剪祖先 —— 祖先 `auto/scroll` ⇒ 可滚动看到，**不算**裁剪
 *      （陷阱①：第一次测量曾因此报 35470 条假阳性）；`hidden/clip` 且元素与视口相交、
 *      却超出该祖先的 padding box ⇒ 判缺陷。
 *      已知预期（归类报告、不判红）：
 *      - 背景装饰层（App.vue:9-10 的实际 DOM）：`pointer-events-none absolute inset-0 z-0
 *        overflow-hidden` 层内含 `h-full w-full` 子 div（`transform: scale(1.08)`），被自己的
 *        overflow-hidden 裁掉 = 设计预期。判据取实际 DOM 结构（**直接子层** + 祖先类名与
 *        computed overflow），不按元素自身类名猜（首轮曾按 `okashi-theme` 猜，14 组合全漏归类）。
 *      - `ok-sentence-collapse` 折叠态裁剪 = 预期行为；
 *      - `truncate`（ellipsis）截断 = 有意设计（有数据态下最常见的假阳性形态）。
 *   ② 交互元素被遮挡：先求「元素 rect ∩ 视口 ∩ 全部裁剪/滚动祖先的 client rect」的**可见交集**，
 *      元素中心落在可见交集内才做 `elementFromPoint`，命中**别的子树**才判。
 *      中心不在可见交集内 ⇒ 归类「滚动出屏，跳过」（陷阱①：列表行滚出滚动容器可视区时，其
 *      中心的屏幕位置被 fixed 底栏 `footer.h-[84px]` / `.ok-progress` / `.ok-player-controls`
 *      占据，elementFromPoint 必然命中无关子树 —— 那是滚动出屏，不是被遮挡；首轮 44 条误报
 *      全部由此而来）。
 *      陷阱②：播放面板 `fixed inset-0` 盖住侧栏是设计如此 ⇒ 面板打开时测量范围收窄到面板内部；
 *      `opacity:0` 的 hover-only 控件（历史 chip 的删除按钮等）不算被遮挡。
 *   ③ 页面级溢出：`documentElement.scrollWidth - clientWidth` 与 `scrollHeight - clientHeight`
 *      必须 ≤ 1px。
 *   ④ 被挤压（research §2 的 M1/M2/M3 判别式）：
 *      M1 固定 px `shrink-0` 列的**兄弟列** `scrollWidth` 超出自身宽度；
 *      M2 grid 容器 `scrollWidth > clientWidth`（读 computed 值，不按 class 猜 ——
 *         `grid-cols-N` 即 `repeat(N,minmax(0,1fr))`，曾被误判过）；
 *      M3 `white-space:nowrap` 且 `scrollWidth > clientWidth` 且最近裁剪祖先 `overflow-x:hidden`
 *         （`truncate` = overflow hidden + ellipsis，属有意截断，不在本条）。
 *      陷阱③（按属性名扫过渡漏掉 `all`）属过渡扫描，由 probe-35 的 AC2 承接，不在本探针。
 *
 * 用法：
 *   pnpm probe:min-window-size
 *   node scripts/probe-36-min-window-size.mjs --port 9222 --host 127.0.0.1
 *
 * 前置：dev 应用已启动（pnpm dev:desktop）。本探针会临时改 layout viewport、切路由、
 * 切侧栏折叠态；收尾全部复原，且复原本身是断言（AC0），失败体现在退出码里。
 * ⚠️ 侧栏复原必须走 **UI 按钮**：`sidebarCollapsed` 是模块级 ref（useAppNavigation.ts:53-54），
 * 只在启动时读一次 `okashi:sidebar-collapsed`，之后由 watch 单向写回 —— 直接写 localStorage
 * 不会被 Vue 感知，UI 不变（首轮 AC0 就栽在侧栏态未复原：进入 true → 结束 false）。
 * 退出码：0 全过 / 1 有失败。
 */
import { request } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';

const argv = process.argv.slice(2);
const flag = (name, fallback = undefined) => {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : fallback;
};
const host = flag('--host', '127.0.0.1');
const port = Number(flag('--port', process.env['OKASHI_DEBUG_PORT'] ?? 9222));

/** 目标 layout viewport = 窗口下限（mainWindow.ts 的 minWidth/minHeight）。 */
const TARGET_W = 900;
const TARGET_H = 700;
/** px 容差：DPI 取整与亚像素布局。 */
const TOL = 2;

/**
 * 顶层路由：取自 `apps/desktop/src/renderer/router.ts` 的路由表（`/` 只是重定向，不占项）。
 * ⚠️ 本探针**不含** `/playlists`（既有缺口，与 0.52.0 的页面移除无关）。
 */
const ROUTES = ['/search', '/library', '/folders', '/word-stats', '/tokenize', '/settings'];

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: Boolean(ok), detail, skipped: false });
  console.log(`${ok ? '✔' : '✖'} ${name}${detail ? `  — ${detail}` : ''}`);
};
const skip = (name, detail) => {
  results.push({ name, ok: true, detail, skipped: true });
  console.log(`⏭ ${name}${detail ? `  — ${detail}` : ''}`);
};
const info = (text) => console.log(`ⓘ ${text}`);

// ── CDP 最小客户端（裸 WebSocket，无依赖；骨架与 probe-35 同款）───────────────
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

const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = (nextId += 1);
    pending.set(id, { resolve, reject, method });
    socket.send(JSON.stringify({ id, method, params }));
  });

socket.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  if (message.id === undefined || !pending.has(message.id)) return;
  const { resolve, reject } = pending.get(message.id);
  pending.delete(message.id);
  if (message.error) reject(new Error(message.error.message ?? 'CDP error'));
  else resolve(message.result);
});

await send('Runtime.enable');
await send('Page.enable');

const evaluate = async (expression) => {
  const { result, exceptionDetails } = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true
  });
  if (exceptionDetails) {
    throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  }
  return result.value;
};

const setViewport = (width, height) =>
  send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 0,
    mobile: false,
    dontSetVisibleSize: true // ⚠️ 不可省，见文件头
  });

/** 轮询到「连续两次读到同一尺寸」为止（Emulation 生效/还原是异步的，口径同 probe-35）。 */
const readSettledSize = async () => {
  let previous = null;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await delay(300);
    const size = await evaluate(
      `(() => ({ w: document.documentElement.clientWidth, h: document.documentElement.clientHeight }))()`
    ).catch(() => null);
    if (!size) return null;
    if (previous && Math.abs(previous.w - size.w) <= 1 && Math.abs(previous.h - size.h) <= 1) return size;
    previous = size;
  }
  return previous;
};

// ── 导航 / 侧栏控制 ──────────────────────────────────────────────────────────
/** 切路由并等渲染稳定：hash 已切换 + main 子树节点数连续两次采样相同（数据是异步加载的）。 */
const gotoRoute = async (path) => {
  await evaluate(`(() => { location.hash = ${JSON.stringify(`#${path}`)}; })()`);
  let previousNodes = -1;
  let stableRounds = 0;
  for (let attempt = 0; attempt < 12 && stableRounds < 2; attempt += 1) {
    await delay(250);
    const state = await evaluate(
      `(() => ({
        hash: location.hash,
        nodes: document.querySelector('main') ? document.querySelector('main').querySelectorAll('*').length : 0
      }))()`
    ).catch(() => null);
    if (!state || !String(state.hash ?? '').startsWith(`#${path}`)) continue;
    if (state.nodes === previousNodes) stableRounds += 1;
    else stableRounds = 0;
    previousNodes = state.nodes;
  }
};

/** 读侧栏折叠态：量 aside 的实际宽度（收起 71px / 展开 220px），不按按钮 title 猜。 */
const readSidebarCollapsed = async () => {
  const width = await evaluate(
    `(() => { const aside = document.querySelector('aside'); return aside ? aside.getBoundingClientRect().width : null; })()`
  ).catch(() => null);
  return width === null ? null : width < 150;
};

/**
 * 稳定读侧栏折叠态：连续两次采样相同才收工。width 过渡（例外 3，--ok-motion-base 200ms）
 * 进行中单次采样会读到中间值 —— 进入/收尾的基线与断言必须取稳定值，别取瞬时值。
 */
const readSidebarCollapsedSettled = async () => {
  let previous = null;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const current = await readSidebarCollapsed();
    if (current !== null && current === previous) return current;
    previous = current;
    await delay(150);
  }
  return previous;
};

/**
 * 切侧栏到目标态：**点真实标题栏按钮**（走 useAppNavigation 的正规通道，watch 同步
 * localStorage）。⚠️ 不得直接写 localStorage —— 模块级 ref 只在启动时读一次，直接写
 * Vue 感知不到（useAppNavigation.ts:53-54）。
 * 收敛式：点击 → 轮询宽度到达目标态；未到达（按钮没找到 / 点击没生效 / 过渡没跑完）
 * 就再点一轮，最多 3 轮。返回是否到达目标态 —— 收尾复原用它把失败显式暴露给 AC0。
 */
const setSidebarCollapsed = async (collapsed) => {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if ((await readSidebarCollapsed()) === collapsed) return true;
    const clicked = await evaluate(
      `(() => {
        const btn = document.querySelector('header button[title="收起侧边栏"], header button[title="展开侧边栏"]');
        if (!btn) return false;
        btn.click();
        return true;
      })()`
    ).catch(() => false);
    if (!clicked) {
      await delay(200);
      continue;
    }
    // 等 width 过渡（例外 3，--ok-motion-base 200ms）跑完：轮询到目标态，最多 ~720ms。
    for (let round = 0; round < 6; round += 1) {
      await delay(120);
      if ((await readSidebarCollapsed()) === collapsed) break;
    }
  }
  return (await readSidebarCollapsed()) === collapsed;
};

// ── 四类断言的页内扫描 ────────────────────────────────────────────────────────
/**
 * 单次全页扫描。`tag` 只用于报告。返回值：
 *   pageOverflow  ③ 页面级溢出（x/y）
 *   hardClips     ① 硬裁剪命中（缺陷候选）
 *   expectedClips ① 里归类为「预期」的命中（背景装饰层 / ok-sentence-collapse / truncate，
 *                 带 kind 描述，报告不判红）
 *   occluded      ② 交互元素被遮挡命中（仅统计「中心在可见交集内」的元素）
 *   occlusionOffscreen ② 里归类为「滚动出屏，跳过」的数量（陷阱①，不计命中）
 *   squeezed      ④ 被挤压命中（带 M1/M2/M3 机制标注）
 *   emptyState    主内容区是否呈现空态（空库容忍的如实标注依据）
 *   counts        扫描规模（透明报告用）
 */
const scanExpr = (tag) => `(() => {
  const TAG = ${JSON.stringify(tag)};
  const TOL = ${TOL};
  const doc = document.documentElement;
  const viewport = { w: doc.clientWidth, h: doc.clientHeight };
  const pageOverflow = { x: doc.scrollWidth - doc.clientWidth, y: doc.scrollHeight - doc.clientHeight };

  const desc = (el) => ({
    tag: TAG,
    el: el.tagName.toLowerCase() + '.' + String(el.getAttribute('class') || '').slice(0, 70).split(/\\s+/).join('.'),
    text: (el.textContent || '').trim().slice(0, 24)
  });
  const inViewport = (rect) => rect.right > 0 && rect.bottom > 0 && rect.left < viewport.w && rect.top < viewport.h;
  const isVisible = (cs, rect) =>
    cs.display !== 'none' && cs.visibility !== 'hidden' && Number.parseFloat(cs.opacity) !== 0 &&
    rect.width > 0 && rect.height > 0;

  /** 最近的裁剪祖先（任一轴 overflow 非 visible）。陷阱①：auto/scroll 由调用方放行。 */
  const nearestClipAncestor = (el) => {
    let node = el.parentElement;
    while (node && node !== doc && node !== document.body) {
      const cs = getComputedStyle(node);
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') return { node, cs };
      node = node.parentElement;
    }
    return null;
  };
  const num = (v) => Number.parseFloat(v) || 0;

  const hardClips = [];
  const expectedClips = [];
  const squeezed = [];

  for (const el of doc.querySelectorAll('body *')) {
    const cs = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    if (cs.display === 'none' || rect.width <= 0 || rect.height <= 0) continue;
    if (!inViewport(rect)) continue; // 陷阱①：滚动出屏 / 视口外 ≠ 被裁剪
    const cls = String(el.getAttribute('class') || '');

    // ── ① 硬裁剪 ──
    const clip = nearestClipAncestor(el);
    if (clip) {
      const clipsX = clip.cs.overflowX === 'hidden' || clip.cs.overflowX === 'clip';
      const clipsY = clip.cs.overflowY === 'hidden' || clip.cs.overflowY === 'clip';
      if (clipsX || clipsY) {
        const ancRect = clip.node.getBoundingClientRect();
        // padding box = border box 去掉四边 border
        const box = {
          left: ancRect.left + num(clip.cs.borderLeftWidth),
          top: ancRect.top + num(clip.cs.borderTopWidth),
          right: ancRect.right - num(clip.cs.borderRightWidth),
          bottom: ancRect.bottom - num(clip.cs.borderBottomWidth)
        };
        const exceeds =
          (clipsX && (rect.left < box.left - TOL || rect.right > box.right + TOL)) ||
          (clipsY && (rect.top < box.top - TOL || rect.bottom > box.bottom + TOL));
        if (exceeds) {
          const row = { ...desc(el), by: String(clip.node.getAttribute('class') || clip.node.tagName).slice(0, 70) };
          // 已知预期（research §1 + App.vue:9-10 实际 DOM）：背景装饰层是根下的
          // 「pointer-events-none absolute inset-0 z-0 overflow-hidden」div，内含一个
          // h-full w-full、带 transform: scale(1.08)（backgroundLayerStyle）的子 div，
          // 被自己的 overflow-hidden 裁掉 = 设计预期（2026-09-23 取证已定性）。
          // 判据取结构 + 祖先类名/computed 值：元素是**该裁剪祖先的直接 h-full w-full 子层**，
          // 祖先带 z-0 + pointer-events-none + overflow hidden/clip —— 不按元素自身类名猜。
          const isBackgroundLayer =
            el.parentElement === clip.node &&
            clip.node.classList.contains('z-0') &&
            clip.node.classList.contains('pointer-events-none') &&
            (clip.cs.overflowX === 'hidden' || clip.cs.overflowX === 'clip' ||
              clip.cs.overflowY === 'hidden' || clip.cs.overflowY === 'clip') &&
            el.classList.contains('h-full') &&
            el.classList.contains('w-full');
          const isSentenceCollapse = /ok-sentence-collapse/.test(cls) || Boolean(el.closest('.ok-sentence-collapse'));
          // 「truncate」（overflow:hidden + text-overflow:ellipsis）是**有意截断**，不是布局缺陷 ——
          // 被截断行内的子元素天然超出祖先 padding box，判红就是假阳性（陷阱①同源）。
          const isTruncation = clip.cs.textOverflow === 'ellipsis' || cs.textOverflow === 'ellipsis';
          if (isBackgroundLayer) {
            expectedClips.push({ ...row, kind: '背景装饰层 scale(1.08) 自裁 = 预期' });
          } else if (isSentenceCollapse) {
            expectedClips.push({ ...row, kind: 'ok-sentence-collapse 折叠态 = 预期' });
          } else if (isTruncation) {
            expectedClips.push({ ...row, by: row.by + ' (truncate)', kind: 'truncate 有意截断' });
          } else {
            hardClips.push(row);
          }
        }
      }
    }

    // ── ④ 被挤压（M1/M2/M3）──
    // M1：固定 px 宽（class w-[NNNpx] / 内联 style）且 shrink-0 的列，看它的**兄弟**是否装不下内容。
    const fixedPx = /(?:^|\\s)w-\\[\\d+(?:\\.\\d+)?px\\](?:\\s|$)/.test(cls) ||
      /(^|;|\\s)width:\\s*\\d+(?:\\.\\d+)?px/.test(el.getAttribute('style') || '');
    if (fixedPx && cs.flexShrink === '0' && rect.width >= 120 && el.parentElement) {
      for (const sib of el.parentElement.children) {
        if (sib === el) continue;
        const sibCs = getComputedStyle(sib);
        if (sibCs.display === 'none' || sibCs.overflowX !== 'visible') continue; // 截断/滚动兜底 ⇒ 非挤压
        if (sib.scrollWidth - sib.getBoundingClientRect().width > TOL + 1) {
          squeezed.push({ ...desc(sib), mechanism: 'M1', cause: desc(el).el });
        }
      }
    }
    // M2：grid 容器内容装不下（scrollWidth 超自身）。读实测值，不按 class 猜轨道类型。
    if (cs.display === 'grid' && cs.overflowX === 'visible' && el.scrollWidth - el.clientWidth > TOL + 1 && el.clientWidth > 0) {
      squeezed.push({ ...desc(el), mechanism: 'M2' });
    }
    // M3：nowrap 溢出且被 hidden 祖先裁住（truncate 是 overflow:hidden + ellipsis，不在此列：
    // 它的 overflowX 非 visible，且属于有意截断）。
    if (cs.whiteSpace === 'nowrap' && cs.overflowX === 'visible' && el.scrollWidth - el.clientWidth > TOL + 1 && el.clientWidth > 0) {
      const clipX = nearestClipAncestor(el);
      if (clipX && (clipX.cs.overflowX === 'hidden' || clipX.cs.overflowX === 'clip')) {
        squeezed.push({ ...desc(el), mechanism: 'M3' });
      }
    }
  }

  // ── ② 交互元素被遮挡 ──
  // 陷阱②：播放面板 fixed inset-0 有意盖住全页 = 设计如此 ⇒ 面板开着时只扫面板内部。
  const overlay = document.querySelector('body > div.fixed.inset-0');
  const scope = overlay || document.body;
  const occluded = [];
  let occlusionOffscreen = 0;
  /**
   * 可见交集 = 元素 rect ∩ 视口 ∩ 全部裁剪/滚动祖先的 client rect（border box 去边框）。
   * 陷阱①（滚动出屏 ≠ 被遮挡）：列表行滚出滚动容器可视区后，其 rect 中心的**屏幕位置**
   * 被 fixed 底栏（footer.h-[84px] / .ok-progress / .ok-player-controls）占据，
   * elementFromPoint 必然命中无关子树 —— 首轮 44 条误报全部由此而来。
   * 返回 null = 完全不可见。
   */
  const visibleIntersection = (el, rect) => {
    let left = Math.max(rect.left, 0);
    let top = Math.max(rect.top, 0);
    let right = Math.min(rect.right, viewport.w);
    let bottom = Math.min(rect.bottom, viewport.h);
    let node = el.parentElement;
    while (node && node !== doc && node !== document.body) {
      const nodeCs = getComputedStyle(node);
      if (nodeCs.overflowX !== 'visible' || nodeCs.overflowY !== 'visible') {
        const r = node.getBoundingClientRect();
        left = Math.max(left, r.left + num(nodeCs.borderLeftWidth));
        top = Math.max(top, r.top + num(nodeCs.borderTopWidth));
        right = Math.min(right, r.right - num(nodeCs.borderRightWidth));
        bottom = Math.min(bottom, r.bottom - num(nodeCs.borderBottomWidth));
        if (right <= left || bottom <= top) return null;
      }
      node = node.parentElement;
    }
    return right > left && bottom > top ? { left, top, right, bottom } : null;
  };
  const INTERACTIVE =
    'button, a[href], input, select, textarea, [role="button"], [role="tab"], [role="option"], [role="menuitem"], [role="switch"], [role="checkbox"]';
  for (const el of scope.querySelectorAll(INTERACTIVE)) {
    const cs = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    if (!isVisible(cs, rect)) continue; // opacity:0 的 hover-only 控件（chip 删除按钮）不算被遮挡
    if (cs.pointerEvents === 'none') continue;
    if (!inViewport(rect)) {
      occlusionOffscreen += 1;
      continue;
    }
    // 元素中心必须落在可见交集内才做 elementFromPoint；否则 = 滚动出屏，跳过（陷阱①）。
    const vis = visibleIntersection(el, rect);
    const cx = (rect.left + rect.right) / 2;
    const cy = (rect.top + rect.bottom) / 2;
    if (!vis || cx < vis.left || cx > vis.right || cy < vis.top || cy > vis.bottom) {
      occlusionOffscreen += 1;
      continue;
    }
    const hit = document.elementFromPoint(cx, cy);
    if (!hit) {
      occluded.push({ ...desc(el), hit: '(elementFromPoint 返回空)' });
      continue;
    }
    if (hit === el || el.contains(hit) || hit.contains(el)) continue; // 命中自己/自己的子树或祖先 ⇒ 未被遮挡
    occluded.push({ ...desc(el), hit: String(hit.tagName.toLowerCase() + '.' + String(hit.getAttribute('class') || '').slice(0, 60)) });
  }

  const mainText = (document.querySelector('main') || { textContent: '' }).textContent || '';
  const emptyState = /暂无歌曲|暂无数据|这个目录下没有歌|未找到|加载中/.test(mainText);
  return {
    tag: TAG,
    pageOverflow,
    hardClips,
    expectedClips,
    occluded,
    occlusionOffscreen,
    squeezed,
    emptyState,
    overlayOpen: Boolean(overlay),
    counts: { nodes: doc.querySelectorAll('body *').length, interactive: scope.querySelectorAll(INTERACTIVE).length }
  };
})()`;

// ── 主流程 ───────────────────────────────────────────────────────────────────
let mounted = false;
for (let attempt = 0; attempt < 40 && !mounted; attempt += 1) {
  try {
    mounted = await evaluate("Boolean(document.querySelector('aside'))");
  } catch {
    // 上下文还没回来
  }
  if (!mounted) await delay(250);
}
if (!mounted) {
  console.error('✖ 页面里找不到 `aside` —— 应用没挂载？');
  socket.close();
  process.exit(1);
}

// 进入时快照：路由 / 导航记忆 / 侧栏态 / 视口（AC0 收尾复原的对照物）。
const entry = await evaluate(
  `(() => ({
    hash: location.hash,
    nav: localStorage.getItem('okashi:desktop-nav'),
    sidebar: localStorage.getItem('okashi:sidebar-collapsed'),
    w: document.documentElement.clientWidth,
    h: document.documentElement.clientHeight,
    hidden: document.hidden
  }))()`
);
// 侧栏态进入基线：localStorage + DOM 实测宽度**双重确认**（DOM 取稳定读，避开过渡中间值）。
// 两者不一致时以 DOM 为准（ref 只在启动时读一次 localStorage，UI 真值 = 宽度），但如实提示 ——
// AC0 的收尾对照物就是这个基线。
const entrySidebarLs = entry.sidebar === 'true' ? true : entry.sidebar === 'false' ? false : null;
const entrySidebarDom = await readSidebarCollapsedSettled();
if (entrySidebarLs !== null && entrySidebarDom !== null && entrySidebarLs !== entrySidebarDom) {
  info(
    `⚠️ 进入时侧栏态 localStorage（${entrySidebarLs}）与 DOM 实测宽度（${entrySidebarDom}）不一致 —— ` +
      '以 DOM 为准（useAppNavigation.ts:53-54：ref 只在启动时读一次，watch 单向写回）。'
  );
}
const entrySidebarCollapsed = entrySidebarDom ?? entrySidebarLs;
console.log(
  `→ 基线：viewport ${entry.w}×${entry.h}  路由 ${entry.hash}  侧栏=${entrySidebarCollapsed ? '收起' : '展开'}` +
    `（localStorage=${entry.sidebar ?? '(无)'}）  document.hidden=${entry.hidden}\n`
);
if (entry.hidden) {
  info('⚠️ 窗口被遮挡（document.hidden=true）：本探针只读几何/computed style，不依赖产帧，结论仍有效。');
}
if (entry.w < TARGET_W || entry.h < TARGET_H) {
  info(
    `⚠️ 进入时 layout viewport（${entry.w}×${entry.h}）小于目标 ${TARGET_W}×${TARGET_H} —— ` +
      '窗口下限应保证这不会发生；override 仍会把 layout viewport 钉在目标值上。'
  );
}

/** 全部组合的扫描结果。 */
const scans = [];

try {
  await setViewport(TARGET_W, TARGET_H);
  const settled = await readSettledSize();
  if (!settled || Math.abs(settled.w - TARGET_W) > 1 || Math.abs(settled.h - TARGET_H) > 1) {
    check(
      `前置：layout viewport 已覆盖为 ${TARGET_W}×${TARGET_H}`,
      false,
      settled ? `实测 ${settled.w}×${settled.h}` : 'override 后回读失败'
    );
    throw new Error('viewport override 未生效，后续扫描无意义');
  }
  info(`layout viewport 已钉在 ${settled.w}×${settled.h}（dontSetVisibleSize:true，真实窗口不动）\n`);

  for (const route of ROUTES) {
    await gotoRoute(route);
    for (const collapsed of [true, false]) {
      const reached = await setSidebarCollapsed(collapsed);
      const tag = `${route} × 侧栏${collapsed ? '收起' : '展开'}`;
      if (!reached) {
        info(`⚠️ ${tag}：侧栏切换未到达目标态（3 轮点击后仍是另一态），本组合按实际状态扫描。`);
      }
      const scan = await evaluate(scanExpr(tag)).catch((error) => {
        info(`⚠️ ${tag} 扫描异常：${error.message}`);
        return null;
      });
      if (!scan) continue;
      scans.push(scan);
      info(
        `${tag}：裁剪 ${scan.hardClips.length}（预期 ${scan.expectedClips.length}）/ 遮挡 ${scan.occluded.length}` +
          `（滚动出屏跳过 ${scan.occlusionOffscreen}）` +
          ` / 页面溢出 x=${scan.pageOverflow.x} y=${scan.pageOverflow.y} / 挤压 ${scan.squeezed.length}` +
          `（节点 ${scan.counts.nodes}，交互元素 ${scan.counts.interactive}）` +
          (scan.emptyState ? '  [空态]' : '') +
          (scan.overlayOpen ? '  [播放面板开着：遮挡扫描已收窄到面板内部]' : '')
      );
    }
  }

  // ── 汇总断言（每类一条，detail 列出前几条命中）──
  const flatten = (pick) => scans.flatMap((scan) => pick(scan).map((row) => ({ ...row })));
  const fmt = (rows, limit = 6) =>
    rows.length === 0
      ? '0 命中'
      : rows
          .slice(0, limit)
          .map(
            (r) =>
              `[${r.tag}] ${r.el}${r.kind ? ` {${r.kind}}` : ''}${r.mechanism ? ` (${r.mechanism}${r.cause ? ` ← ${r.cause}` : ''})` : ''}${r.hit ? ` 被 ${r.hit} 盖住` : ''}${r.by ? ` 裁于 .${r.by.split(/\s+/).slice(-2).join('.')}` : ''}`
          )
          .join(' | ') + (rows.length > limit ? ` …共 ${rows.length} 条` : '');

  const hardClips = flatten((s) => s.hardClips);
  const expectedClips = flatten((s) => s.expectedClips);
  const occluded = flatten((s) => s.occluded);
  const squeezed = flatten((s) => s.squeezed);
  const overflow = scans.filter((s) => s.pageOverflow.x > 1 || s.pageOverflow.y > 1);

  check(
    `① 硬裁剪 = 0（${scans.length} 个组合；最近裁剪祖先 hidden/clip 且超出其 padding box，auto/scroll 放行）`,
    hardClips.length === 0,
    fmt(hardClips)
  );
  if (expectedClips.length > 0) {
    const kinds = [...new Set(expectedClips.map((r) => r.kind).filter(Boolean))];
    info(
      `① 预期裁剪（归类报告，不判红）：共 ${expectedClips.length} 条，归类：${kinds.join('；') || '(未标注)'}。样例：${fmt(expectedClips, 3)} —— 见 research §1 与文件头 ①。`
    );
  }
  const offscreenTotal = scans.reduce((sum, s) => sum + (s.occlusionOffscreen ?? 0), 0);
  check(
    `② 交互元素被遮挡 = 0（元素中心落在「rect ∩ 视口 ∩ 全部裁剪/滚动祖先 client rect」的可见交集内才做 elementFromPoint，命中无关子树才判；滚动出屏跳过 ${offscreenTotal} 条；播放面板开着时范围收窄到面板内部）`,
    occluded.length === 0,
    fmt(occluded)
  );
  check(
    `③ 页面级溢出 = 0（documentElement 的 scrollWidth/scrollHeight 不超 clientWidth/clientHeight）`,
    overflow.length === 0,
    overflow.length === 0
      ? `${scans.length} 个组合均无溢出`
      : overflow.map((s) => `[${s.tag}] x=${s.pageOverflow.x} y=${s.pageOverflow.y}`).join(' | ')
  );
  check(
    `④ 被挤压 = 0（M1 固定 shrink-0 列的兄弟 / M2 grid 装不下 / M3 nowrap 被 hidden 裁住）`,
    squeezed.length === 0,
    fmt(squeezed)
  );

  // 空库容忍：有数据态覆盖不了时如实标注（不计失败，但必须显眼）。
  const emptyRoutes = [...new Set(scans.filter((s) => s.emptyState).map((s) => s.tag.split(' × ')[0]))];
  if (emptyRoutes.length > 0) {
    skip(
      '⑤ 有数据态覆盖（依赖用户曲库，探针不造数据）',
      `以下路由扫描时呈空态，数据态未系统性覆盖：${emptyRoutes.join('、')}。配置曲库后重跑可补上（research §1 的已知盲区）。`
    );
  } else {
    info('⑤ 各路由均检测到数据态内容（曲库非空），有数据态已随本轮扫描覆盖。');
  }
} catch (error) {
  check('扫描流程', false, String((error && error.message) || error));
} finally {
  // ── 收尾复原（本身就是断言，口径同 probe-35 的 AC0）──────────────────────
  await send('Emulation.clearDeviceMetricsOverride').catch(() => {});
  const restoredSize = await readSettledSize();
  // 复原路由 + 导航记忆 + 侧栏态。hash 复原会触发 router.afterEach 把导航记忆写回，
  // 边角（进入时无 hash / 记忆值不符）用快照显式兜底。
  await evaluate(
    `(() => {
      location.hash = ${JSON.stringify(entry.hash || '#/')};
      const nav = ${JSON.stringify(entry.nav ?? null)};
      if (nav !== null && localStorage.getItem('okashi:desktop-nav') !== nav) {
        localStorage.setItem('okashi:desktop-nav', nav);
      }
    })()`
  );
  await delay(400);
  // 侧栏复原：**逆着扫描时的切换机制走 UI 按钮**（setSidebarCollapsed 内部点标题栏
  // 「收起/展开侧边栏」按钮，收敛式重试；直接写 localStorage Vue 感知不到，见文件头 ⚠️）。
  if (entrySidebarCollapsed !== null) {
    const restored = await setSidebarCollapsed(entrySidebarCollapsed);
    if (!restored) {
      info('⚠️ 侧栏态复原失败：3 轮 UI 按钮点击后仍未到达进入时的状态 —— AC0 将如实判红。');
    }
  }
  const after = await evaluate(
    `(() => ({
      hash: location.hash,
      nav: localStorage.getItem('okashi:desktop-nav'),
      sidebar: localStorage.getItem('okashi:sidebar-collapsed'),
      w: document.documentElement.clientWidth,
      h: document.documentElement.clientHeight
    }))()`
  );
  const afterSidebarCollapsed = await readSidebarCollapsedSettled();
  const sizeOk =
    Boolean(restoredSize) && Math.abs(restoredSize.w - entry.w) <= 1 && Math.abs(restoredSize.h - entry.h) <= 1;
  // 侧栏断言保持严格：DOM 宽度必须回到进入基线；若进入时 localStorage 与 DOM 本就一致，
  // 结束时 localStorage 也必须一致（切换走 useAppNavigation 的 watch，会自动写回）。
  const sidebarDomOk = entrySidebarCollapsed === null || afterSidebarCollapsed === entrySidebarCollapsed;
  const sidebarLsOk =
    entrySidebarLs === null ||
    (entrySidebarDom !== null && entrySidebarLs !== entrySidebarDom) ||
    after?.sidebar === entry.sidebar;
  const stateOk =
    String(after?.hash ?? '') === String(entry.hash || '#/') &&
    (entry.nav === null || after?.nav === entry.nav) &&
    sidebarDomOk &&
    sidebarLsOk;
  check(
    'AC0 探针不残留：viewport / 路由 / 导航记忆 / 侧栏态都复原成进入时的值',
    sizeOk && stateOk,
    `viewport 进入 ${entry.w}×${entry.h} → 结束 ${restoredSize ? `${restoredSize.w}×${restoredSize.h}` : '回读失败'}；` +
      `路由 ${entry.hash || '(空)'} → ${after?.hash}；` +
      `侧栏 ${entrySidebarCollapsed} → ${afterSidebarCollapsed}（localStorage ${entry.sidebar ?? '(无)'} → ${after?.sidebar ?? '(无)'}）`
  );
}

// ── 汇总 ────────────────────────────────────────────────────────────────────
const failed = results.filter((r) => !r.ok);
const skipped = results.filter((r) => r.skipped);
const passed = results.length - failed.length - skipped.length;
console.log(
  `\n${failed.length === 0 ? '✔ 全部通过' : `✖ ${failed.length} 项失败`}（共 ${results.length} 项` +
    (skipped.length > 0 ? `：${passed} 通过 / ${skipped.length} 跳过` : '') +
    '）'
);
if (failed.length === 0 && skipped.length === 0) {
  info('结论：900×700 下未复现任何布局缺陷（与 2026-09-23 首次取证一致）—— 按 R7 的证据门控，不做任何布局改动。');
}
for (const row of skipped) console.log(`  ⏭ ${row.name}`);
for (const row of failed) console.log(`  ✖ ${row.name}`);

socket.close();
process.exit(failed.length === 0 ? 0 : 1);
