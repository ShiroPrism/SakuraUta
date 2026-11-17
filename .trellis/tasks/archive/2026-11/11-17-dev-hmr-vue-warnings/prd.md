# 开发态 HMR 重复挂载与 Vue 警告治理

## Goal

让开发窗口在 Vite HMR 后仍只有一套 App 实例与一套可交互 DOM，并清理干净实例上由本项目代码产生的 Vue 警告，避免开发态出现“点了按钮但界面状态不跟手”的假象。

## Background

本次视频字幕跨来源任务实测时复现了一个非产品逻辑问题：

- 开发窗口同时存在两个 App 实例：
  - `#app.__vue_app__._instance` 为 uid `0`
  - 可见 DOM 的 `__vueParentComponent` 链指向 uid `15514` 的旧 App
- 两个实例状态已分叉：当前 App 的 `searchQuery = 可愛い` / 90 组结果；可见 SearchView props 的 `searchQuery = 薫` / 24 组结果。
- 点击可见的「入队播放」时，事件处理器、搜索队列和视频身份属于旧实例，表现成“视频在放，但当前播放内容没有替换”。
- 整页 reload 后只剩一套 App；本地视频、音频→视频切换、WebDAV 视频+远端字幕均正常。
- 干净实例仍持续输出 Vue 警告：`tokenizationPinnedLineTime` 期望 `Number | Null`，实际收到 `Object`；一次会话记录中出现 332 次。

结论：前者是开发态 HMR 重复挂载/旧实例残留，不是视频入队播放逻辑；后者是独立的 prop 接线问题。

## Requirements

### R1 HMR 单实例生命周期

- `apps/desktop/src/renderer/main.ts` 在 Vite HMR 重新执行入口时，必须先卸载/清理旧 App，再挂载新 App。
- HMR 后文档中只能有一套可交互 App；`#app.__vue_app__._instance` 与可见 DOM 的组件实例链必须指向同一套实例。
- 不允许用“让用户整页 reload”作为唯一修复；开发态应能连续编辑并保持交互一致。
- 不改变生产构建行为；HMR 清理代码只能在 `import.meta.hot` 下生效。

### R2 Vue 警告清理

- 定位并修复 `tokenizationPinnedLineTime` 的类型错误：传给 `NowPlayingOverlay` 的值必须是 `number | null`，不能是 ref/对象。
- 在干净开发会话中审计其余 Vue 警告，按来源分类：
  - 本项目代码导致的警告：修复。
  - 第三方库/浏览器兼容性噪声：记录来源与原因，不强行改第三方。
- 验收以“干净会话中的 app-origin 警告为 0”为准；第三方噪声必须显式列出。

### R3 回归方式

- 增加一个可重复执行的开发态检查，至少覆盖：
  - HMR/入口重执行后只有一个 App 实例；
  - 可见 DOM 与当前 App 实例同源；
  - 搜索页视频「入队播放」在已有音频播放时仍能切换当前媒体。
- 若无法稳定自动化 HMR，必须把人工检查步骤写进 `project-verify` 或任务研究记录，并保留 MCP/截图证据。

### R4 边界

- 不修改视频字幕跨来源功能的产品行为。
- 不重构播放队列、搜索上下文或视频播放器。
- 不为了消除 warning 而引入第二套状态或全局事件总线。

## Acceptance Criteria

- [ ] AC1 开发窗口启动后只有一个 App 实例；可见 DOM 的组件实例链与 `#app.__vue_app__` 同源。
- [ ] AC2 连续触发 Vite HMR 后仍只有一个 App 实例，不需要手动整页 reload。
- [ ] AC3 干净实例中 `tokenizationPinnedLineTime` 警告消失。
- [ ] AC4 干净实例中 app-origin Vue 警告为 0；第三方噪声有清单与原因。
- [ ] AC5 搜索页先播音频、再点视频「入队播放」：当前媒体切换为视频，底栏/面板/队列同步，`<video>` 起播。
- [ ] AC6 `pnpm typecheck`、`pnpm check:renderer`、`pnpm --filter @okashi/desktop build` 通过。

## Out of Scope

- 生产环境 HMR（生产构建不存在 Vite HMR）。
- 视频字幕跨来源功能本身的行为变更。
- 第三方库内部警告的源码级改造。
- 引入新的全局状态库或调试框架。

## Notes

- 当前优先怀疑 `main.ts` 缺少 `import.meta.hot.dispose(() => app.unmount())`，但实现前必须先用 HMR 实测确认。
- `tokenizationPinnedLineTime` 需沿 `App.vue → NowPlayingOverlay` 的 prop 传递链检查是否漏了 `.value`。
