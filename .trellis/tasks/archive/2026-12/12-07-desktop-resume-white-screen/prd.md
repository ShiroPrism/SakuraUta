# 修复系统休眠/锁屏唤醒后桌面端白屏不可用

## 背景与问题

在 Windows 本地开发（`pnpm dev:desktop`，渲染层走 `ELECTRON_RENDERER_URL`）及打包桌面端场景下，应用留在后台且电脑经过休眠/锁屏唤醒后，主窗口会变成整页白屏：

1. 本项目主窗口采用 `frame: false` 无边框设计且 Windows 下菜单栏置空（`Menu.setApplicationMenu(null)`），一旦渲染进程崩溃、GPU 合成器上下文丢失或页面加载失效，自定义的标题栏与关闭/最小化按钮会随之消失，且无默认 `Ctrl+R` 刷新入口。
2. 主进程目前缺少 `render-process-gone`、`child-process-gone`、`unresponsive`、`did-fail-load` 以及 `powerMonitor`（休眠/唤醒/锁屏/解锁）等生命周期监听与自愈逻辑。
3. 单实例锁（`second-instance`）再次唤起窗口时仅执行 `restore()` 与 `focus()`，未检查渲染进程是否已崩溃，导致重新点击应用图标仍拉回同一块白屏，用户只能通过任务管理器强杀进程。

## 目标

1. **故障可观测（诊断日志）**
   - 主进程持久化记录渲染进程崩溃（`render-process-gone`，含 `reason` 与 `exitCode`）、GPU 等子进程异常（`child-process-gone`）、窗口假死（`unresponsive` / `responsive`）、主文档加载失败（`did-fail-load`）以及系统电源/锁屏事件（`suspend` / `resume` / `lock-screen` / `unlock-screen`）。
   - 日志写入 `<userData>/logs/window-recovery.log`，具备单文件容量上限与自动截断保护，便于区分根因（GPU 驱动重置丢上下文 vs 渲染进程崩溃/OOM vs 开发端口断开）。
2. **自动恢复与防死锁**
   - **渲染进程崩溃自愈**：`render-process-gone` 发生非正常退出时，在受控的滑动窗口重试预算内自动延迟重载主窗口；超过预算上限时停止自动重试，弹出原生系统对话框（支持 `zh-CN` / `zh-TW` / `en`）供用户选择“重新加载”或“退出应用”，既避免 OOM 死循环，也避免无边框窗口被彻底困死。
   - **唤醒与解锁后主动巡检**：系统从休眠唤醒（`resume`）或解锁屏幕（`unlock-screen`）后，自动检测主窗口是否已崩溃、是否发生过 GPU 进程重置或根容器（`#app`）空挂载；优先触发界面重绘（`invalidate()`），必要时按预算自动重载。
   - **窗口假死兜底**：`unresponsive` 持续超过宽限期时弹出原生对话框，允许用户“继续等待”、“重新加载”或“退出应用”。
   - **唤起与聚焦兜底**：`second-instance`、窗口 `restore` / `focus` 时若检测到渲染进程已崩溃，立即触发恢复，不再把死白屏拉回前台。
   - **手动逃生快捷键**：提供主进程级强制刷新快捷键（Windows/Linux `Ctrl+Shift+R`，macOS `Cmd+Shift+R`），在渲染层无响应但键盘事件仍可达主进程时可手动恢复。
3. **安全与架构边界**
   - 开发态（`ELECTRON_RENDERER_URL`）与打包态（`file://.../index.html`）恢复行为一致。
   - 不默认关闭 GPU 硬件加速，避免影响视频播放与歌词/GSAP 动画流畅度。
   - 保持业务通道 HTTP-first 与 IPC 原生面白名单边界，不新增业务 IPC 通道；`main/index.ts` 只做钩子接线。

## 非目标

- 不修改 `packages/*` 任何包。
- 不重构渲染层业务状态持久化或播放进度断点续播机制。
- 不默认禁用硬件加速（`app.disableHardwareAcceleration()`），仅在后续实测日志确认特定环境确实需要时再单独评估设置开关。

## 验收标准

- [x] **AC-1 诊断日志落盘与容量保护**：崩溃、GPU 等子进程退出、加载失败、假死与电源/锁屏唤醒事件均能按统一格式追加写入 `<userData>/logs/window-recovery.log`；日志超过上限时自动截断保留最新部分，且写盘异常不会影响主进程运行（纯函数与临时目录写盘/截断单测已通过）。
- [x] **AC-2 崩溃自动恢复与超限原生弹窗**：主窗口 `render-process-gone` 非正常退出时在重试预算内自动重载恢复；连续崩溃超出滑动窗口预算时弹出三语原生对话框，提供“重新加载”（重置预算并重载）与“退出应用”选项，且应用退出阶段不再触发恢复（决策逻辑、三语文案与主进程接线已通过单测/类型检查）。
- [x] **AC-3 休眠唤醒与 GPU 重置恢复**：发生 `powerMonitor` 的 `resume` / `unlock-screen` 后自动执行窗口健康巡检——若已崩溃则按预算重载；若经历 GPU 进程重置则触发 `invalidate()` 重绘；若探针超时或 `#app` 为空则按预算重载；正常情况下不打断用户当前页面（决策逻辑与主进程接线已通过）。
- [x] **AC-4 窗口假死宽限期弹窗**：`unresponsive` 触发并在宽限期内未恢复 `responsive` 时弹出原生对话框（等待 / 重新加载 / 退出），若在宽限期内恢复则自动取消弹窗；同一时刻不重复堆叠原生恢复弹窗（已接入 `windowRecovery.ts` 并通过类型检查）。
- [x] **AC-5 唤起兜底与手动强刷**：`second-instance` 与窗口 `restore` / `focus` 遇到崩溃窗口时能自动恢复；`Ctrl+Shift+R`（macOS `Cmd+Shift+R`）可触发主进程重载；主进程向窗口推送事件（`window-*-state`、`library-index-updated`）前具备销毁/崩溃态安全防护（接线契约单测已通过）。
- [ ] **AC-6 门禁与桌面端实测**：新增生命周期恢复单元测试覆盖核心决策、预算、日志截断、三语文案与主进程接线，`pnpm --filter @okashi/desktop typecheck`、`pnpm check:architecture` 与 `pnpm --filter @okashi/desktop test` 已全部通过；尚待你重启本地 `pnpm dev:desktop` 实测（修改 `main/**` 后需重启 dev 进程）验证休眠/锁屏唤醒与 `Ctrl+Shift+R` 实际表现。
