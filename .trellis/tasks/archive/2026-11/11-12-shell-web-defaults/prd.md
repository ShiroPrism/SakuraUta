# 桌面外壳：收口网页遗留快捷键、缩放与拖放导航

## Goal

禁用 Ctrl+A 整页选择（输入框放行）、锁死 Ctrl+滚轮/捏合缩放、显式绑定 F11 全屏、阻断拖放与外部导航跳转；含验证文档与 change-log。

## 现状事实（调研结论，Windows / Electron 42.8.0）

- Windows/Linux `Menu.setApplicationMenu(null)`；macOS 最小菜单不含 `selectAll` role ⇒ Ctrl+A 是 Blink 渲染层编辑命令，与菜单无关，现在会选中整页。
- 菜单为 null 后以下快捷键**已天然失效**，不需要写代码：Ctrl+R/F5、Ctrl+F、Ctrl+P、Ctrl+Shift+I/F12、Ctrl+U、Ctrl+±/0、Alt+←/→、鼠标侧键（仅发 `app-command`）、Ctrl+W。
- `Ctrl+C/X/V/Z` 与输入框内 Ctrl+A 仍生效，属于必须保留的原生编辑能力。
- **Ctrl+滚轮缩放仍生效**（`webContents 'zoom-changed'`，content 层，与菜单无关）；捏合视觉缩放 Electron 默认已关闭。
- **F11 实际未绑定**（Electron 无内建 F11；`mainWindow.ts` 注释把它当 OS 侧来源，失真）。全屏按钮路径正常。
- 应用没有任何拖放导入/拖放处理；路由为 hash 模式，`will-navigate` 不拦 hash 变化。
- ADR-0033 决策 3 明文：**不新增全局 `user-select` 规则**，哪些面可选逐面决定；歌词/字幕正文已是 `select-none`，元信息页签与视频错误块是 `select-text`。本任务不推翻该决策。

## Requirements

### R1 Ctrl+A 整页选择

- 渲染层 `document` 级 keydown（capture）拦截 `Ctrl/Cmd + A`（无 Alt/Shift）。
- 放行条件：焦点元素是 `HTMLInputElement` / `HTMLTextAreaElement`，或 `document.designMode === 'on'`；其余场景一律 `preventDefault`，**即使已有拖选选区**。
- 不改变 `user-select` 现状（ADR-0033 保持有效）。

### R2 原生编辑能力保留

- 输入框/文本域内 `Ctrl+A/C/X/V/Z`、`Delete`、`Home/End`、方向键、IME 全部保持原生行为。
- 非折叠选区的 `Ctrl+C` 放行（不拦复制路径）。
- 不拦 `Ctrl+Insert` / `Shift+Insert`。

### R3 页面缩放锁死（主进程）

- `webContents.on('zoom-changed')` 中 `preventDefault()`。
- `webContents.setVisualZoomLevelLimits(1, 1)`（纵深；防止未来放开视觉缩放）。
- 页面加载完成后 `setZoomFactor(1)`，同时创建时设一次 1.0（Chromium 按 origin 持久化缩放，历史缩放必须先归位）。

### R4 F11 全屏（主进程）

- `webContents.on('before-input-event')` 拦 `keyDown` 的 F11，跳过 `isAutoRepeat`，复用现有全屏切换逻辑（提取为窗口级函数，IPC 与 F11 共用）。
- 不使用 `globalShortcut`（避免应用未聚焦也响应）；输入框聚焦时同样生效；不绑定 Escape 退全屏。

### R5 拖放与导航

- 渲染层仅在 `dataTransfer.types` 含 `Files` 时对 `dragover` / `drop` preventDefault（阻止文件拖入导航，同时保留把文本拖进输入框的原生编辑行为）。
- 主进程 `will-navigate` 作为兜底：只放行与当前页面 `protocol + host + pathname` 完全一致的目标（保证 dev HMR 刷新 / reload 可用），其余一律 `preventDefault`。

### R6 文档

- `.agents/skills/project-verify/references/desktop-shell.md` 补快捷键/缩放/导航回归条目。
- `change-log/0.68.1.md` 记录本次行为变化（同版本合并，不升版本）。

## 追加（同日）：播放队列底部分页样式对齐搜词页

用户追加：播放队列底部「显示更多」上下留白过大，与搜词页不一致。

- `PlaybackQueueList` 曲目模式去掉列表尾部 `pb-14` 与分页块 `pb-16`；分页块 class 与 `SearchResultsPanel` 完全一致（`mt-3 px-[14px] py-2`）。
- 实机（曲目队列 400/1705）：末行到按钮 24px（原 80px）、计数下方 8px（原 72px）；命中队列分支口径不变，两条队列一致。

## Non-goals

- 不做全局 `user-select: none`（不推翻 ADR-0033）。
- 不设 `webPreferences.devTools: false`（菜单为 null 已无入口；保留打包产物可调试）。
- 不新增自定义右键菜单。
- 不改应用自有快捷键（Escape、方向键、Enter/Space、Ctrl+Enter）。
- 不新建 Electron e2e 基建；验证以脚本化 CDP + 手动矩阵为准。

## Acceptance Criteria

- [x] 搜索框聚焦按 Ctrl+A 选中输入内容；歌词区/列表/设置页聚焦按 Ctrl+A 无任何选区。
- [x] 输入框内 Ctrl+C/V/X/Z、Delete、Home/End、方向键与 IME 正常（护栏只匹配 Ctrl/Cmd+A，编辑键路径未改动）。
- [x] Ctrl+滚轮不再改变页面缩放；重启后 `zoomFactor` 仍为 1.0；捏合不缩放。
- [x] F11 切换全屏且标题栏图标同步；输入框聚焦时生效；按住不连发。
- [x] 拖文件进窗口不跳转、不丢当前状态；把文本拖进输入框仍可插入。
- [x] 正常 hash 路由切换与 dev HMR 刷新不被 `will-navigate` 拦截。
- [x] `pnpm typecheck`、`pnpm check:architecture`、`pnpm --filter @okashi/desktop build` 通过。
- [x] `desktop-shell.md` 与 `change-log/0.68.1.md` 已更新。
