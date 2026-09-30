# 执行计划 — 窗口缩放平滑

> 每个阶段末尾有**验证命令**与**回滚点**。`[GATE]` 标记表示必须停下来看证据再继续。

## 阶段 0 · 前置

- [ ] 确认实机在线：`node scripts/cdp-eval.mjs --list`（应列出 okashi 的 page target）。
      不在线 ⇒ 请用户在交互式终端跑 `pnpm dev:desktop`，**不要**尝试在沙箱内起 Electron。
- [ ] 记录基线：`node scripts/cdp-eval.mjs --expr "getComputedStyle(document.querySelector('aside')).transitionProperty"` ⇒ 应输出 `"all"`。

**回滚点 R0**：无改动。

## 阶段 1 · 先写探针（旧行为对拍是它的验收条件）

- [ ] 新建 `scripts/probe-35-window-resize.mjs`，按 `scripts/probe-34-landing-page.mjs` 的骨架
      （裸 WebSocket CDP 客户端、`check()` 汇总、退出码 0/1、`--port` / `--host` 参数）。
- [ ] 实现 viewport 驱动：`Emulation.setDeviceMetricsOverride` 逐步改高度（e.g. 703 → 900 → 620 → 760），
      每一步**改动后立刻**读几何。
- [ ] 实现 AC1 / AC2 断言，AC3 / AC4 草稿，AC5 的代价采样（帧间隔 + longtask）。
- [ ] 根 `package.json` 加 `"probe:window-resize": "node scripts/probe-35-window-resize.mjs"`。

**验证**
```bash
pnpm probe:window-resize     # 期望：AC1 / AC2 在旧代码下【失败】（红）
```
- [ ] `[GATE]` **对拍成立**：AC1 / AC2 在**未改动生产代码**的前提下必须变红。
      若它们已经是绿的，说明断言没抓住现象（很可能是采样时机晚于过渡完成）→ 回到本节重做。

**回滚点 R1**：只新增探针与一条 script 入口，删掉即可。

## 阶段 2 · 收窄外壳过渡属性（R1）

- [ ] `SidebarNav.vue:3`：`transition-all duration-200 ease-in-out`
      → `transition-[width] duration-[var(--ok-motion-base)] ease-[var(--ok-ease)]`
- [ ] `SidebarNav.vue:14`：同上，属性收窄为 `max-width`
- [ ] `SidebarNav.vue:38`：同上，属性收窄为 `max-width`

**验证**
```bash
pnpm probe:window-resize                 # 期望：AC1 / AC2 / AC4 转绿
node scripts/cdp-eval.mjs --expr "location.reload()"   # HMR 承不住类名/签名变更，先硬刷
pnpm --filter @okashi/desktop build
pnpm lint
```
- [ ] 实机复核（**这步只能人看**）：点侧栏收起/展开，折叠宽度动画仍在、无跳变。

**回滚点 R2**：`git checkout -- apps/desktop/src/renderer/components/navigation/SidebarNav.vue`

## 阶段 3 · 窗口底色跟随主题（R2）

- [ ] `main/windows/mainWindow.ts`：
      - `createMainWindow` 的 `new BrowserWindow({...})` 加 `backgroundColor: '#111113'`；
      - 新增 `ipcMain.handle('window-set-background-color', ...)`：校验入参白名单（`#fafafa` / `#111113`），
        `win.setBackgroundColor(value)`，**返回 `win.getBackgroundColor()`**。
- [ ] `preload/preload.ts`：新增 `windowSetBackgroundColor: async (color: string) => ipcRenderer.invoke('window-set-background-color', color)`。
- [ ] `useAppearance.ts`：在 `watch(themeMode, ...)` 里，与 `dataset.theme` 一并把主题底色交给主进程。
      底色常量取 `#fafafa` / `#111113`，与 `App.vue` 主题块里的 `--ok-base` 对齐（**加注释写明两处必须同步**）。

**验证**
```bash
pnpm typecheck && pnpm --filter @okashi/desktop build && pnpm lint
pnpm probe:window-resize                 # 期望：AC3 转绿
```
- [ ] 实机复核：切主题 → 主进程底色跟着变（探针 AC3 已断言，此处只确认无控制台报错）。
- [ ] ⚠️ 改的是 `main/**` 与 IPC ⇒ **必须重启 dev**（HMR 无效），由用户重启后重跑探针。

**回滚点 R3**：三个文件各自 `git checkout --`。

## 阶段 4 · 离散跳变缓动（**条件门已通过**，落地）

**已完成的判定**：2026-09-24 实测一次全量强制重排 median **0.1ms**（max 2.5ms，2004 节点）
⇒ 按 `--ok-motion-base` 200ms / 约 12 帧估算，累计重排成本约 1.2ms，远低于「吃掉主线程」的量级。
详见 `design.md §4.1`。**因此本阶段落地，不再可否决。**

- [ ] 新增 `renderer/composables/useShellResizeEasing.ts`：
      - 模块级 `ref<boolean>`（**不要**每次调用新建 ref —— 与 `useWindowControls` 同款单例理由）；
      - 订阅 `window.okashi.onWindowMaximizedChange` 与 `onWindowFullscreenChange`；
      - 收到事件 → 置 true → `--ok-motion-base` + 余量后置 false；**不用定时器轮询**；
      - 订阅/退订按**引用计数**（`App.vue` 是唯一消费者，但保持与既有惯例一致）；
      - 返回**只读投影** `shellEasing`。
      ⚠️ **不得**改动 `useWindowControls` 的 `reconcileWindowState`（轮数 / 最短观测窗口 / 世代守卫一丝不许动），
      也不要往它里面塞这个开关 —— 它是另一个关注点。
- [ ] `App.vue`：
      - 根元素 `div.okashi-theme.relative.isolate.h-screen.w-screen.overflow-hidden` 绑
        `:class="{ 'ok-shell-easing': shellEasing }"`（⚠️ 根元素已有 `:data-theme`，别写丢）；
      - 全局 `<style>` 里加 `.ok-shell-easing { transition: width var(--ok-motion-base) var(--ok-ease), height var(--ok-motion-base) var(--ok-ease); }`；
      - **不加** `will-change`（页面上长期挂 `will-change` 会常驻合成层，反噬内存）。
- [ ] `DESIGN.md §6`：新增**例外 3（侧栏折叠）**与**例外 4（窗口离散尺寸跳变）**。
      ⚠️ **两条分开写**，判据不同（见 `design.md §4.4`）；**不要**并入例外 2 —— 例外 2 的边界③
      （`overflow: hidden` 把重排锁在该面板的滚动容器内）对侧栏折叠**不成立**。
- [ ] 新增 `docs/adr/0036-shell-size-transitions.md`。
- [ ] `SidebarNav.vue:26` 的内联 `duration-150` → `duration-[var(--ok-motion-quick)]`
      （`--ok-motion-quick` = 120ms，与 150ms 同档；这是「禁内联 `transition-duration`」的收口）。

**验证**
```bash
pnpm probe:window-resize      # 期望：新增的 AC5 转绿，总数 11 → 13
pnpm --filter @okashi/desktop build && npx eslint <改动的文件>
grep -n "例外 3\|例外 4" DESIGN.md      # 应有命中
```
- [ ] `[GATE]` 实机肉眼复核（**只有人能判**）：窗口切到前台后点最大化 / 还原，
      内容应「缓动追上」新尺寸而不是瞬变；**拖拽边框缩放必须仍然跟手无滞后**。
      ⚠️ 若窗口被遮挡则 Chromium 不产帧、缓动根本不会推进 —— 那种环境下**不要**据此下结论。

**回滚点 R4**：撤销本阶段全部改动（含 DESIGN / ADR）即回到「只交付决策一 + 决策二」的状态；
代码侧只需删掉 `useShellResizeEasing.ts` + `App.vue` 的两处接线。


## 阶段 5 · 收口

- [ ] `pnpm probe:window-resize` 全绿。
- [ ] 重跑一次阶段 1 的对拍结论（撤除式验证已完成，此处只记录）。
- [ ] 写 `change-log/0.35.0.md`：结论先行 / 根因（含实测的 `transition-property = all` 证据）/
      修法 / 验证表（门禁 + 探针条数 + 人工项）/ 影响面与回滚 / 升级注意（若新增 IPC 需要说明）。
- [ ] 交 `trellis-check` 子代理复核（spec 合规 + lint/type-check）。
- [ ] 提醒用户 `pnpm dev:cli -- rebuild` **不需要**（本任务不碰索引 / 分词 / schema）。

## 完成判据

- [ ] AC1–AC7 全部有结论（通过 / 或按证据否决并写明）。
- [ ] 探针在根 `package.json` 有入口，且能独立运行。
- [ ] 无新增 JS 尺寸轮询 / 常驻 timer。
- [ ] `DESIGN.md` / `docs/adr/` / `change-log/` 三处与该版本实际行为一致（改动前做「失效陈述扫描」）。
