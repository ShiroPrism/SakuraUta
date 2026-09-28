/**
 * 实机探针：0.35.0「窗口缩放平滑」的验收证据。
 *
 * 为什么需要它：本版改的是 `SidebarNav.vue`（`.vue`）与主进程窗口配置，两道门禁**都看不见**
 * 这类问题 —— `pnpm typecheck` 只认 `.ts`，`electron-vite build` 同样不检查 `.vue`，
 * 而「窗口尺寸变化时外壳有没有同帧跟随」根本不是静态可判的性质。
 * 所以只能 attach 到**用户交互式终端里跑着的 dev 实例**（`127.0.0.1:9222`）自取真值。
 *
 * 覆盖：
 *   AC1  改视口后**同一 tick** 读到的 `aside.getBoundingClientRect().height` 与
 *        `documentElement.clientHeight` 差 ≤ 1px（口径见下）
 *   AC1-b `aside` 的 `transition-property` 不含 `height` / `all`
 *   AC2  `body *` 中不存在 duration 非 0 的 `transition-property: all`；
 *        会被窗口尺寸驱动的几何属性过渡只允许 `DESIGN.md §6` 已登记的例外（例外 1 / 2 / 3 / 4，见 AC2-b）
 *   AC3  窗口底色跟随主题：IPC 回读的「主进程真值」== 主题底色；非法入参被白名单挡下
 *   AC4  拖拽语义：连续多次**相邻**尺寸变化，每次变化后几何即等于目标（无中间值）
 *   AC5-a 根容器的「过渡窗口」是**非破坏性**的：挂上 `ok-shell-easing` 才声明 `width`+`height` 过渡，
 *         摘掉后不再声明（⇒ 拖拽路径天然无过渡）。读的是 computed style，不触发任何窗口动作。
 *   AC5-b 接线验证：点**真实标题栏按钮**之后，根容器**确实**被挂上 `ok-shell-easing`
 *         （`MutationObserver` 观察 class 属性）⇒ 证明 composable 真的被**离散事件**驱动，
 *         而不是只写了一个永远不会挂上的 CSS 类。它还要求「点击后**两个微任务内**类已挂上」
 *         （`preArmed`）⇒ 证明 `armShellEasing()` 确实**抢在事件路径之前**（事件要一次 IPC 往返，
 *         结构上不可能在微任务内到达）—— 见 ADR-0036 已知债 §5 / `DESIGN.md §6` 例外 4 边界⑤。
 *         ⚠️ 该判据要求**点击前该类缺席**（否则会读到上一次跳变的残留类 ⇒ 假绿）。
 *         ⚠️ **默认【跳过】本条**（见下），只有加 `--window-toggle` 才跑。
 *   AC6  `#/gojuuon` **全页**过渡扫描（09-28 任务 R5）：页面内不存在 duration 非 0 的
 *        `transition-property: all`；不存在「元素宽度依赖视口（flex-grow>0 / 百分比宽）且带
 *        非 0 duration 的 width/height 过渡」的元素。历史病灶正是本路由的 `AccordionTrigger`
 *        （`flex-1` + `transition-all` ⇒ 窗口缩放时宽度被 150ms 缓动拖尾）。
 *        ⚠️ 本条会**临时导航**到 `#/gojuuon` 并点击第一个五十音格（让词卡手风琴真的渲染进 DOM，
 *        否则扫描覆盖不到 trigger）；收尾把 hash 与 localStorage 的导航记忆复原成进入时的值
 *        （`AC6-c` 断言保证）—— 文件头「不碰 hash / localStorage」的承诺对 AC6 豁免这一条。
 *
 * ⚠️ 为什么 AC5-b 默认不跑（2026-09-24 复核新增，实测非推断）：
 * 它会**真的**最大化 / 还原用户的窗口 —— 主进程真值（`BrowserWindow.getBounds()`）实测：
 * `{x:132,y:11,1092×731, max:false}` → **`{x:-7,y:-7,1552×840, content 1536×824, max:true}`** → 400ms 后
 * 原样复原。窗口**外框确实被改过再复原**（含焦点/前台闪烁），这对「日常随手跑的回归网」是不可接受的
 * 环境扰动；且窗口被遮挡（`document.hidden=true`）时，渲染层**不会把视口回落**，页面会长时间停留在
 * 最大化尺寸的几何上（实测：跑完若干分钟后页面仍读到 `1536×751`，而主进程真值早已是 `1092×731`）
 * —— 后续任何读几何的人/脚本都会拿到错的数。⇒ 破坏性的一步改为**显式开关**，
 * 默认只跑非破坏性的 AC5-a（它覆盖 prd 的 AC5 判据：挂类才声明过渡 / 不带类无过渡）。
 *
 * ⚠️ `windowMaximize` 是 **toggle** 语义（主进程按自己的 `isMaximized()` 决定 maximize / unmaximize）：
 * AC5-b 会在 `try/finally` 里切回**进入时**的状态，并把「状态已复原」计入本条的判定。
 * 它在调用前会先摘掉 emulation，让 OS 侧在干净窗口上做最大化 / 还原。
 * ⚠️ **已知边界**：本探针**不能**从页面内判定"真实窗口外框有没有被改过" —— `outerWidth/outerHeight`
 * 在本机 Electron 42 上返回过垃圾值（实测 `160×28`，随后又变回 `1106×738`），而窗口被遮挡时
 * 页面视口又不回落（见上）。所以 AC5-b 只硬判「类出现过 + 最大化**状态**已复原」，几何一层只如实报告。
 * （复核时用主进程 inspector 独立读 `getBounds()` 证实了「确实最大化过、400ms 后原样复原」；
 * 那是**外部手段**，不在本探针的判定范围内。）
 *
 * ── 测量机制（一个 CDP 方法 + 一个采样口径）────────────────────────────────────
 * 视口驱动用 `Emulation.setDeviceMetricsOverride` 改 **layout viewport**，`100vw/100vh` 随之变化。
 * ⚠️ 别用 `window.resizeTo()` —— 实测调用后 `innerWidth` 不变（research §4）。
 *
 * **最终选定的口径：`setDeviceMetricsOverride` 的响应回来后，同一 tick 发一次 `Runtime.evaluate`，
 * 取表达式第一条语句的同步读（`immediate`）作为主判据。**
 *   - 为什么不是 `await delay(200)` 之后再读：那时过渡早跑完，断言**恒真**、什么都抓不住。
 *     实测（对拍，见 research/probe-对拍记录.md）：旧代码下 `immediate` 读到
 *     `aside=703.20 / client=943`（差 239.8px，红），而 `setTimeout(40)` 之后读到终值（绿）
 *     —— 「等一小会」就足以把缺陷洗掉，只有同一 tick 的读是有效的。
 *   - 为什么**不**以 `requestAnimationFrame` 的第一帧为主判据：本探针要能跑在
 *     **被遮挡/最小化的窗口**上，而 Chromium 对 `document.hidden === true` 的页面
 *     **完全不产帧**（实测 1.28s 内 0 帧），rAF 回调根本不触发，`getAnimations()` 里那条
 *     `height` 过渡会**冻在 currentTime = 0**。同一 tick 的同步读不依赖帧产出，是唯一在
 *     「窗口可见」与「窗口被遮挡」两种环境下都成立的口径（`getBoundingClientRect()` 自身
 *     会强制 style/layout flush，过渡就在这次 flush 里被启动，读到的即过渡的起始值）。
 *   - `firstFrame`（rAF 第一帧）仍然采一份：**帧真的产出了**（`frames > 0`）时作为**附加判据**
 *     一起断言；帧没产出时只打印一行环境提示，不参与判定。
 *
 * 用法：
 *   pnpm probe:window-resize                     # 默认：非破坏性（12 项 + AC5-b 跳过）
 *   pnpm probe:window-resize -- --window-toggle   # 额外跑 AC5-b：**会真的最大化 / 还原用户的窗口**
 *   node scripts/probe-35-window-resize.mjs --port 9222 --host 127.0.0.1
 *
 * 前置：dev 应用已启动。**本探针默认不改用户的任何状态**（不碰 localStorage / hash / 主题，
 * 也**不**动真实窗口；唯一例外是 AC6 —— 它临时切到 `#/gojuuon`、点一个五十音格，跑完复原，
 * 复原本身也是断言 `AC6-c`）；结束时把 layout viewport 还原成进入时的尺寸（`AC0` 断言保证）。
 * 唯一会真的动窗口的是 `--window-toggle` 下的 AC5-b（见上）。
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

/** 主题 → 窗口底色。与 `useAppearance.ts` 的常量表、`App.vue` 的 `--ok-base` 是同一份事实。 */
const THEME_BASE = { light: '#fafafa', dark: '#111113' };

/**
 * 归一化 `getBackgroundColor()` 的回读值：不同 Electron 版本可能返回 `#RRGGBB` 或 `#RRGGBBAA`，
 * 后者在全不透明时把尾部 `ff` 去掉再比（否则 0.35.0 的实现会被判成错的）。
 */
const normalizeHex = (value) => {
  const text = String(value ?? '')
    .trim()
    .toLowerCase();
  if (/^#[0-9a-f]{8}$/.test(text) && text.endsWith('ff')) return text.slice(0, 7);
  return text;
};

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: Boolean(ok), detail, skipped: false });
  console.log(`${ok ? '✔' : '✖'} ${name}${detail ? `  — ${detail}` : ''}`);
};
/** 跳过（**不计失败**，但必须显眼 —— 跳过项和通过项在汇总里分开计数）。 */
const skip = (name, detail) => {
  results.push({ name, ok: true, detail, skipped: true });
  console.log(`⏭ ${name}${detail ? `  — ${detail}` : ''}`);
};
const info = (text) => console.log(`ⓘ ${text}`);

/**
 * `--window-toggle`：显式允许探针**真的**最大化 / 还原用户的窗口（= 跑 AC5-b）。
 * 默认不跑：那一步会改变窗口外框、抢前台，且窗口被遮挡时页面视口不会回落（见文件头）。
 */
const allowWindowToggle = argv.includes('--window-toggle');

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

// ── 几何读取 / 采样 ─────────────────────────────────────────────────────────
/** 读外壳与视口的几何 + `aside` 的过渡声明。 */
const READ_GEO = `(() => {
  const aside = document.querySelector('aside');
  const cs = aside ? getComputedStyle(aside) : null;
  return {
    asideH: aside ? aside.getBoundingClientRect().height : null,
    asideW: aside ? aside.getBoundingClientRect().width : null,
    clientH: document.documentElement.clientHeight,
    clientW: document.documentElement.clientWidth,
    innerH: window.innerHeight,
    transitionProperty: cs ? cs.transitionProperty : null,
    transitionDuration: cs ? cs.transitionDuration : null
  };
})()`;

/**
 * ⚠️ 本表达式里**不得出现任何 sleep 之后再读的采样**：一 sleep 过渡就跑完、断言恒真。
 * `immediate` 是同一 tick 的同步首读 = **主判据**；`firstFrame` 是 rAF 第一帧的读，
 * 只在 `frames > 0`（帧真的产出了）时作为附加判据。`setTimeout(50)` 只是兜底，
 * 保证窗口被遮挡（无帧）时表达式仍然会返回。
 */
const SAMPLE_AFTER_RESIZE = `(async () => {
  const read = () => ${READ_GEO};
  const immediate = read();
  let firstFrame = null;
  let frames = 0;
  await new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      firstFrame = read();
      resolve();
    };
    const tick = () => {
      frames += 1;
      if (frames < 2) requestAnimationFrame(tick);
      else finish();
    };
    requestAnimationFrame(tick);
    setTimeout(finish, 50);
  });
  return { immediate, firstFrame, frames: frames > 0 ? frames : 0 };
})()`;

/**
 * 改 **layout viewport**（`100vw/100vh` 随之变化），不动真实窗口尺寸。
 *
 * ⚠️ `dontSetVisibleSize: true` 是**必须**的：不带它时本机 Electron（42）会**真的把窗口 resize 成
 * 被模拟的尺寸**，而 `clearDeviceMetricsOverride` 又把它还原成「启用 emulation 那一刻记录下来的尺寸」，
 * 于是探针会把用户的窗口留在被改过的尺寸上（实测：进入时 703，跑完变成 943，肉眼可见）。
 * 加上之后只覆盖 layout viewport，窗口本身不动，`clear` 干净地落回窗口真实尺寸
 * （实测 943 → clear → 703，稳定）。详见 research/probe-对拍记录.md §3.3。
 */
const setViewport = (width, height) =>
  send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 0,
    mobile: false,
    dontSetVisibleSize: true
  });

/**
 * 轮询到「连续两次读到同一个尺寸」为止 —— Emulation 的生效/还原是**异步**的，
 * 单次读（哪怕是 300ms 后）可能落在中间态上（实测过一次 +360ms 读到 703、随后稳定在 943）。
 * 最多等 ~2.4s；读不到就返回 null，由调用方判失败。
 */
const readSettledGeo = async () => {
  let previous = null;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await delay(300);
    const geo = await evaluate(READ_GEO).catch(() => null);
    if (!geo) return null;
    if (previous && Math.abs(previous.clientH - geo.clientH) <= 1 && Math.abs(previous.clientW - geo.clientW) <= 1) {
      return geo;
    }
    previous = geo;
  }
  return previous;
};

// ── AC2 的静态扫描 ──────────────────────────────────────────────────────────
/**
 * 会被**窗口尺寸驱动**的几何属性。
 *
 * ⚠️ `all` 必须**显式**列进来当作本集合的超集：按 `/width|height/` 扫属性名匹配不到字符串
 * `"all"`，0.34 的手写脚本就是这么漏掉根因的（research §1）。
 *
 * ⚠️ 为什么**不**把 `width` / `max-width` 纳入硬判失败：侧栏折叠（design.md §2）正是靠它们做动画的
 * （`w-[71px] ↔ w-[220px]`、标签 `max-width: 0 ↔ 140px/150px`）。它们是**折叠状态驱动**的
 * 固定 px 值，窗口缩放时求值不变，因此不属于本条要抓的「随视口变化的几何」缺陷类 ——
 * 把它们纳入会让本次按 design.md §2 收窄出来的 `transition-[width]` 被自己判红。
 * 外壳是否**横向**跟手由 AC1 / AC4 的**实测几何**覆盖（行为判据优于属性名单）。
 * ⚠️ **它们不是"漏登记的债"**：`aside` 的 `width` 与两处标签的 `max-width` / `opacity` 已由
 * `DESIGN.md §6` **例外 3（侧栏折叠）** 登记（ADR-0036），所以下面用 `REGISTERED_EXCEPTIONS`
 * 把命中**按例外归类**，而不是丢进「透明报告」—— 后者会读成"还没人管的违规"。
 *
 * ⚠️ AC2-a（`all`）**只对外壳链路硬判**，全 `body` 的其余命中只作透明报告。
 * 理由：本探针是回归网，不能因为**与 R1 无关的既存写法**在任何路由上变红。
 * `transition-property: all` 只有在元素的尺寸**会被窗口驱动**时才是本条的缺陷类；
 * 外壳链路（根 → 第二层 → 主标题栏 / `aside` / 右侧主列 / `main` / 底栏）正是被窗口驱动的那一串。
 * 历史上仓库里另有 `components/ui/button/index.ts` 与 `components/ui/accordion/AccordionTrigger.vue`
 * 带 `transition-all`（同一反模式的既存债）—— 09-28 任务已把它们收窄为显式属性列表，
 * `allHitsOther` 正常应**恒为空**；保留这条「只报告不判红」的通道，是为了让探针不因与外壳链路
 * 无关的写法在任何路由上假红，五十音页的全页硬判由下面的 AC6 承接。
 *
 * ⚠️ 主标题栏（`[data-testid="custom-title-bar"]`）**必须**在锚点里：它是**有可见表面**的
 * 外壳 chrome（`bg-[--ok-surface-1]`，宽度跟右主列）。实测（2026-09-23 复核）—— 把
 * `transition-property: all` 注入到 `main` 会命中，注入到主标题栏则**不命中**；
 * 后者在窗口横向缩放时会让标题栏表面滞后于窗口边缘，正是 R1 的缺陷类，不能不抓。
 * 同理**不含**的：底栏的 84px 占位（空元素、无可见表面）、`main` 内的深层层级
 * （View 内容、shadcn 原语 —— 纳入会在其他路由假红）。
 */
const AC2_SCAN = `(() => {
  const LAYOUT = [
    'all',
    'height',
    'min-height',
    'max-height',
    'block-size',
    'min-block-size',
    'max-block-size',
    'grid-template-rows',
    'grid-template-columns'
  ];
  /**
   * 未被硬判据覆盖、但仍需**透明报告**的属性。
   * ⚠️ width / max-width 留在本表里的原因：ok-progress__thumb 也声明了 width / height 过渡
   * （值恒定、实际不会变），把它们整体移出本表会让那几处**静默消失**。侧栏折叠那三处不会落到这里
   * —— 它们在 REGISTERED_EXCEPTIONS（例外 3）就已归类（归类判断在本表之前），所以这里是"真·无人管"的剩余面。
   */
  const REPORT_ONLY = [
    'width',
    'max-width',
    'min-width',
    'font-size',
    'line-height',
    'gap',
    'row-gap',
    'column-gap',
    'margin-top'
  ];
  /**
   * **已登记的例外**（DESIGN.md §6 四条例外里，本扫描能遇到的三条）—— 命中即归类，不计失败。
   *
   * ⚠️ 这里的每一条都必须能在 DESIGN.md §6 找到同名例外 + 边界判据；**不要**往里加"先放着"的条目
   * （那会把"例外"变成"豁免名单"，正是 0.35.0 要治的 transition-all 病的温床）。
   */
  const REGISTERED_EXCEPTIONS = [
    {
      // 例外 1：底栏顶边进度条 2→5→7px 的 height。元素 absolute 且无内容，不触发兄弟重排。
      id: '例外 1 底栏顶边进度条 height',
      match: (el, prop, cls) => /ok-progress/.test(cls) && prop === 'height'
    },
    {
      // 例外 2：disclosure 型开合（仅分词面板「查看/隐藏原句」控件）。边界④要求 overflow 锁定重排。
      id: '例外 2 disclosure 开合 grid-template-rows',
      match: (el, prop, cls) => /ok-sentence-collapse/.test(cls) && prop === 'grid-template-rows'
    },
    {
      /**
       * 例外 3（0.35.0 新增）：侧栏折叠 —— aside 的 width、标签的 max-width / opacity。
       * 判据与例外 2 同源（布局变化**就是**语义），但例外 2 的边界③（把重排锁在该面板的滚动容器内）
       * 对侧栏**不成立**（它必然推动整个内容区），故 §6 单列一条。
       * 它的硬边界是：**只随折叠状态变化、不得随窗口尺寸变化** ⇒ 一旦这里的属性出现 height / all，
       * 本条不覆盖它（height / all 由上面的 LAYOUT 硬判抓，AC1 / AC4 再用几何复核）。
       */
      id: '例外 3 侧栏折叠（aside 的 width / 标签的 max-width）',
      match: (el, prop) => (prop === 'width' || prop === 'max-width') && el.closest('aside') !== null
    },
    {
      /**
       * 例外 4（0.35.0 新增）：窗口的**离散**尺寸跳变（最大化 / 还原 / 全屏切换）在根容器上的
       * width / height 过渡。类只在过渡窗口内挂着，正常情况下本扫描（窗口外）遇不到它；
       * 但 AC5-a 会手动挂一次、AC5-b 依赖真实事件开窗 —— 登记进来是为了让「扫描恰好在过渡窗口内」
       * 不产生假红，而不是为了让常驻声明合法（常驻声明正是 ADR-0036 决策 4 要排除的东西）。
       */
      id: '例外 4 窗口离散尺寸跳变（根容器 ok-shell-easing）',
      match: (el, prop, cls) => cls.includes('ok-shell-easing') && (prop === 'width' || prop === 'height')
    }
  ];
  const toMs = (value) => {
    const trimmed = String(value).trim();
    const n = parseFloat(trimmed);
    if (!Number.isFinite(n)) return 0;
    return trimmed.endsWith('ms') ? n : n * 1000;
  };
  /**
   * 外壳链路：从每个「会被窗口尺寸驱动」的锚点向上取祖先、向下取直接子级。
   * 这一串就是 R1 里必须同帧收敛的集合（含**有可见表面的**主标题栏，理由见文件上方注释）。
   */
  const shell = new Set();
  for (const anchor of [
    document.querySelector('#app > div'),
    document.querySelector('#app > div > div.relative.z-10'),
    document.querySelector('[data-testid="custom-title-bar"]'),
    document.querySelector('aside'),
    document.querySelector('main'),
    document.querySelector('footer.fixed')
  ]) {
    if (!anchor) continue;
    let el = anchor;
    for (let depth = 0; el && depth < 12; el = el.parentElement, depth += 1) shell.add(el);
    for (const child of anchor.children) shell.add(child);
  }
  const allHits = [];      // 外壳链路内的 all —— 硬判失败
  const allHitsOther = []; // 其余位置的 all —— 只报告
  const layoutHits = [];
  const reportOnly = [];
  const registered = [];   // 命中已登记例外的条目（归类报告，不计失败）
  for (const el of document.body.querySelectorAll('*')) {
    const cs = getComputedStyle(el);
    const props = cs.transitionProperty.split(',').map((s) => s.trim());
    const durs = cs.transitionDuration.split(',').map(toMs);
    const cls = el.getAttribute('class') || ''; // 用 getAttribute：SVG 元素的 className 是 SVGAnimatedString，不是字符串
    props.forEach((prop, index) => {
      // duration < 1ms 视为 0：prefers-reduced-motion 下 token 被改成 0.01ms 作「归零哨兵」。
      if ((durs[index % durs.length] ?? 0) < 1) return;
      const desc = { tag: el.tagName, cls: cls.slice(0, 90), prop, inShell: shell.has(el) };
      if (prop === 'all') {
        // ⚠️ all 一律先当硬判处理：它是「布局属性超集」，任何例外（含例外 1~4）都不覆盖它。
        (shell.has(el) ? allHits : allHitsOther).push(desc);
        return;
      }
      const exception = REGISTERED_EXCEPTIONS.find((item) => item.match(el, prop, cls));
      if (exception) {
        registered.push({ ...desc, exception: exception.id });
        return;
      }
      if (LAYOUT.includes(prop)) {
        layoutHits.push(desc);
        return;
      }
      if (REPORT_ONLY.includes(prop)) reportOnly.push(desc);
    });
  }
  return { allHits, allHitsOther, layoutHits, reportOnly, registered, shellSize: shell.size };
})()`;

const describe = (rows, limit = 4) =>
  rows
    .slice(0, limit)
    .map((r) => `${r.tag}.${r.cls.split(/\s+/).slice(-2).join('.')}[${r.prop}]`)
    .join(' | ') + (rows.length > limit ? ` …共 ${rows.length} 条` : '');

// ── AC5 用的读值 / 判据 ─────────────────────────────────────────────────────
/**
 * **页面读到的窗口几何**：`innerWidth/innerHeight` + `outerWidth/outerHeight`（**都仅供打印**）。
 *
 * ⚠️ 只在**没有** `Emulation` 覆盖时读才有意义（覆盖会把 inner 改成被模拟的尺寸）；
 * 本探针的真实读取都在没有覆盖的时刻（进入时未启用；AC5 前 / 收尾 `clear` 之后）。
 *
 * ⚠️ 两条**已实测**的不可信来源 —— 所以这两个值**都不作判据**，只打印：
 * 1. `outer*` 在本机 Electron 42 会返回垃圾值（实测 `160×28`，随后又变回 `1106×738`），
 *    而且真实最大化 → 还原时它**前后不变**；
 * 2. `inner*` 在窗口被遮挡（`document.hidden=true`）时**不会回落**：AC5-b 的真实最大化跑完后，
 *    窗口外框早已复原（独立用主进程 inspector 读 `BrowserWindow.getBounds()` 证实），
 *    而页面内 `inner*` 仍长时间停在最大化尺寸（实测数分钟）—— 这是渲染层视口没刷新，
 *    **不是窗口残留**。上一版把这一层解释成「docked DevTools 面板收起」，只解释了高度、
 *    解释不了宽度（`1536` 是最大化宽度），原因诊断错了，已改正（见 research 对拍记录 §9）。
 * ⇒ `AC0` 只判「layout viewport 可复位」（这条本来就能判定）；真实外框是否被改过，
 * 默认运行根本不会碰它，`--window-toggle` 那次需人工看一眼（探针内判不了）。
 */
const READ_REAL_WINDOW = `(() => ({
  innerW: window.innerWidth,
  innerH: window.innerHeight,
  outerW: window.outerWidth,
  outerH: window.outerHeight
}))()`;

/** 内容区是否一致（1px 容差：DPI 取整）—— **只用于报告**，不作判据（见上）。 */
const sameContentBox = (a, b) =>
  Boolean(a) && Boolean(b) && Math.abs(a.innerW - b.innerW) <= 1 && Math.abs(a.innerH - b.innerH) <= 1;

/** 读根容器的过渡声明 + 类是否在（AC5-a）。只读 computed style，不触发任何窗口动作。 */
const READ_ROOT_TRANSITION = `(() => {
  const root = document.querySelector('.okashi-theme');
  if (!root) return null;
  const cs = getComputedStyle(root);
  return {
    transitionProperty: cs.transitionProperty,
    transitionDuration: cs.transitionDuration,
    hasClass: root.classList.contains('ok-shell-easing')
  };
})()`;

/** CSS 时长 → ms（`0.2s` / `200ms`）。 */
const cssDurationToMs = (value) => {
  const text = String(value ?? '').trim();
  const n = Number.parseFloat(text);
  if (!Number.isFinite(n)) return 0;
  return text.endsWith('ms') ? n : n * 1000;
};

/**
 * 该快照是否**真的会**驱动根容器尺寸 —— 即 `transition-property` 里含 `width` / `height`
 * （或超集 `all`）且对应时长非 0。
 * ⚠️ `all` + `0s`（computed style 的默认值）**不算**驱动：没有时长就没有过渡，
 * 这正是「摘掉类之后拖拽路径无过渡」的判读方式。
 */
const drivesShellSize = (snap) => {
  if (!snap) return false;
  const props = String(snap.transitionProperty ?? '')
    .split(',')
    .map((s) => s.trim());
  const durs = String(snap.transitionDuration ?? '')
    .split(',')
    .map(cssDurationToMs);
  return props.some((prop, index) => ['width', 'height', 'all'].includes(prop) && (durs[index % durs.length] ?? 0) > 0);
};

// ── 前置：挂载 + 环境快照 ───────────────────────────────────────────────────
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

const env = await evaluate(`(() => ({
  route: location.hash,
  theme: document.documentElement.dataset.theme || 'dark',
  reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
  hidden: document.hidden,
  hasBackgroundApi: typeof window.okashi?.windowSetBackgroundColor === 'function',
  tokenBase: getComputedStyle(document.documentElement).getPropertyValue('--ok-base').trim()
}))()`);

const base = await evaluate(READ_GEO);
/**
 * **页面读到的窗口几何**（`innerWidth/innerHeight`）：进入时先取一份基准。
 *
 * ⚠️ 它存在的唯一理由：`--window-toggle` 下的 `AC5-b` 会真的最大化 / 还原窗口 ——
 * 而 `READ_GEO` 读的 `clientHeight` 是 **layout viewport**，会被 `Emulation` 覆盖成"我们想要的尺寸"，
 * 于是「窗口真的被改过」这件事会**从几何比对面消失**（第一版就是靠 emulation 兜底把这种残留
 * 洗成了绿 —— 实测踩到过：进入 `1090×627`、跑完 `1090×700`）。所以单读一份、单独报告。
 * 两次读取都发生在**没有** emulation 覆盖的时刻（进入时未启用；收尾时已 clear）。
 * ⚠️ 这一层**不作判据**（`inner*` 在被遮挡的窗口上不回落、`outer*` 会返回垃圾值 —— 见 `READ_REAL_WINDOW`）。
 */
const entryReal = await evaluate(READ_REAL_WINDOW);
console.log(
  `→ 基线：viewport ${base.clientW}×${base.clientH}（innerHeight=${base.innerH}）` +
    `  aside ${base.asideW.toFixed(1)}×${base.asideH.toFixed(1)}` +
    `  transition-property=${base.transitionProperty} duration=${base.transitionDuration}` +
    `  页面读到 inner=${entryReal?.innerW}×${entryReal?.innerH}（outer=${entryReal?.outerW}×${entryReal?.outerH}，仅供参考）\n`
);
info(
  `环境：路由 ${env.route}  主题 ${env.theme}  prefers-reduced-motion=${env.reducedMotion}  ` +
    `document.hidden=${env.hidden}  windowSetBackgroundColor ${env.hasBackgroundApi ? '已暴露' : '未暴露'}`
);
if (env.reducedMotion) {
  info(
    '⚠️ 当前 prefers-reduced-motion: reduce ⇒ 动效 token 被归零成 0.01ms，过渡根本无法被观测；' +
      'AC1 / AC4 / 对拍在此时**不成立**（不是通过）。请关闭系统「减少动态效果」后重跑。'
  );
}
if (env.hidden) {
  info(
    '⚠️ 当前窗口被遮挡（document.hidden=true）⇒ Chromium 不产帧，CSS 过渡不会推进' +
      '（实测 rAF 1.28s 内 0 帧、过渡冻在 currentTime=0）。因此 AC1 / AC4 走「同一 tick 同步读」口径，' +
      'rAF 第一帧样本只作附注。要复核**过渡本身**的视觉表现，请把窗口切到前台后重跑。'
  );
}
// 遮挡环境下页面视口**可能滞后于窗口真实尺寸**（实测：AC5-b 真实最大化跑完后，窗口已复原成
// 1092×731，页面却长时间读到最大化尺寸 1536×751，且会来回翻转）。这会让下面的「基线」不再描述
// 真实窗口 —— 只是打印一行提示，不判红（判据本身是相对比较，不受影响）。
if (entryReal && entryReal.innerW > 0 && Math.abs(entryReal.innerW - entryReal.outerW) > 24) {
  info(
    `⚠️ 基线里页面 inner 宽 ${entryReal.innerW} 与 outer 宽 ${entryReal.outerW} 差 > 24px` +
      '（本机 outer 常偏大 15px 左右）⇒ 页面视口很可能**滞后于窗口真实尺寸**（遮挡环境的已知现象，' +
      '`--window-toggle` 下跑过真实最大化后尤其常见）。本探针的判据是相对比较，不受影响；' +
      '但不要把这里的绝对尺寸当成「用户窗口有多大」的结论。'
  );
}

const width = base.clientW;

try {
  // ── AC1 同一帧收敛 ────────────────────────────────────────────────────────
  // 取一个与当前值明确不同、且不进最小尺寸区的高度。
  const heightA = base.clientH;
  const heightB = heightA >= 820 ? heightA - 240 : heightA + 240;

  await setViewport(width, heightB);
  const ac1 = await evaluate(SAMPLE_AFTER_RESIZE);
  await setViewport(width, heightA); // 立刻还原
  await delay(320); // 让「还原」这一次过渡跑完，免得污染下一步的起点

  const imm = ac1.immediate;
  const immediateDiff = Math.abs(imm.asideH - imm.clientH);
  const frameDiff = ac1.firstFrame ? Math.abs(ac1.firstFrame.asideH - ac1.firstFrame.clientH) : null;
  // 主判据 = 同一 tick 的同步读；帧真的产出了就把第一帧也算上（两种环境都不放过）。
  const ac1Ok = immediateDiff <= 1 && !(ac1.frames > 0 && frameDiff !== null && frameDiff > 1);
  check(
    `AC1 视口高度 ${heightA}→${heightB} 后【同一 tick】aside.height 与 clientHeight 差 ≤ 1px`,
    ac1Ok,
    `同步首读 aside=${imm.asideH.toFixed(2)} client=${imm.clientH} 差=${immediateDiff.toFixed(2)}px` +
      (ac1.frames > 0
        ? `；rAF 第一帧 aside=${ac1.firstFrame.asideH.toFixed(2)} client=${ac1.firstFrame.clientH} 差=${frameDiff.toFixed(2)}px`
        : `；rAF 未产帧（窗口被遮挡），第一帧样本不参与判定`)
  );
  check(
    'AC1-b aside 的 transition-property 不含 height / all',
    !/(^|,)\s*(all|height)\s*(,|$)/.test(String(imm.transitionProperty ?? '')),
    `transition-property=${imm.transitionProperty} duration=${imm.transitionDuration}`
  );

  // ── AC4 拖拽语义：相邻尺寸连续变化，首帧即等于目标 ────────────────────────
  const steps = [heightA + 40, heightA + 80, heightA + 120, heightA + 80, heightA + 40];
  let ac4AllGreen = true;
  const ac4Details = [];
  for (const target of steps) {
    await setViewport(width, target);
    const step = await evaluate(SAMPLE_AFTER_RESIZE);
    const read = step.immediate; // ← 同上：同一 tick 的同步读是主判据
    await delay(320); // 观察期：320ms 后仍是同一个值 ⇒ 首帧 == 终值 ⇒ 无中间值
    const settled = await evaluate(READ_GEO);
    const firstOk = Math.abs(read.asideH - target) <= 1 && Math.abs(read.clientH - target) <= 1;
    const noMiddle = Math.abs(read.asideH - settled.asideH) <= 1;
    ac4AllGreen &&= firstOk && noMiddle;
    ac4Details.push(
      `→${target}: 同步首读 aside=${read.asideH.toFixed(2)} 稳定=${settled.asideH.toFixed(2)}` +
        `${firstOk ? '' : ' 首读≠目标!'}${noMiddle ? '' : ' 有中间值!'}`
    );
  }
  await setViewport(width, heightA);
  await delay(320);
  check(
    'AC4 拖拽语义无缓动：连续 5 次相邻尺寸变化，每次几何即等于目标（无中间值）',
    ac4AllGreen,
    ac4Details.join('  ')
  );

  // ── AC2 过渡属性收窄 ──────────────────────────────────────────────────────
  const ac2 = await evaluate(AC2_SCAN);
  check(
    `AC2-a 外壳链路（${ac2.shellSize} 个元素）内不存在 duration 非 0 的 transition-property: all`,
    ac2.allHits.length === 0,
    ac2.allHits.length === 0 ? '0 命中' : describe(ac2.allHits)
  );
  check(
    'AC2-b 会被窗口尺寸驱动的几何属性过渡仅 DESIGN.md §6 已登记的例外（例外 1 / 2 / 3 / 4）',
    ac2.layoutHits.length === 0,
    ac2.layoutHits.length === 0 ? '0 违规命中' : describe(ac2.layoutHits)
  );
  if (ac2.registered && ac2.registered.length > 0) {
    const byException = new Map();
    for (const row of ac2.registered) {
      byException.set(row.exception, (byException.get(row.exception) ?? 0) + 1);
    }
    info(
      `AC2 已登记例外（不计失败，不是债）：${[...byException.entries()].map(([id, n]) => `${id} ×${n}`).join('；')}` +
        ` —— ${describe(ac2.registered, 3)}。` +
        `判据见 DESIGN.md §6 / ADR-0036：侧栏折叠（例外 3）走 width / max-width，但**只随折叠状态变化**、` +
        `不随窗口尺寸变化；外壳是否跟手由 AC1 / AC4 的实测几何覆盖。`
    );
  }
  if (ac2.allHitsOther.length > 0) {
    info(
      `AC2 透明报告（不计失败）：外壳链路之外另有 ${ac2.allHitsOther.length} 处 transition-property: all —— ` +
        `${describe(ac2.allHitsOther, 3)}。` +
        `这些元素的尺寸不被窗口驱动，不属本条缺陷类。⚠️ 09-28 任务后全仓 transition-all 应为 0 处，` +
        `本行出现任何命中都值得追查（可能是新引入的回潮）；五十音页的全页硬判由 AC6 承接。`
    );
  }
  if (ac2.reportOnly.length > 0) {
    info(
      `AC2 透明报告（不计失败）：${ac2.reportOnly.length} 条 width/max-width/文本度量/间距类过渡未被任何例外覆盖 ` +
        `—— ${describe(ac2.reportOnly, 3)}。` +
        `侧栏折叠那三处**不在此列**（已归入例外 3，见上一行）；剩下的是进度条 thumb 的 width/height（值恒定、实际不变）` +
        `与文本度量 / 间距类装饰性过渡。`
    );
  }

  // ── AC6 #/gojuuon 全页过渡扫描（09-28 任务 R5）────────────────────────────
  /**
   * 与 AC2 的分工：AC2 只硬判**外壳链路**（当前路由），AC6 把硬判扩到五十音页的**全部元素** ——
   * 该路由的 `AccordionTrigger` 是 `flex-1`（宽度随视口），历史上带 `transition-all`，
   * 窗口缩放时宽度被 150ms 缓动拖尾（09-28 任务的 B 类根因）。两条断言：
   *   AC6-a 全页不存在 duration 非 0 的 `transition-property: all`
   *         （⚠️ `all` 必须显式当超集处理：按 /width|height/ 扫属性名匹配不到字符串 "all"；
   *           computed style 的默认值就是 `all` + `0s`，所以必须配 duration ≥ 1ms 过滤）；
   *   AC6-b 不存在「非 0 duration 的 width/height 过渡 且 元素宽度依赖视口」的元素。
   *         视口依赖的判据（启发式，只对**已经声明了 width/height 过渡**的少数元素适用）：
   *         flex-grow > 0（flex-1 家族）、内联 style 的宽度是百分比、或 Tailwind 百分比宽类
   *         （w-full / w-screen / w-[…%] / w-N/M）。命中 DESIGN.md §6 已登记例外的归类不判红。
   */
  const AC6_SCAN = `(() => {
    const toMs = (value) => {
      const trimmed = String(value).trim();
      const n = parseFloat(trimmed);
      if (!Number.isFinite(n)) return 0;
      return trimmed.endsWith('ms') ? n : n * 1000;
    };
    // 已登记例外（DESIGN.md §6）—— 与 AC2_SCAN 的 REGISTERED_EXCEPTIONS 同一事实源，命中即归类。
    const REGISTERED = [
      { id: '例外 1 进度条 track/thumb', match: (el, prop, cls) => /ok-progress/.test(cls) && (prop === 'width' || prop === 'height') },
      { id: '例外 3 侧栏折叠', match: (el, prop) => (prop === 'width' || prop === 'max-width') && el.closest('aside') !== null },
      { id: '例外 4 根容器离散跳变', match: (el, prop, cls) => cls.includes('ok-shell-easing') && (prop === 'width' || prop === 'height') }
    ];
    const viewportDrivenWidth = (el, cs, cls) => {
      if (Number.parseFloat(cs.flexGrow) > 0) return true;
      const inline = el.getAttribute('style') || '';
      if (/(^|[;\\s])(max-|min-)?width\\s*:[^;]*%/.test(inline)) return true;
      return /(?:^|\\s)w-(?:full|screen|\\[[^\\]]*%\\]|\\d+\\/\\d+)(?:\\s|$)/.test(cls);
    };
    const allHits = [];
    const layoutHits = [];
    const registered = [];
    let scanned = 0;
    for (const el of document.body.querySelectorAll('*')) {
      scanned += 1;
      const cs = getComputedStyle(el);
      const props = cs.transitionProperty.split(',').map((s) => s.trim());
      const durs = cs.transitionDuration.split(',').map(toMs);
      const cls = el.getAttribute('class') || ''; // getAttribute：SVG 的 className 不是字符串
      props.forEach((prop, index) => {
        // duration < 1ms 视为无过渡（含 reduced-motion 下 token 被归零成 0.01ms 的哨兵值）。
        if ((durs[index % durs.length] ?? 0) < 1) return;
        const desc = { tag: el.tagName, cls: cls.slice(0, 90), prop };
        if (prop === 'all') {
          allHits.push(desc); // all 是布局属性超集，任何例外都不覆盖它 ⇒ 一律硬判
          return;
        }
        if (prop === 'width' || prop === 'height') {
          const exception = REGISTERED.find((item) => item.match(el, prop, cls));
          if (exception) {
            registered.push({ ...desc, exception: exception.id });
            return;
          }
          if (viewportDrivenWidth(el, cs, cls)) layoutHits.push(desc);
        }
      });
    }
    const hasTrigger = document.querySelector('[data-slot="accordion-trigger"]') !== null;
    return { allHits, layoutHits, registered, scanned, hasTrigger };
  })()`;

  // 记录进入时的路由与导航记忆（AC6-c 收尾要复原成这份快照）。
  const navBefore = await evaluate(
    `(() => ({ hash: location.hash, nav: localStorage.getItem('okashi:desktop-nav') }))()`
  );
  const alreadyGojuuon = String(navBefore?.hash ?? '').startsWith('#/gojuuon');
  if (!alreadyGojuuon) {
    await evaluate(`(() => { location.hash = '#/gojuuon'; })()`);
  }
  // 等渲染稳定：hash 已切换 + main 子树节点数连续两次采样相同（五十音词目是异步加载的）。
  let previousNodes = -1;
  let stableRounds = 0;
  for (let attempt = 0; attempt < 12 && stableRounds < 2; attempt += 1) {
    await delay(250);
    const state = await evaluate(
      `(() => ({ hash: location.hash, nodes: document.querySelector('main') ? document.querySelector('main').querySelectorAll('*').length : 0 }))()`
    );
    if (!String(state?.hash ?? '').startsWith('#/gojuuon')) continue;
    if (state.nodes === previousNodes) stableRounds += 1;
    else stableRounds = 0;
    previousNodes = state.nodes;
  }
  // 词卡手风琴要**点开一个音**才会渲染（GojuuonWordItem 在选中格子后才出现）——不点的话
  // 扫描根本覆盖不到 AccordionTrigger 这个历史病灶，对拍（把 transition-all 放回）也不会红。
  // 点击只改本路由的内存态，AC6 收尾会导航走，无残留。词目为空（用户未配库）时如实标注、不判失败。
  const triggerProbe = await evaluate(`(async () => {
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    if (document.querySelector('[data-slot="accordion-trigger"]')) return { clicked: false, reason: 'trigger 已在' };
    const tile = document.querySelector('main button.aspect-square');
    if (!tile) return { clicked: false, reason: '找不到五十音格' };
    tile.click();
    for (let i = 0; i < 20; i += 1) {
      await wait(150);
      if (document.querySelector('[data-slot="accordion-trigger"]')) return { clicked: true };
    }
    return { clicked: true, reason: '点击后 3s 内未出现 trigger（词目可能为空）' };
  })()`);

  const ac6 = await evaluate(AC6_SCAN);
  check(
    `AC6-a #/gojuuon 全页（${ac6?.scanned ?? '?'} 个元素）不存在 duration 非 0 的 transition-property: all`,
    Boolean(ac6) && ac6.allHits.length === 0,
    !ac6 ? '扫描未返回结果' : ac6.allHits.length === 0 ? '0 命中' : describe(ac6.allHits)
  );
  check(
    'AC6-b #/gojuuon 全页不存在「宽度依赖视口（flex-1 / 百分比宽）且带非 0 duration width/height 过渡」的元素',
    Boolean(ac6) && ac6.layoutHits.length === 0,
    !ac6 ? '扫描未返回结果' : ac6.layoutHits.length === 0 ? '0 命中' : describe(ac6.layoutHits)
  );
  if (ac6 && ac6.registered.length > 0) {
    info(`AC6 已登记例外（不计失败）：${describe(ac6.registered, 3)}`);
  }
  if (ac6 && !ac6.hasTrigger) {
    info(
      `⚠️ AC6 覆盖缺口：本次扫描时页面里**没有** accordion trigger（${triggerProbe?.reason ?? '原因未知'}）` +
        ' —— AccordionTrigger 的历史病灶位未被覆盖（空库容忍，不判失败）。配置曲库后重跑可补上。'
    );
  }

  // 收尾：导航回进入时的路由。router.afterEach 会把 localStorage 的导航记忆写回复原后的路径，
  // 但「进入时无 hash / 记忆值与快照不符」的边角要用快照显式兜底 —— 与 AC0 / AC3-d 同一原则：
  // 收尾复原必须是**断言**，不能只打一行 ⓘ。
  const restoreHash = String(navBefore?.hash || '#/');
  if (!alreadyGojuuon) {
    await evaluate(`(() => { location.hash = ${JSON.stringify(restoreHash)}; })()`);
    await delay(400);
  }
  await evaluate(
    `(() => {
      const snapshot = ${JSON.stringify(navBefore?.nav ?? null)};
      if (snapshot !== null && localStorage.getItem('okashi:desktop-nav') !== snapshot) {
        localStorage.setItem('okashi:desktop-nav', snapshot);
      }
    })()`
  );
  const navAfter = await evaluate(
    `(() => ({ hash: location.hash, nav: localStorage.getItem('okashi:desktop-nav') }))()`
  );
  check(
    `AC6-c 收尾：路由与导航记忆已复原成进入时状态（${restoreHash}）`,
    String(navAfter?.hash ?? '') === restoreHash &&
      (navBefore?.nav === null || navBefore?.nav === undefined || navAfter?.nav === navBefore.nav),
    `hash 进入=${navBefore?.hash || '(空)'} → 结束=${navAfter?.hash}；` +
      `导航记忆 进入=${navBefore?.nav ?? '(空)'} → 结束=${navAfter?.nav ?? '(空)'}`
  );

  // ── AC3 窗口底色跟随主题 ──────────────────────────────────────────────────
  const expectedToken = THEME_BASE[env.theme] ?? THEME_BASE.dark;
  check(
    'AC3-a 页面实时 --ok-base 与主题底色表一致',
    env.tokenBase.toLowerCase() === expectedToken,
    `主题=${env.theme} --ok-base=${env.tokenBase} 期望=${expectedToken}`
  );

  if (!env.hasBackgroundApi) {
    check(
      'AC3-b light 主题下 windowSetBackgroundColor 的主进程回读 == #fafafa',
      false,
      'preload 未暴露 windowSetBackgroundColor —— main / preload 的改动需要**重启 dev** 才生效（HMR 无效）'
    );
    check('AC3-c dark 主题下 windowSetBackgroundColor 的主进程回读 == #111113', false, '同上：重启 dev 后重跑本探针');
  } else {
    /** 调一次 IPC，把「promise reject（主进程没注册 handler）」也变成可判读的结构化结果。 */
    const callIpc = (hex) =>
      evaluate(`(async () => {
        try {
          return { ok: true, value: await window.okashi.windowSetBackgroundColor(${JSON.stringify(hex)}) };
        } catch (error) {
          return { ok: false, error: String((error && error.message) || error) };
        }
      })()`);
    // ⚠️ 实测过的一条分支：preload 改完后 reload 一次渲染层就会暴露 API，但**运行中的 Electron
    // 主进程仍是重启前的代码**，此时 invoke 会被 reject 成 "No handler registered"。那不是本版代码
    // 的缺陷，缺的只是重启 —— 把它翻译成人话，免得下一个人当成 AC3 真的坏了。
    const detailOf = (hex, result) =>
      result.ok
        ? `入参=${hex} 回读=${JSON.stringify(result.value)}`
        : `入参=${hex} 调用失败=${result.error}（preload 已生效但主进程没有该 handler ⇒ 运行中的 Electron` +
          `主进程仍是重启前的代码，**重启 dev** 即可）`;

    for (const [theme, hex] of [
      ['light', THEME_BASE.light],
      ['dark', THEME_BASE.dark]
    ]) {
      const result = await callIpc(hex);
      check(
        `AC3-b ${theme} 主题底色 ${hex} == 主进程回读（getBackgroundColor）`,
        result.ok && normalizeHex(result.value) === hex,
        detailOf(hex, result)
      );
    }
    // 白名单：非法值必须被忽略并返回**当前**生效值（防止任意串到达 Electron 的 setBackgroundColor）。
    await callIpc(THEME_BASE.dark);
    const illegal = await callIpc('#00ff00');
    check(
      'AC3-c 白名单：非法入参被忽略，回读仍是当前生效值（#111113）',
      illegal.ok && normalizeHex(illegal.value) === THEME_BASE.dark,
      detailOf('#00ff00', illegal)
    );
    // 复原成**当前主题**的底色：探针不得把用户的窗口底色留在测试值上（上面刚把它切到过 dark）。
    // ⚠️ 复原也必须**是断言**而不是只打一行 ⓘ —— 与 AC0 同一原则：收尾失败要体现在退出码里，
    // 否则「主题是亮色、窗口底色却停在 #111113」这种残留会悄悄溜过去（#111113 与 #fafafa 在
    // 尺寸过渡期露底的观感差别正是 R2 要治的东西）。
    const restored = await callIpc(expectedToken);
    check(
      `AC3-d 收尾：窗口底色已复原成当前主题（${env.theme}）的 ${expectedToken}`,
      restored.ok && normalizeHex(restored.value) === expectedToken,
      restored.ok ? `主进程回读 ${JSON.stringify(restored.value)}` : `回读失败：${restored.error}`
    );
  }

  // ── AC5 离散跳变的缓动窗口（R3 / DESIGN.md §6 例外 4 / ADR-0036）───────────
  // ⚠️ 这两条**刻意不判**「缓动看起来是否自然」：窗口被遮挡（document.hidden）时 Chromium
  // 不产帧、CSS 过渡根本不推进（research §3.2 实测 1.28s 内 0 帧、过渡冻在 currentTime=0）。
  // 自动化只判「声明了过渡 / 没声明过渡」与「类是否真的被离散事件挂上」——
  // 观感与拖拽手感必须由人把窗口切到前台后复核。
  info(
    'AC5 说明：只判「是否声明了尺寸过渡」与「类是否由离散事件挂上」；缓动观感 / 拖拽是否仍跟手' +
      '只能由人在前台复核' +
      (env.hidden ? ' —— 当前窗口被遮挡（document.hidden=true），Chromium 不产帧，过渡不会推进。' : '。') +
      (allowWindowToggle ? '' : ' 本轮**不跑** AC5-b（它要真的最大化窗口），要跑请加 `--window-toggle`。')
  );

  // AC5-a（**非破坏性**）：手动挂类 / 摘类，只读 computed style，不触发任何窗口动作。
  // 它证明「拖拽路径天然无过渡」这条不是口头承诺：不带类时根容器**根本没有**尺寸过渡声明。
  const ac5a = await evaluate(`(async () => {
    const root = document.querySelector('.okashi-theme');
    if (!root) return null;
    const read = () => ${READ_ROOT_TRANSITION};
    const before = read();
    root.classList.add('ok-shell-easing');
    const withClass = read();
    root.classList.remove('ok-shell-easing');
    const withoutClass = read();
    // 兜底：无论上面怎么走，收尾时类都必须已被摘掉（下面还会再断言一次 hasClass）。
    root.classList.remove('ok-shell-easing');
    const cleaned = read();
    return { before, withClass, withoutClass, cleaned };
  })()`);
  const propsWithClass = String(ac5a?.withClass?.transitionProperty ?? '')
    .split(',')
    .map((s) => s.trim());
  check(
    'AC5-a 根容器：挂 ok-shell-easing 才声明 width+height 过渡（非 0 时长）；摘掉后不再声明（拖拽路径天然无过渡）',
    Boolean(ac5a) &&
      propsWithClass.includes('width') &&
      propsWithClass.includes('height') &&
      drivesShellSize(ac5a?.withClass) &&
      !drivesShellSize(ac5a?.withoutClass) &&
      ac5a?.cleaned?.hasClass === false,
    ac5a
      ? `挂类: transition-property=${ac5a.withClass.transitionProperty} / duration=${ac5a.withClass.transitionDuration}；` +
          `摘类后: ${ac5a.withoutClass.transitionProperty} / ${ac5a.withoutClass.transitionDuration}；` +
          `收尾 hasClass=${ac5a.cleaned?.hasClass}`
      : '找不到根容器 .okashi-theme'
  );

  /**
   * AC5-b 会**真的**最大化 / 还原窗口，所以先把 layout viewport 的 emulation 摘掉：
   * 让 OS 侧的 maximize / unmaximize 在**干净的**窗口上发生（带着一个被 override 的可见尺寸去
   * maximize，Electron 记录 restore bounds 时看到的尺寸是被改过的）。同时摘掉之后 `READ_REAL_WINDOW`
   * 读到的才是真实窗口几何，才能把「窗口有没有被留下改动」当报告项判读（`AC0` 里也再判一次）。
   *
   * ⚠️ 默认**不跑**这一段（`--window-toggle` 才跑）：它会真的改窗口外框。见文件头。
   */
  if (!allowWindowToggle) {
    skip(
      'AC5-b 接线验证：点真实标题栏按钮触发离散跳变后，根容器确实挂上 ok-shell-easing（且抢在事件之前），最大化状态已复原',
      '默认跳过 —— 本步会**真的**最大化 / 还原用户的窗口（实测主进程真值 bounds 短暂变成 1552×840 / max=true）。' +
        '要跑它：`pnpm probe:window-resize -- --window-toggle`（或 node … --window-toggle）。' +
        '「挂类才声明尺寸过渡 / 不带类无过渡」这条已由非破坏性的 AC5-a 覆盖。'
    );
  } else {
    await send('Emulation.clearDeviceMetricsOverride').catch(() => {});
    await delay(400);
    const realBeforeAc5 = await evaluate(READ_REAL_WINDOW);
    info(
      'AC5-b 前置：已摘掉 layout viewport emulation，让最大化 / 还原在**干净窗口**上发生 ' +
        `（此刻真实窗口 inner ${realBeforeAc5?.innerW}×${realBeforeAc5?.innerH} / ` +
        `outer ${realBeforeAc5?.outerW}×${realBeforeAc5?.outerH}）。`
    );

    // AC5-b（**接线验证**）：类必须由**离散事件**挂上，而不是"只写了一个永远不会生效的 CSS 类"。
    // 用 MutationObserver 观察根元素的 class 属性，调用一次 windowMaximize（离散事件通道）。
    // ⚠️ `windowMaximize` 是 **toggle** 语义 ⇒ 在 try/finally 里切回进入时的状态，
    // 并把「状态已复原」一并计入**本条**判定（照 AC0 的「不残留」原则）。
    const ac5b = await evaluate(`(async () => {
      const root = document.querySelector('.okashi-theme');
      if (!root) return { ok: false, reason: '找不到根容器 .okashi-theme' };
      if (typeof window.okashi?.windowMaximize !== 'function' || typeof window.okashi?.windowIsMaximized !== 'function') {
        return { ok: false, reason: 'window.okashi 未暴露 windowMaximize / windowIsMaximized' };
      }
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const box = () => ({
        innerW: window.innerWidth,
        innerH: window.innerHeight,
        outerW: window.outerWidth,
        outerH: window.outerHeight
      });
      // 内容区一致性：**只用于报告**。⚠️ 窗口被遮挡（document.hidden=true）时渲染层不把视口回落，
      // 所以「等 box() 回到 boxBefore」在那种环境下**等不到**（实测跑完数分钟后页面仍是最大化尺寸），
      // 不能当判据 —— 它不是窗口残留信号，只是页面自己的视口还没刷新。
      const sameContent = (a, b) => Math.abs(a.innerW - b.innerW) <= 1 && Math.abs(a.innerH - b.innerH) <= 1;
      const wasMaximized = await window.okashi.windowIsMaximized();
      // 进入时**已经**最大化 ⇒ 先切回还原态再测：否则"再 toggle 一次"观测的就不是同一次跳变，
      // 收尾也会与进入态不一致（toggle 语义的经典坑）。
      if (wasMaximized) {
        await window.okashi.windowMaximize();
        for (let i = 0; i < 40; i += 1) {
          await wait(100);
          if (!(await window.okashi.windowIsMaximized())) break;
        }
      }
      // 真实窗口几何的**基线**（此刻没有 emulation 覆盖 ⇒ 读到的是真窗口）。
      const boxBefore = box();
      const state = { seen: false };
      const observer = new MutationObserver(() => {
        if (root.classList.contains('ok-shell-easing')) state.seen = true;
      });
      observer.observe(root, { attributes: true, attributeFilter: ['class'] });
      let error = null;
      let preArmed = null;
      let preArmedBefore = null;
      let trigger = null;
      try {
        // ⚠️ **点真实标题栏按钮**，而不是直接调 window.okashi.windowMaximize()：
        // 前者会走 useWindowControls.maximize()，那里在第一个 await **之前**调 armShellEasing()。
        // 理由（ADR-0036 已知债 §5 / DESIGN.md §6 例外 4 边界⑤）：CSS 过渡要求
        // transition-property 在尺寸变化**之前**就已生效，而 window-maximized-state 是窗口
        // 已经变大**之后**才推来的事件 —— 只靠事件挂类**不会**缓动。所以「点击后能**抢在事件之前**
        // 读到类」正是这条加固的直接证据。
        // ⚠️ 本段位于模板字符串内，注释里**不得**出现反引号（会提前终止模板）。
        //
        // ⚠️ 前置条件：点击那一刻类必须**缺席**，否则 preArmed 读到的是**上一次**跳变残留的类
        // （事件路径开的窗口有 280ms 尾巴）⇒ 没有提前布置也会读到 true（假绿）。最现实的来源是
        // 本步开头的 wasMaximized 还原分支：那条路径是 IPC 直调，只有事件挂类，类会活过点击时刻。
        // 所以先等它自然摘掉（有界 2s），并把「点击前无残留」一并计入判据。
        for (let i = 0; i < 20 && root.classList.contains('ok-shell-easing'); i += 1) await wait(100);
        preArmedBefore = root.classList.contains('ok-shell-easing');
        const button = document.querySelector('header button[title="最大化"], header button[title="还原窗口"]');
        if (button) {
          trigger = 'title-bar-button';
          button.click();
          // 不能同步读：armShellEasing() 写的是 Vue ref，DOM 上的 class 要等**微任务**里的渲染队列
          // flush 才出现。但只等微任务、**不**等宏任务 —— 事件路径要一次 IPC 往返（主进程 → 渲染层），
          // 结构上不可能在一个微任务内到达，所以这里读到 true 就只可能是「提前布置」的功劳。等两个微任务留富余。
          await Promise.resolve();
          await Promise.resolve();
          preArmed = root.classList.contains('ok-shell-easing');
        } else {
          trigger = 'ipc-fallback';
          await window.okashi.windowMaximize();
        }
        for (let i = 0; i < 30 && !state.seen; i += 1) await wait(100);
      } catch (caught) {
        error = String((caught && caught.message) || caught);
      } finally {
        observer.disconnect();
        // 复原：toggle 回进入时的状态。
        // ⚠️ 单次回读**会滞后**（刚 toggle 完马上读可能还是旧值）⇒ 要求**连续 3 次**读到同一状态
        // （约 750ms）才算落定，中途不符就再 toggle 一次；否则 loop 会在一个陈旧读数上提前 break，
        // 把窗口**留在最大化**（而收尾那次断言读的是同一个会滞后的 API，会假绿）。
        // ⚠️ 这一层仍**不是**铁证：isMaximized() 在 toggle 之后的滞后无法从页面内排除，
        // 真实外框要用主进程 getBounds() 独立复核（research 对拍记录 §9 有实测）。
        let confirmed = 0;
        for (let i = 0; i < 16; i += 1) {
          if ((await window.okashi.windowIsMaximized()) === wasMaximized) {
            confirmed += 1;
            if (confirmed >= 3) break;
          } else {
            confirmed = 0;
            await window.okashi.windowMaximize();
          }
          await wait(250);
        }
        // 兜底：收尾时类一定不能残留（残留会让根容器**永久**声明尺寸过渡 —— 正是 ADR-0036 决策 4 要排除的）。
        root.classList.remove('ok-shell-easing');
        // 等 OS 侧的还原落定（最多 2s）：不等就判"状态已复原"会假绿。
        for (let i = 0; i < 10; i += 1) {
          if (sameContent(boxBefore, box())) break;
          await wait(200);
        }
      }
      return {
        ok: true,
        seen: state.seen,
        preArmed,
        preArmedBefore,
        trigger,
        wasMaximized,
        nowMaximized: await window.okashi.windowIsMaximized(),
        boxBefore,
        boxAfter: box(),
        error
      };
    })()`);
    const maxStateRestored = Boolean(ac5b?.ok) && ac5b.nowMaximized === ac5b.wasMaximized;
    const boxText = (box) => (box ? `inner ${box.innerW}×${box.innerH} / outer ${box.outerW}×${box.outerH}` : '—');
    // `preArmed` 只在走真实按钮时才有意义（IPC 兜底路径绕过了 `useWindowControls`，
    // 结构上不该有提前布置 —— 那种情况下不判它）。
    const preArmChecked = ac5b?.trigger === 'title-bar-button';
    // ⚠️ 必须同时满足「点击前类缺席」：只判「点击后微任务内类已挂」会在**残留类**上假绿
    // （见 evaluate 里 preArmedBefore 的注释）。
    const preArmOk = preArmChecked ? ac5b.preArmedBefore === false && ac5b.preArmed === true : true;
    check(
      'AC5-b 接线验证：离散跳变后根容器确实挂上 ok-shell-easing；且按钮路径**抢在事件之前**就已挂上（armShellEasing）；最大化状态已复原',
      Boolean(ac5b?.ok) && ac5b.seen === true && preArmOk && maxStateRestored,
      ac5b?.ok
        ? `触发=${ac5b.trigger} 点击前类残留=${ac5b.preArmedBefore} 提前布置(微任务内已挂类)=${ac5b.preArmed} 观察到类出现过=${ac5b.seen}；` +
            `最大化状态 进入=${ac5b.wasMaximized} → 结束=${ac5b.nowMaximized}；` +
            `窗口几何 前 ${boxText(ac5b.boxBefore)} → 后 ${boxText(ac5b.boxAfter)}` +
            (ac5b.error ? `；调用期间报错=${ac5b.error}` : '')
        : `无法执行：${ac5b?.reason ?? 'evaluate 未返回结果'}`
    );
    if (Boolean(ac5b?.ok) && !sameContentBox(ac5b.boxBefore, ac5b.boxAfter)) {
      info(
        `⚠️ 页面读到的内容区在 toggle 前后不同（inner ${ac5b.boxBefore.innerW}×${ac5b.boxBefore.innerH} → ` +
          `${ac5b.boxAfter.innerW}×${ac5b.boxAfter.innerH}）：**这不是窗口残留**，而是窗口被遮挡时` +
          '渲染层**不把视口回落**（实测：跑完数分钟后页面仍读到最大化尺寸，而窗口外框早已复原；' +
          '独立用主进程 inspector 读 `BrowserWindow.getBounds()` 证实了外框确已原样复原）。' +
          '本条不判红：从页面内判定不了真实外框（`outer*` 不可信），这一层只能如实报告。'
      );
    }
  }
} finally {
  // 无论断言怎么挂，都必须把 layout viewport 还原。默认运行时本探针**没有碰过真实窗口**
  // （`setViewport` 带了 `dontSetVisibleSize: true`，实测主进程真值全程不变 —— 除 `--window-toggle`
  // 下的 AC5-b 之外）；仍然**等它稳定再回读确认**，不符就显式重设兜底。
  // ⚠️ 这条兜底**只修 layout viewport**：真实窗口真被改过时它修不了（也判不了）。
  const offBy = (geo) => !geo || Math.abs(geo.clientH - base.clientH) > 1 || Math.abs(geo.clientW - base.clientW) > 1;
  const entry = `${base.clientW}×${base.clientH}`;
  await send('Emulation.clearDeviceMetricsOverride').catch(() => {});
  let restored = await readSettledGeo();
  let realNow = await evaluate(READ_REAL_WINDOW).catch(() => null);
  let how = 'clearDeviceMetricsOverride';
  if (offBy(restored)) {
    await setViewport(width, base.clientH).catch(() => {});
    restored = await readSettledGeo();
    realNow = await evaluate(READ_REAL_WINDOW).catch(() => null);
    how = 'clear 后仍不符 → 显式重设进入尺寸（仅 layout viewport；真实外框不受影响）';
  }
  check(
    'AC0 探针不残留：结束时视口几何回到进入时的尺寸',
    !offBy(restored),
    (restored ? `进入 ${entry} → 结束 ${restored.clientW}×${restored.clientH}` : '结束时回读失败') +
      `；页面内容区 进入 inner ${entryReal?.innerW}×${entryReal?.innerH} → 结束 inner ${realNow?.innerW}×${realNow?.innerH}` +
      `（${how}）`
  );
  if (!sameContentBox(entryReal, realNow)) {
    info(
      `⚠️ 页面读到的内容区与进入时不同（inner ${entryReal?.innerW}×${entryReal?.innerH} → ` +
        `${realNow?.innerW}×${realNow?.innerH}）：**不是窗口残留信号** —— 窗口被遮挡时渲染层不把视口回落，` +
        '`inner*` 会长时间停在旧尺寸；真实外框已在 `--window-toggle` 那次运行里用主进程 `getBounds()`' +
        '独立复核过（原样复原）。这一层在本探针内判不了，故只如实报告。'
    );
  }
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
for (const row of skipped) console.log(`  ⏭ ${row.name}`);
for (const row of failed) console.log(`  ✖ ${row.name}`);

socket.close();
process.exit(failed.length === 0 ? 0 : 1);
