# 执行计划：Lindera 分词页面

验证命令约定（本机 bash PATH 残缺，统一走 PowerShell）：

```powershell
cd D:\other-project\Sakura_Uta
$env:PYTHONIOENCODING="utf-8"

# 类型检查 / 构建
node node_modules/typescript/bin/tsc -p apps/desktop/tsconfig.json --noEmit
pnpm --filter @okashi/desktop build

# 单测（包级）
node node_modules/tsx/dist/cli.mjs --test "packages/*/tests/*.test.ts"
```

> 注意：`packages/*` 本任务零改动，`pnpm typecheck` 只需在收尾时跑一次全量。

---

## 阶段 0：契约先行（可独立验证）

- [ ] **S0.1** 新建 `apps/desktop/src/shared/types/tokenize.ts`：`TokenLang`、`TokenizeApiRequest`、`TokenizeLineResult`、`TokenizeApiResponse`。
- [ ] **S0.2** `shared/types/tokenization.ts`：`TokenDetail` 加 `lang?: TokenLang`。
- [ ] **S0.3** 写一条编译期锁定断言，防止 `TokenLang` 与 `@okashi/jp-nlp` 的 `LanguageCode` 漂移：
      在 `shared/types/tokenize.ts` 内用 `import type { LanguageCode } from '@okashi/jp-nlp'` **仅做类型断言**（`type _Assert = TokenLang extends LanguageCode ? true : never`）。
      若 `shared` 层不允许依赖 `@okashi/*`，改为在主进程侧的 `tokenizeHandlers.ts` 里断言（那里本来就 import 运行包）。
- [ ] **S0.4** 新增 `main/handlers/tokenizeHandlers.ts`：`handleTokenizeRequest(req, res, tokenize)`。
      - 路由判定 `req.method === 'POST' && req.url === '/api/tokenize'`
      - body 读取（含 413 上限判断）、JSON 解析、`text` 类型校验
      - 调用注入的 `tokenize(text)`，`res.writeHead(200)` 回写 `TokenizeApiResponse`
      - 异常 → `500 { error: 'Tokenize failed' }`（与 `queryHandlers.handleSearchRequest` 同款）
- [ ] **S0.5** `main/services/searchRuntime.ts` 加 `handleTokenize(text: string): Promise<TokenizeApiResponse>`：
      - 切行 `text.replace(/\r\n?/g, '\n').split('\n')`
      - `getAnalyzer()?.analyzeBatch(lines)`；analyzer 为 null → 抛错（handler 转 500）
      - 逐行映射为 `TokenizeLineResult`：`lang = tokens[0]?.lang ?? null`；`romaji = reading ? toRomajiFromKana(reading) : undefined`
      - 汇总 `lineCount` / `tokenCount` / `engine: { mode: 'normal' }` / `elapsedMs`
- [ ] **S0.6** `main/server/apiServer.ts`：import `handleTokenizeRequest`，在 `/api/search` 之后注册一行。
      **主进程改动不热更新 → 必须重启应用才能验证后端。**

**验证门 0**（必须重启应用后执行）：

```powershell
$body = '{"text":"食べる、走る。`nまだ`n`nHello world"}'
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:3001/api/tokenize -ContentType 'application/json' -Body $body | ConvertTo-Json -Depth 6
```

预期：4 个 `lines`（含 index 2 的空行 `tokens: []`）；日语行的 token 有 `reading`/`romaji`/`pos`，`lang='ja'`；`Hello world` 行 `lang='en'`；`tokenCount` 与可见 token 数一致。

- [ ] **门 0 未过不得进入阶段 1**（前端 90% 的调试成本都来自后端契约不对，必须先把这一层钉死）。

---

## 阶段 1：共享重构（先做，让阶段 2 直接复用）

- [ ] **S1.1** 新建 `renderer/utils/tokenDisplay.ts`：
      - `SYMBOL_POS_PATTERN = /^(記号|補助記号|空白|unknown)$/`
      - `hasDisplayableSurface(surface)`、`isSymbolPos(pos?)`、`isDisplayableToken(token)`
      - **逐条等价搬移** `TokenizationPanel.vue:112-133` 的三重判定，不改写条件
      - 另导出 `classifyPos(pos?)` → `'content' | 'particle' | 'other'`（供词块三级层级用，新逻辑，不影响既有判定）
- [ ] **S1.2** `renderer/components/TokenizationPanel.vue`：删掉内联判定，改 `import { isDisplayableToken } from '../utils/tokenDisplay.js'`，`displayableTokens` 变成 `props.lineTokens?.tokens.filter(isDisplayableToken)`。
- [ ] **S1.3** 新建 `renderer/composables/useWordDetailPopup.ts`：
      - 从 `useTokenization.ts:181-243` 等价搬移 `fetchWordDetail` / `openWordPopup` / `closeWordPopup` 与 5 个状态 ref
      - 签名：`useWordDetailPopup(options?: { onBeforeOpen?: () => void })`
      - **返回值字段名与 `useTokenization` 现状完全一致**：`selectedToken` / `wordDetail` / `isLoadingWordDetail` / `isWordPopupVisible` / `wordPopupPosition` / `openWordPopup` / `closeWordPopup`
      - `openWordPopup` 内先 `options?.onBeforeOpen?.()`，再定位、再取数（顺序与现状一致）
- [ ] **S1.4** `renderer/composables/useTokenization.ts`：删除搬走的代码，内部 `const popup = useWordDetailPopup({ onBeforeOpen: () => options.onOpenWordPopup?.() })`，`return` 里用 `...` 展开 popup 的 7 个字段。**`App.vue` / `TokenizationPanel.vue` 不得改动。**

**验证门 1**：

```powershell
pnpm --filter @okashi/desktop build
```

构建通过 + 代码检视确认 `useTokenization` 的 return key 集合未变（可用 `git diff` 直读）。

---

## 阶段 2：页面骨架与展示

- [ ] **S2.1** 新建 `renderer/composables/useTokenizer.ts`：
      - 状态：`inputText` / `result` / `isLoading` / `error` / `activeTab` / `hideSymbols`
      - `analyze()`：空输入直接返回；`POST /api/tokenize`；非 2xx 抛错并写入 `error`；`finally` 复位 loading
      - `clearInput()` / `fillSample()` / `copyResultJson()`（`navigator.clipboard.writeText`，带 2s 成功标记）
      - 派生：`displayLines`（按 `hideSymbols` 过滤 token，但**保留空行条目**）
      - 内部使用 `useWordDetailPopup()` 提供词块点击
      - 竞态：用递增 `seq` 作废在途响应（照 `useWordStats` 的做法）
- [ ] **S2.2** 新建 `renderer/components/tokenizer/TokenLineFlow.vue`：
      - Props `{ line: TokenizeLineResult; displayTokens: TokenDetail[]; hideSymbols: boolean }`，Emit `select: [token, event]`
      - 左侧行号（`tabular-nums`，`text-[var(--ok-text-muted)]`），右侧词块流（`flex flex-wrap gap-1.5`）
      - 空行 → 保留占位（虚线框 + 「空行」）；有文本但 `displayTokens` 为空 → 「该行无 token」
- [ ] **S2.3** 新建 `renderer/components/tokenizer/TokenTable.vue`：
      - Props `{ rows: Array<{ lineIndex: number; token: TokenDetail; seq: number }> }`，Emit `select`
      - 列：`# / 词形 / 词典形 / 读音 / 罗马音 / 词性 / 语种`，`<caption class="sr-only">`
      - 行可点（`cursor-pointer hover:bg-[var(--ok-surface-2)]`），`<tr>` 加 `tabindex="0"` + `@keydown.enter` 键盘可达
- [ ] **S2.4** 新建 `renderer/views/TokenizerView.vue`（照 `WordStatsView.vue` 的骨架）：
      - 外层 `flex h-full flex-col p-6`；输入卡片 = `rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)] p-5`
      - `<textarea>`：`rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-3 py-2`，与 `Input.vue` 的 h-9/px-3/rounded-md/ring 约定对齐，`focus-visible:ring-2 ring-ring outline-hidden`
      - 主 CTA「分析」= 唯一品牌按钮（`bg-[var(--ok-brand)] text-[var(--ok-brand-foreground)]`）；「清空」「填入示例」「复制 JSON」为次级/ghost
      - `Ctrl/Cmd+Enter` 提交（`@keydown.meta.enter` / `@keydown.ctrl.enter`）
      - `Tabs`：分かち書き / 词表；工具行放「隐藏符号/未知词」开关 + 耗时/token 数摘要
      - 引擎未就绪提示：结果中出现 `pos === 'unknown'` 的 token 占比 ≥ 90% 时提示确认词典资产
      - 挂 `WordDetailPopup`（复用，props 接 `useTokenizer` 透出的弹窗状态）
- [ ] **S2.5** 注册：`types/ui.ts` 的 `ViewId` 加 `'tokenize'`；`useNavigation.ts` 的 `SIDEBAR_ITEMS` 在 `import` 之前插入 `{ id: 'tokenize', label: '分词', icon: ScanText, view: 'TokenizerView' }`；`App.vue` 加 import + `v-else-if` 分支 + `PAGE_TITLES.tokenize = '分词'`。

**验证门 2**：

```powershell
pnpm --filter @okashi/desktop build
```

渲染进程热更新，无需重启（仅前端改动）。用 playwright-electron 打开页面截图确认骨架渲染。

---

## 阶段 3：实机验证（playwright-electron）

- [ ] **S3.1** `browser_tabs(action: 'list')` 找到 okashi 窗口；若未运行，先提示用户 `pnpm dev:desktop`（主进程改动必须重启）。
- [ ] **S3.2** 导航到分词页：优先 `browser_evaluate` 内直接改 `localStorage['okashi:desktop-nav']` 后刷新；**不要**依赖 `browser_click` 点侧栏（应用持续动画会让 Playwright stability 等待 5s 超时）。
- [ ] **S3.3** 输入：`browser_evaluate` 注入 `textarea.value = ...` + `dispatchEvent(new Event('input', { bubbles: true }))`（Vue 受控输入必须派发真实事件）。
- [ ] **S3.4** 提交：同样在 `browser_evaluate` 内对按钮派发 `click()`。
- [ ] **S3.5** 断言用 `browser_evaluate` 读 DOM（`getBoundingClientRect` + `textContent`），**不只信截图**。
- [ ] **S3.6** 截图：`browser_take_screenshot`；若卡在 "fonts loaded" 超时或返回陈旧帧，走兜底
      `node outputs/cdp-shot.mjs <pageId> outputs/tokenizer-page.png`（直连 `ws://127.0.0.1:9222/devtools/page/<id>`）。
- [ ] **S3.7** 覆盖 AC1–AC9：换行/空行、纯符号行、开关切换、点词块开弹窗、复制 JSON、错误态。
- [ ] **S3.8** 回归 AC12/AC13：切到播放界面分词面板 + 歌词统计页，各截一图对比改动前行为。
- [ ] **S3.9** AC16/AC17 副作用核对：

```powershell
# 使用前后各跑一次，行数必须不变
node -e "const D=require('better-sqlite3');const db=new D('data/okashi.sqlite',{readonly:true});console.log(db.prepare('select count(*) c from song_lyrics').get(),db.prepare('select count(*) c from lyric_tokens').get());db.close()"
```

---

## 阶段 4：收尾

- [ ] **S4.1** 更新 `CONTEXT.md` 词条：**分词调试（Tokenizer Debug）**、**分词行（Tokenized Line）**、**引擎路由语种（Routed Language）**。
- [ ] **S4.2** 新建 `docs/adr/0019-tokenizer-debug-page.md`，记录"调试页展示引擎直出 token、与入库/派生数据解耦"这条决策（含与播放面板过滤口径的刻意分叉）。
- [ ] **S4.3** 更新 `apps/desktop/AGENTS.md` 验证重点：新增一条「改分词调试页」的回归说明（不改 AGENTS 的边界章节）。
- [ ] **S4.4** 新增 `change-log/0.19.0-*.md`（次版本：新增一个视图 + 一处受控重构）。
- [ ] **S4.5** 全量验证：

```powershell
node node_modules/typescript/bin/tsc -p tsconfig.base.json --noEmit   # 若存在全量入口则用之，否则逐个包
pnpm --filter @okashi/desktop build
node node_modules/tsx/dist/cli.mjs --test "packages/*/tests/*.test.ts"
```

- [ ] **S4.6** AC14/AC15 搜索回归矩阵（桌面端点搜索验证）。
- [ ] **S4.7** `git status` 核对改动面 = 计划清单，无意外文件。

---

## 回滚点

| 点 | 动作 |
|---|---|
| 门 0 失败 | 只回退阶段 0 的 3 个文件，无渲染层改动 |
| 门 1 失败 | 回退 `tokenDisplay.ts` + `useWordDetailPopup.ts` 及 2 个消费方重构；阶段 2 未开始，干净 |
| 阶段 2 失败 | 页面未注册进侧栏则完全不可达；回退 8 个新文件 + 3 处注册点 |
| 阶段 3 发现回归 | 优先回退阶段 1 的重构（R8），保留独立的新页面（其不依赖重构） |

---

## 验证记录（2026-09-14 实机）

实机环境：用户手动启动 `pnpm dev:desktop`（PID 30748，09:53），playwright-electron MCP 接管 `127.0.0.1:9222`。

### 门 0 · 后端契约

`POST /api/tokenize`（`食べる、走る。\nまだ\n\nHello world`）→ 200，4 行（index 2 空行 `tokens: []`、`lang: null`）、`tokenCount: 7`、`engine.mode: normal`；日语行带 `reading`/`romaji`/`pos` 且 `lang: 'ja'`，`Hello world` 行走 en 路径得 `lang: 'en'`；`記号-読点`/`記号-句点` 原样直出。**一次通过。**

### AC 结果

| AC | 结果 | 证据 |
|---|---|---|
| AC1 | ✅ | 侧栏「分词」位于五十音与导入之间；标题栏「分词」；`localStorage` 导航持久化生效 |
| AC2 | ✅ | 分析后词块流出现；词表 8 列（`# / 行 / 词形 / 词典形 / 读音 / 罗马音 / 词性 / 语种`）、11 行 |
| AC3 | ✅ | 「填入示例」填入 4 行示例；`Ctrl+Enter` 提交得 4 行 / 14 token |
| AC4 | ✅ | 4 行输入逐行成行；空行显示「空行」占位；行号 1..4 与输入对齐 |
| AC5 | ✅ | `。。。` 行显示「该行无 token」；`♪ー々` 行 `ー`/`々` 正常出词 |
| AC6 | ✅ | 开关切换后 11 → 9 行（`、`/`。` 消失），摘要显示「已隐藏 2 个符号/未知词」，`aria-pressed` 正确 |
| AC7 | ✅ | 点「食べる」→ 弹层显示「明鏡日汉双解辞典 / JMdict」词条，3 个沙箱 iframe 自适应高度 |
| AC8 | ✅ | 「已复制」（见下方修正 2） |
| AC9 | ✅ | 输入全 `unknown` 时展示词典未就绪提示；HTTP 错误走 `error` 分支 |
| AC10 | ✅ | 播放面板「约/ガールズ/の」等 token 与调试页同源判定一致 |
| AC11 | ✅ | 含 kana → `ja`；纯拉丁 → `en`；纯汉字「漢字」→ `zh` 且读音为 `han4 zi4`（ADR-0009 现象可见） |
| AC12 | ✅ | 播放面板 5 张 token 卡片渲染正常；点卡片弹词典；**点卡片会暂停播放**（`onOpenWordPopup` 语义保留）；切歌后弹窗关闭 |
| AC13 | ✅ | 统计页 200 行 / 「共 222165 次 · 19395 个单词」；行点击弹出「する」56 条词典条目 |
| AC14 | ✅ | 可愛い 67 / かわいい 55 / 痛い 127 / 押し寄せる 9 / 仕込む 1 / 騙す 22 / だます 7 |
| AC15 | ✅ | 梦 1068、铁 8 = 鐵 8、愛 1019、風 439、金輪際 72（`副詞-一般` 整词，ADR-0010） |
| AC16 | ✅ | 连续 15 次 `/api/tokenize` 前后 `song_state/song_lyrics/lyric_tokens` 三表行数完全相同 |
| AC17 | ✅ | 同一期间 `/api/library-revision` 恒为 `0`（未 emit） |
| AC18 | ✅ | `pnpm --filter @okashi/desktop build` 通过（2474 modules，renderer 产物 1.07 MB） |

### 实测中发现并修掉的问题（3 处）

1. **错误的相对导入**（严重）：`TokenLineFlow.vue` 里 `../utils/tokenDisplay.js` 应为 `../../utils/`。`tsc` **不检查 `.vue`**，因此类型检查放行；运行时 Vite 返回 500、页面白屏。→ 已修。教训写入 `apps/desktop/AGENTS.md` 与项目记忆：`build` 才是有效门禁。
2. **剪贴板静默失败**：`navigator.clipboard.writeText` 在 `document.visibilityState === 'hidden'`（窗口在后台）时抛 `NotAllowedError`，按钮直接变「复制失败」。→ 加 `execCommand('copy')` 兜底。
3. **错误码不精确**：请求体非法 JSON 走到 500。→ 识别 `SyntaxError` 返回 400。（此条为纯主进程改动，**需重启应用后复核**。）

### 未覆盖

- `decompose` / 强制语种 / `details[]`——按 D3 明确不做。
- 输入 200k 字符上限返回 413：仅代码路径核对，未实发超大请求（避免占用 worker）。

