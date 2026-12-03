/**
 * 回归检查：两个原型页（首页=最近播放 / 歌单）已彻底移除，「导入」原型页的 mock 语义不得复活；
 * 「导入」顶层页已由在线歌单页吸收（ADR-0046），且「搜词」是落地页（0.34.0）。
 *
 * 用法：
 *   pnpm check:prototype-pages                                    # 扫本仓库（默认）
 *   node --test "tests/check-prototype-pages-removed.mjs"          # 同上，显式走 test runner
 *   node tests/check-prototype-pages-removed.mjs --root <repo>     # 扫另一棵仓库树（直接跑，见下）
 *   OKASHI_REPO_ROOT=<repo> pnpm check:prototype-pages            # 换根的另一条路（推荐）
 *
 * ⚠️ `--root` 只在**直接跑**（`node tests/…`）时可用：`node --test <file>` 会把 `--` 之后的东西
 * 交给 Node 自己的 CLI 解析，参数**到不了测试文件**（实测：`-- --root=<不存在的路径>` 仍扫默认仓库、
 * 全绿）。要在 test runner 下换根，用环境变量 `OKASHI_REPO_ROOT`（实测有效）。
 *
 * 环境无关：默认扫描**本脚本所在仓库**（`import.meta.url` 的上一级），不 import 应用代码、
 * 不启动应用、不碰真实曲库 —— 全部断言只读**源码文本**。真实仓库路径只作可选 `--root`/环境变量。
 * 退出码：0 全过 / 1 有断言失败（两条入口都是）。
 *
 * ⚠️ 为什么读文本而不是 `import`：`router.ts` 顶部 `import` 了 `*.vue`，Node/tsx 都解析不了，
 * import 它脚本会直接崩。所以下面的断言全部走文本解析（正则取 `SIDEBAR_ITEMS` / 路由表 / `ViewId`）。
 *
 * ⚠️ 为什么这些断言值得单独存在：本任务的核心风险是「多删 / 少删」，而两道门禁都看不见它 ——
 * `pnpm typecheck` 只认 `.ts`（`.vue` 的类型它不检查），`electron-vite build` 同样不检查 `.vue`。
 * 于是「路由 name 指向已删组件」「侧栏漏了一项」「`ViewId` 与 `SIDEBAR_ITEMS` 分叉」「注释里
 * 残留死符号」这类缺陷要么运行时才炸，要么**根本不炸**（某条路径永远进不去、某段代码变成孤儿）。
 * 把「侧栏项集合与顺序」「路由契约」「`ViewId` 集合」「死符号零命中」「禁区未被误伤」钉进断言，
 * 下一次「顺手清理」就不必靠人肉回归来守。
 *
 * ⚠️ 但本脚本**替代不了实机验收**：`.vue` 模板层的事实（陈旧 hash 收敛到 `#/search`、侧栏选中态与
 * `aria-current`、七个视图切换零 console 错误、三条「从搜索进播放」交叉边）只能靠真机走一遍 ——
 * 覆盖面见 `apps/desktop/AGENTS.md` 的 App shell 条款；判据见任务的 AC1–AC10。
 *
 * ── ⚠️ 自指陷阱：本文件里的符号一律用 `sym(...)` 片段拼出 ──────────────────────
 * 本文件自己就住在 `tests/**` 里，而验收要求「全仓检索死符号 **零命中**」（`apps/ packages/ tests/ scripts/`）。
 * 把死符号直接写成整串，本文件就会**自己命中自己** —— 要么被迫给这条验收开一个「本文件除外」的口子
 * （那口子迟早会盖住真的残留），要么就得把扫描面从 `tests/**` 里摘掉（那就漏掉了别处的残留）。
 * 所以下面所有符号都由 `sym()` 拼接，文件里不存在任何一个**连续的**死符号串。
 * ⚠️ 改本文件时请保持这一约定：新加符号走 `sym(...)`。这一条同时被步骤 8.4 的人工检索守着。
 *
 * ── 自证：旧行为对拍（本脚本不可能是「永远绿的摆设」）──────────────────────────
 * 下面对拍全部实做过，每次只临时改一处、跑完立即撤回（用 `git hash-object` 核对前后字节一致）；
 * 片段化改造**之后**把 ② 与 ④ 重跑了一遍，确认 `sym()` 拼出来的模式与原整串模式等价。
 * 基线 blob 前缀（0.86.2 当场核对）：`router.ts` = `89c21a34…`、`types/ui.ts` = `79e1b4a9…`、
 * `App.vue` = `0979c838…`。⚠️ 改了这三个文件中的任何一个，都要重做对拍并更新这里的基线。
 * ⚠️ 0.52.0 重做记录（五十音页面移除批次，三个文件同时被改）：
 *   ⑤ 在 `router.ts` 的 `SIDEBAR_ITEMS` 末尾加回该页的侧栏项（id / label / 图标齐全）
 *      → 组 A 红（「必须恰好 7 项」）+ 组 D 红（id 字面量回到渲染层源码）；撤回后变绿，
 *      `git hash-object` 核对字节一致（`9f33bb92…` 前后相等）。
 *   ⑥ 在 `App.vue` 顶部塞一行引用已删视图组件的注释 → **只**组 D 红（「已删符号 … 仍有引用」）；
 *      撤回后变绿，`App.vue` blob 恢复到 `41b0d24b…`。
 *   ⚠️ 上面两条**刻意不写符号字面量**：写出来本文件就会自己命中自己（见「自指陷阱」）。
 *   另：本批次把 `SCAN_ROOTS` 的 `'test'` 修正为 `'tests'`（原值指向一个不存在的目录，
 *   导致 `tests/**` 从未被扫描 —— 与文件头「扫描面含 `tests/`」的口径矛盾）。
 *   ① 在 `router.ts` 的 `SIDEBAR_ITEMS` 里加回一项「首页」（含它那个 Lucide 图标 import）
 *      → 组 A 红（项数与 id/label 序列都不符）、组 B 也红（多出一个 route name）、
 *      组 D 也红（`'home'` 字面量回到渲染层源码）；撤回后变绿。
 *   ② 用**双引号**写同样的那一项（`{ id: "home", label: "首页", ... }`）→ 组 A 红。
 *      ⚠️ 这一条是对着一条真实存在过的假绿路径补的：组 A/C/B 原先只认单引号，双引号条目会被
 *      正则**静默跳过** —— 条目数与 id 序列都不变 ⇒ 全绿。故三处正则一律放宽为 `['"]` 字符类，
 *      并把 `'home'` / `"home"` 两种字面量都纳入组 D。
 *   ③ 在 `types/ui.ts` 的 `ViewId` 里加回 `| 'home'` → 组 C 红、组 D 也红；撤回后变绿。
 *   ④ 在 `App.vue` 顶部塞一行引用已删「最近播放」composable 的注释 → **只**组 D 红
 *      （它是唯一抓得住「注释 / 文档层死符号」的断言）；撤回后变绿。
 * 若哪天改了本文件的断言而没重做对拍，请把对拍结论一并更新 —— 没被证明抓得住 bug 的断言等于没有。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SELF = fileURLToPath(import.meta.url);

/** 把片段拼成待扫符号（理由见文件头的「自指陷阱」）。 */
const sym = (...parts) => parts.join('');

/** 取 `--root <dir>` / `--root=<dir>`；缺省 = 本脚本所在仓库。 */
const readRootArg = () => {
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--root') {
      return argv[i + 1];
    }
    if (argv[i].startsWith('--root=')) {
      return argv[i].slice('--root='.length);
    }
  }
  return undefined;
};

const ROOT = path.resolve(process.env.OKASHI_REPO_ROOT ?? readRootArg() ?? path.join(HERE, '..'));

const ROUTER_SOURCE = path.join(ROOT, 'apps/desktop/src/renderer/router.ts');
const UI_TYPES_SOURCE = path.join(ROOT, 'apps/desktop/src/renderer/types/ui.ts');
const ZH_LOCALE_SOURCE = path.join(ROOT, 'apps/desktop/src/renderer/i18n/locales/zh-CN.ts');

// ── 契约常量（唯一定义处；下面几组断言都从同一份常量出发）────────────────────
// ⚠️ 「导入」自 0.40.0、「歌单」自 0.41.0 起以**真实功能**重建（外部歌单导入 / 在线歌单中心，
// ADR-0041/0042），故回到本清单——本脚本的反 mock 语义不受影响（纯 mock 的原型数据仍在组 D 的死符号清单里）。
const EXPECTED_VIEWS = ['search', 'library', 'folders', 'playlists', 'word-stats', 'tokenize', 'settings'];
const EXPECTED_LABEL_KEYS = [
  'nav.search',
  'nav.library',
  'nav.folders',
  'nav.playlists',
  'nav.wordStats',
  'nav.tokenizer',
  'nav.settings'
];
const EXPECTED_LABELS = ['搜词', '音乐库', '文件夹', '在线歌单', '词频统计', '分词调试', '设置'];

const read = (file) => {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    throw new Error(`读不到 ${path.relative(ROOT, file)}（--root 指对了吗？）：${error.message}`, { cause: error });
  }
};

/**
 * 取 `marker` 声明里 `=` 右侧的数组字面量：先跳到赋值号，再找第一个 `[`
 * （不能直接找第一个 `[` —— 类型注解 `SIDEBAR_ITEMS: SidebarItem[]` 自带一对空方括号），
 * 然后按下标配平取到与之配对的 `]`。
 */
const sliceArrayLiteral = (source, marker) => {
  const start = source.indexOf(marker);
  assert.ok(start >= 0, `源码里找不到 ${marker}`);
  const assign = source.indexOf('=', start);
  assert.ok(assign >= 0, `${marker} 声明里找不到赋值号`);
  const open = source.indexOf('[', assign);
  assert.ok(open >= 0, `${marker} 的赋值号右侧找不到数组字面量`);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '[') {
      depth += 1;
    } else if (source[i] === ']') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(open, i + 1);
      }
    }
  }
  throw new Error(`${marker} 的数组字面量没有闭合`);
};

// ── 断言组 A：侧栏契约 ───────────────────────────────────────────────────────
test('A. 侧栏恰好 7 项，id 与 label 序列固定（搜词在首项）', () => {
  const source = read(ROUTER_SOURCE);
  const block = sliceArrayLiteral(source, 'export const SIDEBAR_ITEMS');
  // ⚠️ 引号一律写成 `['"]` 字符类：把某条写成双引号时，`'…'` 形状的正则会**静默跳过**它
  // （条目数不变、id 序列不变 ⇒ 假绿）。放宽引号后，多写一条就必然改变条目数。
  const entries = [
    ...block.matchAll(
      /\{\s*id:\s*['"]([^'"]+)['"]\s*,\s*labelKey:\s*['"]([^'"]+)['"]\s*,\s*icon:\s*([A-Za-z0-9_]+)\s*\}/g
    )
  ].map((match) => ({ id: match[1], labelKey: match[2], icon: match[3] }));

  assert.equal(entries.length, EXPECTED_VIEWS.length, `SIDEBAR_ITEMS 必须恰好 ${EXPECTED_VIEWS.length} 项`);
  assert.deepEqual(
    entries.map((entry) => entry.id),
    EXPECTED_VIEWS,
    '侧栏 id 序列（顺序即界面顺序，搜词必须是首项）'
  );
  assert.deepEqual(
    entries.map((entry) => entry.labelKey),
    EXPECTED_LABEL_KEYS,
    '侧栏 labelKey 序列：不得出现「首页」；「歌单」自 0.41.0 起以真实功能回归（ADR-0042）'
  );

  const zhSource = read(ZH_LOCALE_SOURCE);
  const navMatch = /\bnav:\s*\{([\s\S]*?)\n\s*\},/.exec(zhSource);
  assert.ok(navMatch, 'zh-CN.ts 中找不到 nav 语言包块');
  const resolvedLabels = entries.map((entry) => {
    assert.ok(entry.labelKey.startsWith('nav.'), `侧栏 labelKey 必须位于 nav 命名空间：${entry.labelKey}`);
    const key = entry.labelKey.slice('nav.'.length);
    const valueMatch = new RegExp(`\\b${key}:\\s*['"]([^'"]+)['"]`).exec(navMatch[1]);
    assert.ok(valueMatch, `zh-CN.ts 找不到 ${entry.labelKey} 对应的中文文案`);
    return valueMatch[1];
  });
  assert.deepEqual(
    resolvedLabels,
    EXPECTED_LABELS,
    '侧栏 label 序列：不得出现「首页」；「歌单」自 0.41.0 起以真实功能回归（ADR-0042）'
  );

  // 已删视图的 Lucide 图标不得残留：漏删 import 不会被 eslint 默认规则拦住（步骤 2.5）。
  // ⚠️ `Download`（导入，0.40.0）与 `ListMusic`（歌单，0.41.0）已随真实功能启用，不在禁止清单内。
  for (const icon of ['House']) {
    assert.ok(!new RegExp(`\\b${icon}\\b`).test(source), `router.ts 不应再 import / 使用已删视图的图标 ${icon}`);
  }
});

// ── 断言组 B：路由契约 ───────────────────────────────────────────────────────
test('B. 路由契约：/ 重定向到 /search，已删路由与 name 零残留', () => {
  const source = read(ROUTER_SOURCE);

  assert.match(source, /path:\s*'\/'\s*,\s*redirect:\s*'\/search'/, '根路径必须 redirect 到 /search（搜词是落地页）');
  assert.match(
    source,
    /path:\s*'\/:pathMatch\(\.\*\)\*'\s*,\s*redirect:\s*'\/search'/,
    '未知 hash 兜底也必须落到 /search（不再经 / 多跳一次）'
  );

  const routeNames = [...source.matchAll(/\bname:\s*['"]([^'"]+)['"]/g)].map((match) => match[1]);
  assert.deepEqual(routeNames, EXPECTED_VIEWS, '路由 name 集合必须与侧栏 id 一一对应（不保留别名）');

  for (const forbidden of [
    sym('name: ', "'home'"),
    sym('name: ', "'playlist", "-detail'"),
    sym('component: ', 'Home', 'View')
  ]) {
    assert.ok(!source.includes(forbidden), `router.ts 不得再出现 ${forbidden}`);
  }

  for (const component of [sym('Home', 'View'), sym('Playlist', 'List', 'View'), sym('Playlist', 'Detail', 'View')]) {
    assert.ok(!source.includes(component), `router.ts 不得再引用已删视图组件 ${component}`);
  }
});

// ── 断言组 C：ViewId 契约 ────────────────────────────────────────────────────
test('C. ViewId 联合类型与侧栏 id 集合完全一致', () => {
  const source = read(UI_TYPES_SOURCE);
  const declaration = /export type ViewId\s*=\s*([^;]+);/.exec(source);
  assert.ok(declaration, 'types/ui.ts 里找不到 ViewId 联合类型声明');

  const members = [...declaration[1].matchAll(/['"]([^'"]+)['"]/g)].map((match) => match[1]);
  assert.deepEqual(members, EXPECTED_VIEWS, 'ViewId 必须是这 7 个顶层视图 id（顺序不作要求，集合必须相等）');
});

// ── 断言组 D：死符号零命中 ───────────────────────────────────────────────────
// 跳过构建产物（`node_modules` / `dist` / `out` / `release`）与隐藏目录：它们是**本机构建状态**
// （`dist/`、`out/` 都在 .gitignore 里），不是引用面。包含它们会让本检查依赖「上一次构建是否跑过」，
// 与「环境无关」纪律冲突；源码引用面由下面这四个目录覆盖。
//
// ⚠️ 0.52.0 修正：原值是 `'test'`（仓库里没有这个目录，真实目录是 `tests/`），
// 于是**整个 `tests/` 从未被扫过** —— 而本文件头部第 34 行的验收口径明写扫描面含 `tests/`。
// 洞的后果是：往 `tests/**` 里塞死符号（含本次要登记的一批）永远抓不住，正好是最该抓的地方。
// 修正后 `tests/` 纳入扫描；本文件自身仍由 `findHits` 的 `SELF` 跳过，且所有符号片段化拼出。
const SCAN_ROOTS = ['apps', 'packages', 'tests', 'scripts'];
const SKIP_DIRS = new Set(['node_modules', 'dist', 'out', 'release', 'coverage']);
const SCAN_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.vue', '.js', '.mjs', '.cjs']);

const collectFiles = (dir, files = []) => {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return files; // 该目录在本次检出里不存在（如 scripts/）→ 跳过
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) {
        continue;
      }
      collectFiles(full, files);
      continue;
    }
    if (!entry.isFile() || entry.name.endsWith('.map')) {
      continue;
    }
    if (SCAN_EXTENSIONS.has(path.extname(entry.name))) {
      files.push(full);
    }
  }
  return files;
};

const SCAN_FILES = SCAN_ROOTS.flatMap((root) => collectFiles(path.join(ROOT, root)));

/** 字面量命中点（`<相对路径>:<行号>`），不建正则、不解释转义 —— 死符号都是普通串。 */
const findHits = (pattern, predicate = () => true) => {
  const hits = [];
  for (const file of SCAN_FILES) {
    if (file === SELF || !predicate(file)) {
      continue;
    }
    const text = readFileSync(file, 'utf8');
    let index = text.indexOf(pattern);
    while (index >= 0) {
      const relative = path.relative(ROOT, file).split(path.sep).join('/');
      hits.push(`${relative}:${text.slice(0, index).split('\n').length}`);
      index = text.indexOf(pattern, index + pattern.length);
    }
  }
  return hits;
};

// ⚠️ 刻意**不**含裸 `playlist` / `'playlist'`：那个串在词频统计里指的是**播放队列**
// （`scope: 'library' | 'playlist'`，界面文案「当前播放队列」），与歌单无关。
// 用它做死符号扫描会把禁区文件全部误判成残留。见下面的组 E。
const DEAD_SYMBOLS = [
  sym('Recently', 'Played'),
  sym('recently', '-played'),
  sym('use', 'Recently', 'Played'),
  sym('use', 'Playlists'),
  // ⚠️ 导入视图与其 composable 已随「导入」真实功能重建，不再是死符号（0.40.0）；
  // 但纯 mock 的导入原型数据仍是死符号，保持断言（见下 `sym('MOCK', …)` 那条）。
  sym('MOCK', '_RECENTLY_', 'PLAYED'),
  sym('MOCK', '_PLAYLISTS'),
  sym('MOCK', '_IMPORT_'),
  sym('Home', 'View'),
  sym('Playlist', 'List', 'View'),
  sym('Playlist', 'Detail', 'View'),
  sym('Playlist', 'Card'),
  sym('Cover', 'Card'),
  sym('Mock', 'Badge'),
  sym("'playlist", "-detail'"),
  // 0.52.0：五十音页面整体移除（含只为它存在的第二个影子播放实例）。符号一律片段化拼出，
  // 否则本文件自己就会命中自己（见文件头「自指陷阱」）。
  sym('Goju', 'uon', 'View'),
  sym('Goju', 'uon', 'Word'),
  sym('use', 'Goju', 'uon'),
  sym('use', 'Goju', 'uon', 'Line', 'Playback'),
  sym('GOJU', 'UON', '_GRID'),
  sym('goju', 'uon'),
  sym('Grid', '3x3')
];

const isRendererSource = (file) => {
  const relative = path.relative(ROOT, file).split(path.sep).join('/');
  return relative.startsWith('apps/desktop/src/');
};

test("D. 死符号零命中（含仅对 apps/desktop/src 生效的 'home'）", () => {
  assert.ok(SCAN_FILES.length > 0, `扫描面是空的（--root=${ROOT} 指对了吗？）`);

  for (const symbol of DEAD_SYMBOLS) {
    const hits = findHits(symbol);
    assert.deepEqual(hits, [], `已删符号 ${symbol} 仍有引用：\n  ${hits.join('\n  ')}`);
  }

  // `'home'` 只对渲染层源码生效：其他包/脚本里出现同名单引号串不算残留。
  // 两种引号都查（同组 A/C 的理由：只查一种就会留下一条静默绕过的路）。
  for (const literal of [sym("'", 'home', "'"), sym('"', 'home', '"')]) {
    const homeHits = findHits(literal, isRendererSource);
    assert.deepEqual(homeHits, [], `渲染层源码不得再出现字面量 ${literal}：\n  ${homeHits.join('\n  ')}`);
  }
});

// ── 断言组 E：禁区未被误伤（本任务唯一的高危点）─────────────────────────────
// 这五个文件里的 `'playlist'` 是**播放队列**（界面文案「当前播放队列」），不是歌单。
// 误删/改名它不会报错，只会静默废掉「词频统计 → 当前播放队列」这个统计范围 ——
// 所以这里反向断言：它必须**还在**（组 D 刻意不含裸 `playlist`，就是为了不误报）。
const PLAYBACK_QUEUE_SCOPE_FILES = [
  'apps/desktop/src/shared/types/wordStats.ts',
  'apps/desktop/src/main/handlers/queryHandlers.ts',
  'apps/desktop/src/renderer/composables/useDerivedDataRefresh.ts',
  'apps/desktop/src/renderer/composables/useWordStats.ts',
  'apps/desktop/src/renderer/views/WordStatsView.vue'
];

test("E. 禁区：词频统计的 'playlist'（= 播放队列）未被误删", () => {
  for (const relative of PLAYBACK_QUEUE_SCOPE_FILES) {
    const text = read(path.join(ROOT, relative));
    assert.ok(
      text.includes("'playlist'"),
      `${relative} 里的 'playlist'（播放队列口径）不见了。\n` +
        '  若这是有意的 scope 改名（playlist → queue），那是另一个任务：请连同本断言、' +
        '  change-log 与 prd/design 的禁区清单一起改，别只改代码。'
    );
  }
});
