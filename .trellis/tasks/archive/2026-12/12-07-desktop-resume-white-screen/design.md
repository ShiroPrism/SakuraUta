# 技术设计：桌面端休眠/锁屏唤醒白屏治理与崩溃自愈

## 1. 现状分析

核查主进程代码后，发现导致“休眠/锁屏唤醒后整页白屏且无法关闭”的直接缺口如下：

- [mainWindow.ts](file:///f:/SakuraUta/apps/desktop/src/main/windows/mainWindow.ts#L42-L104)：创建 `BrowserWindow` 时设置了 `frame: false` 且 Windows 下 `Menu.setApplicationMenu(null)`，但未绑定 `render-process-gone`、`did-fail-load`、`unresponsive` / `responsive` 等事件，仅在 `applyWebDefaultsPolicy` 中拦截了 `F11`、`zoom-changed` 与外部 `will-navigate`。
- [index.ts](file:///f:/SakuraUta/apps/desktop/src/main/index.ts#L172-L235)：`registerMainProcess()` 未接入 `app.on('child-process-gone')`（如 GPU 进程崩溃/被系统回收）与 `powerMonitor`（`suspend` / `resume` / `lock-screen` / `unlock-screen`）；`second-instance`（第 193–202 行）只做 `restore()` + `focus()`，未检查 `existing.webContents.isCrashed()`；`onLibraryUpdated`（第 187–189 行）直接调用 `getMainWindow()?.webContents.send(...)` 未防御崩溃/已销毁 `webContents`。
- [i18n.ts](file:///f:/SakuraUta/apps/desktop/src/main/i18n.ts)：仅含菜单与文件选择对话框文案，缺少崩溃恢复与窗口无响应的原生弹窗文案。
- 对比参考：[youtubeSandbox.ts](file:///f:/SakuraUta/apps/desktop/src/main/services/youtubeSandbox.ts#L85) 已处理隐藏沙箱的 `render-process-gone`，说明主进程侧唯独主窗口缺少同等防护。

## 2. 架构与模块边界

严格遵循 `apps/desktop/AGENTS.md` 与 ADR-0038 约束：
- **不新增 IPC 通道**（`window.okashi` 维持现有 13 个原生面，避免触发 `ipc-native-surface-only` 门禁或引入多余跨进程面）。
- **不将状态/策略堆入 `main/index.ts`**：`index.ts` 只负责调用接线函数，具体状态机、恢复预算、诊断日志与 Electron 事件处理全部封装在 `apps/desktop/src/main/windows/windowRecovery.ts`。
- **不碰 `services/` 单向依赖链**：恢复逻辑归属窗口生命周期层（`main/windows/`），不反向依赖业务服务层，不访问数据库。
- **不引入无 ADR 依据的抽象**：保持单文件清晰内聚，将纯策略/日志函数与 Electron 绑定拆分在同一模块内，便于直接在 Node `node:test` 下测试纯逻辑。

## 3. 详细设计

### 3.1 `apps/desktop/src/main/windows/windowRecovery.ts`

#### A. 纯策略与状态层（纯 Node 可测，无 Electron 运行时依赖）

1. **滑动窗口恢复预算 `RecoveryBudget`**
   - 参数：`windowMs = 60_000`（60 秒窗口）、`maxAttempts = 3`（最多自动重载 3 次）。
   - 方法：
     - `consume(now = Date.now()): { allowed: boolean; attemptCount: number }`：清理早于 `now - windowMs` 的时间戳；若当前计数 `< maxAttempts`，记录本次时间戳并返回 `{ allowed: true, attemptCount }`，否则返回 `{ allowed: false, attemptCount }`。
     - `reset(): void`：清空历史记录（用户手动在原生弹窗点击“重新加载”或成功稳定运行后使用）。
   - 稳定重置策略：页面 `did-finish-load` 后若持续正常不崩溃一段时间（或在用户显式触发手动恢复时）可清空计数，避免长期使用几小时后偶发 3 次就提前触发超限弹窗；单次冷却延迟 `400ms` 合并短时间内的并发恢复请求。

2. **纯恢复决策函数 `decideCrashRecovery` / `decideLoadFailureRecovery`**
   - `decideCrashRecovery(input)`:
     - 若 `isQuitting === true` → `ignore`（避免退出闸门阶段重复拉起页面）。
     - 若 `reason === 'clean-exit'` → `ignore`。
     - 其余原因（`crashed` / `oom` / `abnormal-exit` / `killed` / `launch-failed` / `integrity-failure` 等）→ 调用预算：允许则返回 `reload`，超限返回 `prompt`。
   - `decideLoadFailureRecovery(input)`:
     - 仅处理 `isMainFrame === true` 且 `errorCode !== -3`（排除 Chromium `ERR_ABORTED` 正常中断）且 `!isQuitting`。
     - 在开发态 `ELECTRON_RENDERER_URL` 暂不可达或文件加载异常时，同样受 `RecoveryBudget` 约束：预算内返回 `reload`（稍作退避，如 `1000ms`），超限返回 `prompt`。

3. **诊断日志 `formatDiagnosticLine` & `appendDiagnosticLog`**
   - 目标路径：`path.join(userDataDir, 'logs', 'window-recovery.log')`。
   - 格式：`[ISO时间戳] [事件类型] key=value ...`（单行 JSON 或键值摘要，含 `reason`、`exitCode`、`errorCode`、`type`、`processMemoryMB` 等上下文）。
   - 容量控制：`MAX_LOG_BYTES = 256 * 1024`，超过阈值时读取末尾约 `128 * 1024` 字节（从下一个换行符对齐）截断覆写，防止长期运行撑爆磁盘。
   - 容错：目录创建或写文件失败时静默吞掉异常（至多 `console.warn`），绝不阻塞或抛错中断窗口恢复。

#### B. Electron 集成层

1. **模块级协作状态（同一主进程生命周期内共享）**
   - `isQuitting`: 由 `app.on('before-quit')` 或回调标记，置位后所有恢复定时器取消、不再触发重载或弹窗。
   - `hadGpuResetSinceActive`: 当 `app.on('child-process-gone')` 收到 `details.type === 'GPU'` 时置为 `true` 并记日志。
   - `promptOpen`: 布尔锁，确保原生 `dialog.showMessageBox` 同一时间只展示一个，防止 `unresponsive` 与 `render-process-gone` 或多次 `resume` 叠出多个弹窗。
   - `lastStartUrl`: 记录主窗口入口 URL（dev 为 `ELECTRON_RENDERER_URL`，打包态为 `file://.../index.html`）。

2. **`attachMainWindowRecovery(win, options)`**
   - 接收 `{ getStartUrl, getLocale, getUserDataPath, isQuitting }`。
   - 绑定事件：
     - `webContents.on('did-finish-load')`：记录最近加载时间；启动 30 秒稳定计时器（若 30 秒内未再发生崩溃/加载失败，自动重置 `RecoveryBudget`）。
     - `webContents.on('render-process-gone', (_e, details))`：记录诊断日志（含 `details.reason`、`details.exitCode` 与主进程内存快照 `process.memoryUsage()`）；按 `decideCrashRecovery` 执行：
       - `reload`：延迟 `400ms` 检查窗口未销毁且未退出后调用 `reloadWindowEntry(win, startUrl)`。
       - `prompt`：弹出原生提示框（“页面异常退出” + “重新加载” / “退出应用”）；选择“重新加载”则 `budget.reset()` 并重载，选择“退出应用”则 `app.quit()`。
     - `webContents.on('did-fail-load', (_e, errorCode, errorDescription, validatedURL, isMainFrame))`：记日志后按 `decideLoadFailureRecovery` 处理，预算内延迟 `1000ms` 重试 `loadURL(startUrl)`，超限弹窗。
     - `win.on('unresponsive')` / `win.on('responsive')`：记录日志；`unresponsive` 后启动 `10_000ms` 宽限期定时器（`responsive` / `closed` / `before-quit` 时清理）。超时仍未响应则弹出三按钮原生框（“继续等待” / “重新加载” / “退出应用”）。
     - `win.on('restore')` & `win.on('focus')`：调用 `recoverMainWindowIfNeeded(win, 'restore' | 'focus')`。若 `hadGpuResetSinceActive` 为 true 且未崩溃，调用 `win.webContents.invalidate()` 强制合成器重绘后清标志。
     - `webContents.on('before-input-event')`：拦截 `Ctrl+Shift+R`（macOS 为 `Cmd+Shift+R`，`!input.isAutoRepeat`），记日志并立即重置预算执行 `reloadWindowEntry(win, startUrl)`，作为前端/标题栏完全无响应时的兜底快捷键。
     - `win.on('closed')`：清理该窗口绑定的所有定时器（稳定计时器、重载定时器、假死宽限期定时器、唤醒巡检定时器）。

3. **`attachAppRecoveryHooks(options)`**
   - 接收 `{ getMainWindow, getLocale, getUserDataPath, isQuitting }`。
   - `app.on('child-process-gone', (_e, details))`：记录诊断日志（`details.type`、`details.reason`、`details.exitCode`）；若 `details.type === 'GPU'`，置 `hadGpuResetSinceActive = true`；若此时主窗口存在且可见/非最小化且未崩溃，先触发一次 `win.webContents.invalidate()` 并记日志。
   - `powerMonitor.on('suspend' | 'resume' | 'lock-screen' | 'unlock-screen')`：
     - `suspend` / `lock-screen`：记录状态切换时间日志。
     - `resume` / `unlock-screen`：记录日志，并调度延迟 `800ms` 的健康巡检 `inspectWindowHealth(win, trigger)`（防抖合并短时间连续触发的 `unlock-screen` + `resume`）：
       1. 若 `!win || win.isDestroyed() || isQuitting()`，直接返回。
       2. 若 `win.webContents.isCrashed()`，走恢复路径（预算内重载 / 超限弹窗）。
       3. 若经历过 GPU 重置（`hadGpuResetSinceActive`），先调用 `win.webContents.invalidate()` 并清标志。
       4. 执行轻量级渲染层探针（`executeJavaScript` 带 `3000ms` 超时保护）：检查 `document.readyState`、`document.body !== null` 以及 `#app` 是否为空挂载（`const root = document.getElementById('app'); root && root.childElementCount > 0` 或存在可渲染内容）。若探针超时、抛错或首屏已挂载过但 `#app` 意外为空（白屏），记日志并触发恢复重载。

4. **`recoverMainWindowIfNeeded(win, trigger)`**
   - 若窗口存在且未销毁，且 `win.webContents.isCrashed()`，记日志并按崩溃恢复流程执行重载/弹窗。

### 3.2 `apps/desktop/src/main/windows/mainWindow.ts`

1. 新增并导出 `safeSendToWindow(win: BrowserWindow | null | undefined, channel: string, ...args: unknown[]): boolean`：
   - 检查 `win && !win.isDestroyed() && !win.webContents.isDestroyed() && !win.webContents.isCrashed()`，满足时执行 `win.webContents.send(channel, ...args)`。
   - 将 `maximize` / `unmaximize` / `enter-full-screen` / `leave-full-screen` 改为走 `safeSendToWindow`。
2. 在 `createMainWindow()` 中调用 `attachMainWindowRecovery(...)`，传入 `startUrl`、locale 读取与 `app.getPath('userData')` 获取函数。

### 3.3 `apps/desktop/src/main/index.ts`

1. 跟踪退出标记（与已有 `shutdownGateDone` 配合，在 `before-quit` 时同步置位退出状态，使恢复模块立即停止后续重载/弹窗）。
2. 在 `app.on('ready')` 中调用 `attachAppRecoveryHooks(...)`。
3. 在 `app.on('second-instance')` 中，在 `restore()` / `focus()` 后调用 `recoverMainWindowIfNeeded(existing, 'second-instance')`。
4. 将 `onLibraryUpdated` 中的 `getMainWindow()?.webContents.send(...)` 替换为 `safeSendToWindow(getMainWindow(), 'library-index-updated', payload)`。

### 3.4 `apps/desktop/src/main/i18n.ts`

在 `MainShellMessages.dialogs` 中新增恢复相关三语文案（`zh-CN` / `zh-TW` / `en`）：
- 渲染进程异常崩溃超限弹窗：`crashTitle`、`crashMessage`、`crashDetail`、`reloadButton`、`quitButton`
- 窗口无响应弹窗：`unresponsiveTitle`、`unresponsiveMessage`、`waitButton`、`reloadButton`、`quitButton`

## 4. 关键权衡与防坑

1. **为什么用 `win.loadURL(startUrl)` 而不是只调 `win.webContents.reload()`？**
   - 在 `render-process-gone` 或初始 `did-fail-load`（如 dev server 重连瞬间失败）后，`webContents.reload()` 有时处于空页面上下文导致刷新无效；显式 `win.loadURL(startUrl)` 可保证 dev（`http://127.0.0.1:5173`）与生产（`file://.../index.html`）都回到稳定入口，且同源跳转被 `isSameAppDocument` 放行。
   - 注：如果 `contents.getURL()` 已经是空字符串（首次加载失败或崩溃后），`applyWebDefaultsPolicy` 的 `will-navigate` 使用 `isSameAppDocument(url, contents.getURL())` 需要注意：`win.loadURL` 来自主进程也会经过内部导航，还是应该检查 `will-navigate` 是否拦截主进程 `loadURL` —— 为稳妥起见，在测试/设计中明确：若 `currentUrl` 为空或允许 `startUrl`，`will-navigate` 不应误杀主进程自身发起的 `loadURL(startUrl)`（可在 `isSameAppDocument` 或通过标记/比对 `startUrl` 校验）。这是一个非常关键的边界点，实现时需核实！
2. **为什么不默认 `app.disableHardwareAcceleration()`？**
   - 本项目包含视频播放、歌词平滑滚动与 GSAP 动效，关闭硬件加速会影响整体渲染性能；通过诊断日志先确认是 GPU 上下文丢失还是内存溢出，配合 `invalidate()` + 自动重载即可覆盖绝大多数休眠唤醒白屏。
3. **为什么唤醒探针只检查“崩溃 / `#app` 空挂载 / 探针超时”，而不无条件 `reload()`？**
   - 无条件重载会打断正在播放的歌曲与当前搜索/歌词视图状态；只有确认真正失去渲染内容或假死时才重载，正常唤醒只触发轻量的 `invalidate()` 重绘（如有 GPU 重置）。

## 5. 回滚方案

本改动全部局限于桌面端主进程窗口层（`windows/`、`index.ts`、`i18n.ts`），不涉及数据库 schema、持久化配置、preload、renderer 或 `packages/*`。若出现任何异常，直接回退该组文件即可零副作用恢复。
