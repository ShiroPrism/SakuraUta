# 执行计划：桌面端休眠/锁屏唤醒白屏治理与崩溃自愈

> 状态提醒：本计划待用户确认后，先执行 `python ./.trellis/scripts/task.py start .trellis/tasks/12-07-desktop-resume-white-screen` 再进入 Phase 2 实施。

## 有序实施清单

1. **补齐三语原生弹窗文案**（[apps/desktop/src/main/i18n.ts](file:///f:/SakuraUta/apps/desktop/src/main/i18n.ts)）
   - 在 `MainShellMessages.dialogs` 中为 `zh-CN`、`zh-TW`、`en` 补充崩溃超限与窗口无响应弹窗的标题、说明与按钮文案。
2. **实现窗口恢复策略、诊断日志与 Electron 生命周期钩子**（新增 [apps/desktop/src/main/windows/windowRecovery.ts](file:///f:/SakuraUta/apps/desktop/src/main/windows/windowRecovery.ts)）
   - 实现纯策略层：`RecoveryBudget`（滑动窗口 60s / 3 次）、`decideCrashRecovery`、`decideLoadFailureRecovery`、`buildHealthCheckAction`（供 `resume`/`unlock-screen` 探针结果决策）、`formatDiagnosticLine`、`appendDiagnosticLog`（256 KB 上限自动截断、静默容错）。
   - 实现 Electron 接线：`attachMainWindowRecovery`、`attachAppRecoveryHooks`、`recoverMainWindowIfNeeded`、`buildDomHealthProbeScript`（带 3s 超时探针，检查 `document.readyState`、`document.body`、`#app` 子节点）。
   - 处理关键边界：`before-quit` 后停止恢复、原生弹窗防重入锁、窗口关闭清理全部定时器、`Ctrl+Shift+R` / `Cmd+Shift+R` 主进程强刷快捷键、主进程恢复重载不被 `will-navigate` 误拦。
3. **接入主窗口与主进程入口**（[apps/desktop/src/main/windows/mainWindow.ts](file:///f:/SakuraUta/apps/desktop/src/main/windows/mainWindow.ts)、[apps/desktop/src/main/index.ts](file:///f:/SakuraUta/apps/desktop/src/main/index.ts)）
   - `mainWindow.ts`：抽取并导出 `safeSendToWindow`，替换窗口状态 IPC 推送；在 `createMainWindow()` 中接入 `attachMainWindowRecovery`；确保 `loadURL(startUrl)` 恢复重载放行入口 URL。
   - `index.ts`：在 `ready` 接入 `attachAppRecoveryHooks`；在 `second-instance` 调用 `recoverMainWindowIfNeeded`；将 `onLibraryUpdated` 改为 `safeSendToWindow`；同步退出状态标志。
4. **补充离线单元测试与接线护栏**（新增 `apps/desktop/tests/window-recovery.test.mjs`）
   - 验证 `RecoveryBudget` 窗口计数、超限拒绝、窗口滑动过期与 `reset()`。
   - 验证 `decideCrashRecovery` / `decideLoadFailureRecovery` / 健康巡检决策（区分 `clean-exit`、`ERR_ABORTED`、`isQuitting`、GPU 重置重绘、空 `#app` 重载）。
   - 验证 `appendDiagnosticLog` 使用临时目录落盘、内容格式及超过上限后的截断保留行为。
   - 验证 `i18n.ts` 三语恢复弹窗字段完整齐备。
   - 静态/接线断言：`mainWindow.ts` 与 `index.ts` 正确接入恢复钩子与 `safeSendToWindow`，且未新增业务 IPC。
5. **分级验证与桌面端实测**
   - `node --import tsx --test apps/desktop/tests/window-recovery.test.mjs`
   - `pnpm --filter @okashi/desktop typecheck`
   - `pnpm check:architecture`
   - `pnpm --filter @okashi/desktop test`
   - 启动 `pnpm dev:desktop` 实测：确认窗口正常渲染、`<userData>/logs/window-recovery.log` 可按预期写入或可触发 `Ctrl+Shift+R` / 模拟恢复流程（必要时通过 CDP 检查）。
6. **收尾归档准备**
   - 按仓内规范新增 `change-log/<patch-version>.md` 并同步根 `package.json` 与 `apps/desktop/package.json` 修订号（如用户确认发布版本更新），检查 `.trellis` 任务验收条目并按需总结。

## 验证门禁

- 任一测试或 `typecheck` / `check:architecture` 失败必须修复后重跑全量受影响测试。
- 不得修改 `packages/*`，不得向 `window.okashi` 新增业务方法，不得触发 `arch-gate` 违规。

## 回滚点

- 每次修改前 git working tree 干净；若验证失败或出现未预期回归，可直接恢复 `apps/desktop/src/main/i18n.ts`、`mainWindow.ts`、`index.ts` 并删除新增的 `windowRecovery.ts` 与 `window-recovery.test.mjs`。
